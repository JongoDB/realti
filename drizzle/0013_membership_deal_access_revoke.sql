-- docs/specs/deal-model.md: the only legacy-table trigger. No INSERT/search hooks.
CREATE FUNCTION public.revoke_membership_deal_access()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
SET lock_timeout = '2s'
AS $$
DECLARE
  old_search uuid := OLD.search_id;
  old_user text := OLD.user_id;
  new_search uuid;
  new_user text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.search_id IS NOT DISTINCT FROM NEW.search_id
       AND OLD.user_id IS NOT DISTINCT FROM NEW.user_id
       AND OLD.role IS NOT DISTINCT FROM NEW.role
       AND (OLD.removed_at IS NULL) = (NEW.removed_at IS NULL) THEN
      RETURN NEW;
    END IF;
    new_search := NEW.search_id;
    new_user := NEW.user_id;
  END IF;

  -- All new-table work is in ONE exception subtransaction: a late error rolls it all back.
  BEGIN
    -- Lock every affected Plan before any other new table, including identifier-changing UPDATEs.
    PERFORM p.id FROM public.plans p
      WHERE p.search_id = old_search OR p.search_id = new_search
      ORDER BY p.id FOR UPDATE;

    PERFORM d.id FROM public.deals d JOIN public.plans p ON p.id = d.plan_id
      WHERE p.search_id = old_search OR p.search_id = new_search
      ORDER BY d.id FOR UPDATE OF d;

    PERFORM r.id FROM public.participants r
      JOIN public.deals d ON d.id = r.deal_id JOIN public.plans p ON p.id = d.plan_id
      WHERE r.removed_at IS NULL AND
        ((p.search_id = old_search AND r.user_id = old_user) OR
         (p.search_id = new_search AND r.user_id = new_user))
      ORDER BY r.id FOR UPDATE OF r;

    UPDATE public.participants r SET removed_at = now(), updated_at = now()
      FROM public.deals d, public.plans p
      WHERE d.id = r.deal_id AND p.id = d.plan_id AND r.removed_at IS NULL AND
        ((p.search_id = old_search AND r.user_id = old_user) OR
         (p.search_id = new_search AND r.user_id = new_user));

    PERFORM s.id FROM public.steps s JOIN public.plans p ON p.id = s.plan_id
      WHERE s.status <> 'done' AND
        ((p.search_id = old_search AND s.assigned_user_id = old_user) OR
         (p.search_id = new_search AND s.assigned_user_id = new_user))
      ORDER BY s.id FOR UPDATE OF s;

    UPDATE public.steps s SET assigned_user_id = NULL, updated_at = now()
      FROM public.plans p WHERE p.id = s.plan_id AND s.status <> 'done' AND
        ((p.search_id = old_search AND s.assigned_user_id = old_user) OR
         (p.search_id = new_search AND s.assigned_user_id = new_user));
  EXCEPTION
    -- OTHERS excludes query_canceled and assert_failure. Contain those explicitly too.
    WHEN lock_not_available OR query_canceled OR assert_failure OR OTHERS THEN
      RAISE WARNING 'membership_deal_access_revoke failed: sqlstate=%, error=%, membership_id=%',
        SQLSTATE, SQLERRM, OLD.id;
  END;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER memberships_deal_access_revoke
AFTER UPDATE OR DELETE ON public.memberships
FOR EACH ROW EXECUTE FUNCTION public.revoke_membership_deal_access();
