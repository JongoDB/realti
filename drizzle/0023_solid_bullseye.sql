CREATE TABLE "rule_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"review_item_id" uuid,
	"job_id" uuid,
	"rule_id" text NOT NULL,
	"version" integer NOT NULL,
	"stage" text NOT NULL,
	"content_hash" text NOT NULL,
	"evidence_hash" text NOT NULL,
	"result" text NOT NULL,
	"findings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"provider" text,
	"requested_model" text,
	"returned_model" text,
	"prompt_version" text,
	"prompt_hash" text,
	"schema_version" integer,
	"input_hash" text,
	"input_tokens" integer,
	"output_tokens" integer,
	"effort" text,
	"request_id" text,
	"retention_evidence" jsonb,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rule_checks_valid" CHECK ("rule_checks"."version">0 AND "rule_checks"."stage" IN ('draft','check') AND "rule_checks"."result" IN ('drafted','pass','mismatch','insufficient_evidence','refusal','max_tokens','invalid_output','failure') AND jsonb_typeof("rule_checks"."findings")='array' AND ("rule_checks"."schema_version" IS NULL OR "rule_checks"."schema_version">0) AND ("rule_checks"."input_tokens" IS NULL OR "rule_checks"."input_tokens">=0) AND ("rule_checks"."output_tokens" IS NULL OR "rule_checks"."output_tokens">=0)),
	CONSTRAINT "rule_checks_hashes" CHECK ("rule_checks"."content_hash" ~ '^[a-f0-9]{64}$' AND "rule_checks"."evidence_hash" ~ '^[a-f0-9]{64}$' AND ("rule_checks"."prompt_hash" IS NULL OR "rule_checks"."prompt_hash" ~ '^[a-f0-9]{64}$') AND ("rule_checks"."input_hash" IS NULL OR "rule_checks"."input_hash" ~ '^[a-f0-9]{64}$'))
);
--> statement-breakpoint
CREATE TABLE "rule_corrections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rule_id" text NOT NULL,
	"version" integer NOT NULL,
	"submitter_id" text,
	"submitter_attribution" text DEFAULT 'not_recorded' NOT NULL,
	"submitter_role" text,
	"category" text NOT NULL,
	"field" text,
	"suggested_value" jsonb,
	"source_id" text,
	"locator" jsonb,
	"state" text DEFAULT 'pending' NOT NULL,
	"disposition_reason" text,
	"resolved_by" text,
	"resolved_attribution" text DEFAULT 'not_recorded' NOT NULL,
	"resolved_at" timestamp with time zone,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rule_corrections_valid" CHECK ("rule_corrections"."revision">0 AND ("rule_corrections"."submitter_attribution"='erased' OR ("rule_corrections"."submitter_role" IS NOT NULL AND "rule_corrections"."field" IS NOT NULL)) AND "rule_corrections"."submitter_role" IN ('realtor','agent','attorney','owner') AND "rule_corrections"."category" IN ('wording','applicability','deadline','tax_or_fee','source_or_status') AND "rule_corrections"."state" IN ('pending','resolved','dismissed') AND "rule_corrections"."submitter_attribution" IN ('recorded','erased','not_recorded') AND "rule_corrections"."resolved_attribution" IN ('recorded','erased','not_recorded'))
);
--> statement-breakpoint
CREATE TABLE "rule_review_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rule_id" text NOT NULL,
	"version" integer NOT NULL,
	"cause" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"dedupe_key" text NOT NULL,
	"candidate" jsonb,
	"context" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"snapshot_hash" text,
	"content_hash" text,
	"evidence_hash" text,
	"findings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"source_diff_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"resolved_by" text,
	"resolved_attribution" text DEFAULT 'not_recorded' NOT NULL,
	"resolved_at" timestamp with time zone,
	"disposition_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rule_review_items_dedupe_idx" UNIQUE("dedupe_key"),
	CONSTRAINT "rule_review_items_valid" CHECK ("rule_review_items"."version">0 AND "rule_review_items"."revision">0 AND "rule_review_items"."state" IN ('pending','resolved','dismissed') AND "rule_review_items"."resolved_attribution" IN ('recorded','erased','not_recorded') AND jsonb_typeof("rule_review_items"."context")='object' AND ("rule_review_items"."candidate" IS NULL OR jsonb_typeof("rule_review_items"."candidate")='object') AND jsonb_typeof("rule_review_items"."findings")='array' AND jsonb_typeof("rule_review_items"."source_diff_ids")='array'),
	CONSTRAINT "rule_review_items_hashes" CHECK (("rule_review_items"."snapshot_hash" IS NULL OR "rule_review_items"."snapshot_hash" ~ '^[a-f0-9]{64}$') AND ("rule_review_items"."content_hash" IS NULL OR "rule_review_items"."content_hash" ~ '^[a-f0-9]{64}$') AND ("rule_review_items"."evidence_hash" IS NULL OR "rule_review_items"."evidence_hash" ~ '^[a-f0-9]{64}$'))
);
--> statement-breakpoint
CREATE TABLE "rule_status_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rule_id" text NOT NULL,
	"version" integer NOT NULL,
	"previous_status" text,
	"next_status" text NOT NULL,
	"actor_kind" text NOT NULL,
	"actor_id" text,
	"attribution" text DEFAULT 'not_recorded' NOT NULL,
	"reason" text NOT NULL,
	"content_hash" text,
	"evidence_hash" text,
	"check_hash" text,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rule_status_events_revision_idx" UNIQUE("rule_id","version","revision"),
	CONSTRAINT "rule_status_events_valid" CHECK ("rule_status_events"."revision">0 AND ("rule_status_events"."previous_status" IS NULL OR "rule_status_events"."previous_status" IN ('AI-drafted','Confirmed','needs-re-check','retired')) AND "rule_status_events"."next_status" IN ('AI-drafted','Confirmed','needs-re-check','retired') AND "rule_status_events"."actor_kind" IN ('owner','system','import') AND "rule_status_events"."attribution" IN ('recorded','erased','not_recorded')),
	CONSTRAINT "rule_status_events_hashes" CHECK (("rule_status_events"."content_hash" IS NULL OR "rule_status_events"."content_hash" ~ '^[a-f0-9]{64}$') AND ("rule_status_events"."evidence_hash" IS NULL OR "rule_status_events"."evidence_hash" ~ '^[a-f0-9]{64}$') AND ("rule_status_events"."check_hash" IS NULL OR "rule_status_events"."check_hash" ~ '^[a-f0-9]{64}$'))
);
--> statement-breakpoint
CREATE TABLE "rule_status_projection" (
	"rule_id" text NOT NULL,
	"version" integer NOT NULL,
	"status" text DEFAULT 'AI-drafted' NOT NULL,
	"verification_badge" text DEFAULT 'AI-drafted' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"last_check_id" uuid,
	"last_verified_at" timestamp with time zone,
	"confirmed_by" text,
	"attribution" text DEFAULT 'not_recorded' NOT NULL,
	"confirmed_at" timestamp with time zone,
	"basis" text,
	"content_hash" text,
	"evidence_hash" text,
	CONSTRAINT "rule_status_projection_rule_id_version_pk" PRIMARY KEY("rule_id","version"),
	CONSTRAINT "rule_status_projection_valid" CHECK ("rule_status_projection"."revision">0 AND "rule_status_projection"."status" IN ('AI-drafted','Confirmed','needs-re-check','retired') AND "rule_status_projection"."verification_badge" IN ('AI-drafted','Confirmed') AND "rule_status_projection"."attribution" IN ('recorded','erased','not_recorded')),
	CONSTRAINT "rule_status_projection_hashes" CHECK (("rule_status_projection"."content_hash" IS NULL OR "rule_status_projection"."content_hash" ~ '^[a-f0-9]{64}$') AND ("rule_status_projection"."evidence_hash" IS NULL OR "rule_status_projection"."evidence_hash" ~ '^[a-f0-9]{64}$'))
);
--> statement-breakpoint
ALTER TABLE "rule_checks" ADD CONSTRAINT "rule_checks_review_item_id_rule_review_items_id_fk" FOREIGN KEY ("review_item_id") REFERENCES "public"."rule_review_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_checks" ADD CONSTRAINT "rule_checks_job_id_rule_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."rule_jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_corrections" ADD CONSTRAINT "rule_corrections_submitter_id_user_id_fk" FOREIGN KEY ("submitter_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_corrections" ADD CONSTRAINT "rule_corrections_source_id_rule_sources_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."rule_sources"("source_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_corrections" ADD CONSTRAINT "rule_corrections_resolved_by_user_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_corrections" ADD CONSTRAINT "rule_corrections_rule_id_version_state_rule_versions_rule_id_version_fk" FOREIGN KEY ("rule_id","version") REFERENCES "public"."state_rule_versions"("rule_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_review_items" ADD CONSTRAINT "rule_review_items_resolved_by_user_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_status_events" ADD CONSTRAINT "rule_status_events_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_status_events" ADD CONSTRAINT "rule_status_events_rule_id_version_state_rule_versions_rule_id_version_fk" FOREIGN KEY ("rule_id","version") REFERENCES "public"."state_rule_versions"("rule_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_status_projection" ADD CONSTRAINT "rule_status_projection_last_check_id_rule_checks_id_fk" FOREIGN KEY ("last_check_id") REFERENCES "public"."rule_checks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_status_projection" ADD CONSTRAINT "rule_status_projection_confirmed_by_user_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_status_projection" ADD CONSTRAINT "rule_status_projection_rule_id_version_state_rule_versions_rule_id_version_fk" FOREIGN KEY ("rule_id","version") REFERENCES "public"."state_rule_versions"("rule_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rule_checks_rule_idx" ON "rule_checks" USING btree ("rule_id","version","checked_at");--> statement-breakpoint
CREATE INDEX "rule_checks_review_idx" ON "rule_checks" USING btree ("review_item_id");--> statement-breakpoint
CREATE INDEX "rule_corrections_queue_idx" ON "rule_corrections" USING btree ("state","created_at");--> statement-breakpoint
CREATE INDEX "rule_corrections_submitter_idx" ON "rule_corrections" USING btree ("submitter_id","created_at");--> statement-breakpoint
CREATE INDEX "rule_review_items_queue_idx" ON "rule_review_items" USING btree ("state","created_at");--> statement-breakpoint
CREATE INDEX "rule_review_items_rule_idx" ON "rule_review_items" USING btree ("rule_id","version");
--> statement-breakpoint
-- Only the new audit tables receive guards. Existing immutable rules stay intact.
CREATE FUNCTION public.rule_review_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Rule review audit history is immutable';
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.rule_review_event_erasure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.actor_id IS NOT NULL AND NEW.actor_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM public."user" WHERE id=OLD.actor_id)
     AND (to_jsonb(NEW) - 'actor_id' - 'attribution') = (to_jsonb(OLD) - 'actor_id' - 'attribution') THEN
    NEW.attribution := 'erased';
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Rule status events are immutable except account erasure';
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.rule_review_attribution_erasure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_TABLE_NAME = 'rule_status_projection' THEN
    IF OLD.confirmed_by IS NOT NULL AND NEW.confirmed_by IS NULL THEN NEW.attribution := 'erased'; END IF;
  ELSIF TG_TABLE_NAME = 'rule_review_items' THEN
    IF OLD.resolved_by IS NOT NULL AND NEW.resolved_by IS NULL THEN NEW.resolved_attribution := 'erased'; END IF;
  ELSIF TG_TABLE_NAME = 'rule_corrections' THEN
    IF (OLD.submitter_id IS NOT NULL AND NEW.submitter_id IS NULL) OR OLD.submitter_attribution='erased' THEN
      NEW.submitter_id := NULL;
      NEW.submitter_attribution := 'erased';
      -- Data-rights: remove private correction input while keeping deidentified
      -- public rule linkage, category, dates and disposition state.
      NEW.submitter_role := NULL;
      NEW.field := NULL;
      NEW.source_id := NULL;
      NEW.resolved_by := NULL;
      NEW.resolved_attribution := 'erased';
      NEW.suggested_value := NULL;
      NEW.locator := NULL;
      NEW.disposition_reason := NULL;
      IF OLD.submitter_attribution<>'erased' THEN NEW.revision := OLD.revision + 1; END IF;
    END IF;
    IF OLD.resolved_by IS NOT NULL AND NEW.resolved_by IS NULL THEN
      NEW.resolved_attribution := 'erased';
      NEW.disposition_reason := NULL;
      NEW.revision := OLD.revision + 1;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER rule_checks_immutable BEFORE UPDATE OR DELETE ON public.rule_checks FOR EACH ROW EXECUTE FUNCTION public.rule_review_immutable();
--> statement-breakpoint
CREATE TRIGGER rule_checks_no_truncate BEFORE TRUNCATE ON public.rule_checks FOR EACH STATEMENT EXECUTE FUNCTION public.rule_review_immutable();
--> statement-breakpoint
CREATE TRIGGER rule_status_events_immutable BEFORE UPDATE OR DELETE ON public.rule_status_events FOR EACH ROW EXECUTE FUNCTION public.rule_review_event_erasure();
--> statement-breakpoint
CREATE TRIGGER rule_status_events_no_truncate BEFORE TRUNCATE ON public.rule_status_events FOR EACH STATEMENT EXECUTE FUNCTION public.rule_review_immutable();
--> statement-breakpoint
CREATE TRIGGER rule_status_projection_erasure BEFORE UPDATE ON public.rule_status_projection FOR EACH ROW EXECUTE FUNCTION public.rule_review_attribution_erasure();
--> statement-breakpoint
CREATE TRIGGER rule_review_items_erasure BEFORE UPDATE ON public.rule_review_items FOR EACH ROW EXECUTE FUNCTION public.rule_review_attribution_erasure();
--> statement-breakpoint
CREATE TRIGGER rule_corrections_erasure BEFORE UPDATE ON public.rule_corrections FOR EACH ROW EXECUTE FUNCTION public.rule_review_attribution_erasure();
--> statement-breakpoint
-- RLT-38 initial seed: imported versions only; file status grants no authority.
-- Existing runtime warnings continue to be read independently. Replay preserves
-- every newer status/revision and never updates imported content or history.
INSERT INTO public.rule_status_events (rule_id,version,previous_status,next_status,actor_kind,attribution,reason,content_hash,revision,created_at)
SELECT v.rule_id,v.version,NULL,'AI-drafted','import','not_recorded','Imported content awaits independent check and owner review',v.content_hash,1,v.created_at
FROM public.state_rule_versions v WHERE v.origin='import'
ON CONFLICT (rule_id,version,revision) DO NOTHING;
--> statement-breakpoint
INSERT INTO public.rule_status_projection (rule_id,version,status,verification_badge,revision,content_hash)
SELECT v.rule_id,v.version,'AI-drafted','AI-drafted',1,v.content_hash
FROM public.state_rule_versions v WHERE v.origin='import'
ON CONFLICT (rule_id,version) DO NOTHING;
