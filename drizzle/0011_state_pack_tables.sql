CREATE TABLE "rule_coverage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pack_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"scope" jsonb NOT NULL,
	"evidence" jsonb NOT NULL,
	CONSTRAINT "rule_coverage_kind" CHECK ("rule_coverage"."kind" IN ('topic','tax'))
);
--> statement-breakpoint
CREATE TABLE "rule_source_observations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" text NOT NULL,
	"snapshot_hash" text,
	"pack_id" uuid,
	"attempted_at" timestamp with time zone NOT NULL,
	"retrieved_at" timestamp with time zone,
	"status" text NOT NULL,
	"robots_decision" text NOT NULL,
	CONSTRAINT "rule_source_observations_status" CHECK ("rule_source_observations"."status" IN ('imported','success','failure')),
	CONSTRAINT "rule_source_observations_robots" CHECK ("rule_source_observations"."robots_decision" IN ('not_checked','allowed','denied','unavailable'))
);
--> statement-breakpoint
CREATE TABLE "rule_source_snapshots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" text NOT NULL,
	"hash" text NOT NULL,
	"normalized_text" text NOT NULL,
	"final_url" text,
	"fetched_at" timestamp with time zone NOT NULL,
	"provider_version" text,
	"parser_version" text,
	"normalization_version" integer DEFAULT 1 NOT NULL,
	"page_map" jsonb NOT NULL,
	CONSTRAINT "rule_source_snapshots_source_hash_idx" UNIQUE("source_id","hash"),
	CONSTRAINT "rule_source_snapshots_hash" CHECK ("rule_source_snapshots"."hash" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint
CREATE TABLE "rule_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" text NOT NULL,
	"canonical_url" text NOT NULL,
	"publisher" text NOT NULL,
	"rights" text NOT NULL,
	"permission_notes" text NOT NULL,
	"allowed_host" text NOT NULL,
	"allowed_path" text NOT NULL,
	"max_pdf_pages" integer,
	"interval_days" integer DEFAULT 30 NOT NULL,
	"next_due_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_attempt_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"health" text DEFAULT 'unknown' NOT NULL,
	CONSTRAINT "rule_sources_source_id_idx" UNIQUE("source_id"),
	CONSTRAINT "rule_sources_rights" CHECK ("rule_sources"."rights" IN ('public_government','permitted_public','members_only','unknown')),
	CONSTRAINT "rule_sources_health" CHECK ("rule_sources"."health" IN ('unknown','healthy','overdue','failed','blocked')),
	CONSTRAINT "rule_sources_limits" CHECK ("rule_sources"."interval_days" BETWEEN 1 AND 365 AND ("rule_sources"."max_pdf_pages" IS NULL OR "rule_sources"."max_pdf_pages">0))
);
--> statement-breakpoint
CREATE TABLE "rule_version_calendars" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rule_id" text NOT NULL,
	"version" integer NOT NULL,
	"calendar_id" text NOT NULL,
	"calendar_version" integer NOT NULL,
	"pack_id" uuid NOT NULL,
	CONSTRAINT "rule_version_calendars_version" CHECK ("rule_version_calendars"."calendar_version">0)
);
--> statement-breakpoint
CREATE TABLE "rule_version_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rule_id" text NOT NULL,
	"version" integer NOT NULL,
	"source_id" text NOT NULL,
	"snapshot_hash" text NOT NULL,
	"quote" text NOT NULL,
	"locator" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "state_pack_releases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"state" text NOT NULL,
	"release" integer NOT NULL,
	"schema_version" integer NOT NULL,
	"fixture_only" boolean NOT NULL,
	"pack" jsonb NOT NULL,
	"content_hash" text NOT NULL,
	"imported_by" text,
	"attribution" text DEFAULT 'not_recorded' NOT NULL,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "state_pack_releases_valid" CHECK ("state_pack_releases"."release">0 AND "state_pack_releases"."schema_version"=1 AND NOT "state_pack_releases"."fixture_only" AND "state_pack_releases"."state" ~ '^[A-Z]{2}$' AND "state_pack_releases"."content_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "state_pack_releases_attribution" CHECK ("state_pack_releases"."attribution" IN ('recorded','erased','not_recorded'))
);
--> statement-breakpoint
CREATE TABLE "state_readiness" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pack_id" uuid NOT NULL,
	"key" text NOT NULL,
	"evidence" jsonb NOT NULL,
	CONSTRAINT "state_readiness_key" CHECK ("state_readiness"."key" IN ('rules','local_costs','assistance','enrichment','mls','comps','legal','buyer_agreement'))
);
--> statement-breakpoint
CREATE TABLE "state_rule_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rule_id" text NOT NULL,
	"version" integer NOT NULL,
	"envelope" jsonb NOT NULL,
	"created_in_transaction" text DEFAULT pg_current_xact_id()::text NOT NULL,
	"content_hash" text NOT NULL,
	"pack_id" uuid,
	"origin" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "state_rule_versions_rule_version_idx" UNIQUE("rule_id","version"),
	CONSTRAINT "state_rule_versions_valid" CHECK ("state_rule_versions"."version">0 AND "state_rule_versions"."content_hash" ~ '^[a-f0-9]{64}$' AND "state_rule_versions"."origin" IN ('import','ai','human'))
);
--> statement-breakpoint
CREATE TABLE "state_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rule_id" text NOT NULL,
	"effective_at" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "state_rules_rule_id_idx" UNIQUE("rule_id"),
	CONSTRAINT "state_rules_id_valid" CHECK ("state_rules"."rule_id" ~ '^[A-Za-z0-9._-]{1,200}$')
);
--> statement-breakpoint
ALTER TABLE "rule_coverage" ADD CONSTRAINT "rule_coverage_pack_id_state_pack_releases_id_fk" FOREIGN KEY ("pack_id") REFERENCES "public"."state_pack_releases"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_source_observations" ADD CONSTRAINT "rule_source_observations_source_id_rule_sources_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."rule_sources"("source_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_source_observations" ADD CONSTRAINT "rule_source_observations_pack_id_state_pack_releases_id_fk" FOREIGN KEY ("pack_id") REFERENCES "public"."state_pack_releases"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_source_observations" ADD CONSTRAINT "rule_source_observations_source_id_snapshot_hash_rule_source_snapshots_source_id_hash_fk" FOREIGN KEY ("source_id","snapshot_hash") REFERENCES "public"."rule_source_snapshots"("source_id","hash") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_source_snapshots" ADD CONSTRAINT "rule_source_snapshots_source_id_rule_sources_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."rule_sources"("source_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_version_calendars" ADD CONSTRAINT "rule_version_calendars_pack_id_state_pack_releases_id_fk" FOREIGN KEY ("pack_id") REFERENCES "public"."state_pack_releases"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_version_calendars" ADD CONSTRAINT "rule_version_calendars_rule_id_version_state_rule_versions_rule_id_version_fk" FOREIGN KEY ("rule_id","version") REFERENCES "public"."state_rule_versions"("rule_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_version_sources" ADD CONSTRAINT "rule_version_sources_rule_id_version_state_rule_versions_rule_id_version_fk" FOREIGN KEY ("rule_id","version") REFERENCES "public"."state_rule_versions"("rule_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_version_sources" ADD CONSTRAINT "rule_version_sources_source_id_snapshot_hash_rule_source_snapshots_source_id_hash_fk" FOREIGN KEY ("source_id","snapshot_hash") REFERENCES "public"."rule_source_snapshots"("source_id","hash") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "state_pack_releases" ADD CONSTRAINT "state_pack_releases_imported_by_user_id_fk" FOREIGN KEY ("imported_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "state_readiness" ADD CONSTRAINT "state_readiness_pack_id_state_pack_releases_id_fk" FOREIGN KEY ("pack_id") REFERENCES "public"."state_pack_releases"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "state_rule_versions" ADD CONSTRAINT "state_rule_versions_rule_id_state_rules_rule_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."state_rules"("rule_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "state_rule_versions" ADD CONSTRAINT "state_rule_versions_pack_id_state_pack_releases_id_fk" FOREIGN KEY ("pack_id") REFERENCES "public"."state_pack_releases"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rule_coverage_pack_idx" ON "rule_coverage" USING btree ("pack_id");--> statement-breakpoint
CREATE INDEX "rule_source_observations_source_idx" ON "rule_source_observations" USING btree ("source_id");--> statement-breakpoint
CREATE UNIQUE INDEX "rule_version_calendars_rule_calendar_idx" ON "rule_version_calendars" USING btree ("rule_id","version","calendar_id");--> statement-breakpoint
CREATE INDEX "rule_version_calendars_calendar_idx" ON "rule_version_calendars" USING btree ("calendar_id","calendar_version");--> statement-breakpoint
CREATE INDEX "rule_version_sources_evidence_idx" ON "rule_version_sources" USING btree ("source_id","snapshot_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "state_pack_releases_state_release_idx" ON "state_pack_releases" USING btree ("state","release");--> statement-breakpoint
CREATE UNIQUE INDEX "state_readiness_pack_key_idx" ON "state_readiness" USING btree ("pack_id","key");--> statement-breakpoint
-- Handwritten guards for the generated additive tables. No existing table is altered.
CREATE FUNCTION public.state_pack_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'State pack content and evidence are immutable';
END;
$$;
--> statement-breakpoint
CREATE FUNCTION public.state_pack_importer_erasure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.imported_by IS NOT NULL AND NEW.imported_by IS NULL
     AND (to_jsonb(NEW) - 'imported_by' - 'attribution') = (to_jsonb(OLD) - 'imported_by' - 'attribution') THEN
    NEW.attribution := 'erased';
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'State pack releases are immutable except importer erasure';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER state_pack_releases_immutable BEFORE UPDATE OR DELETE ON public.state_pack_releases FOR EACH ROW EXECUTE FUNCTION public.state_pack_importer_erasure();
--> statement-breakpoint
CREATE TRIGGER state_rules_immutable BEFORE UPDATE OR DELETE ON public.state_rules FOR EACH ROW EXECUTE FUNCTION public.state_pack_immutable();
--> statement-breakpoint
CREATE TRIGGER state_rule_versions_immutable BEFORE UPDATE OR DELETE ON public.state_rule_versions FOR EACH ROW EXECUTE FUNCTION public.state_pack_immutable();
--> statement-breakpoint
CREATE TRIGGER rule_source_snapshots_immutable BEFORE UPDATE OR DELETE ON public.rule_source_snapshots FOR EACH ROW EXECUTE FUNCTION public.state_pack_immutable();
--> statement-breakpoint
CREATE TRIGGER rule_source_observations_immutable BEFORE UPDATE OR DELETE ON public.rule_source_observations FOR EACH ROW EXECUTE FUNCTION public.state_pack_immutable();
--> statement-breakpoint
CREATE TRIGGER rule_version_sources_immutable BEFORE UPDATE OR DELETE ON public.rule_version_sources FOR EACH ROW EXECUTE FUNCTION public.state_pack_immutable();
--> statement-breakpoint
CREATE TRIGGER rule_version_calendars_immutable BEFORE UPDATE OR DELETE ON public.rule_version_calendars FOR EACH ROW EXECUTE FUNCTION public.state_pack_immutable();
--> statement-breakpoint
CREATE TRIGGER rule_coverage_immutable BEFORE UPDATE OR DELETE ON public.rule_coverage FOR EACH ROW EXECUTE FUNCTION public.state_pack_immutable();
--> statement-breakpoint
CREATE TRIGGER state_readiness_immutable BEFORE UPDATE OR DELETE ON public.state_readiness FOR EACH ROW EXECUTE FUNCTION public.state_pack_immutable();
--> statement-breakpoint
CREATE FUNCTION public.state_pack_source_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND
    (to_jsonb(NEW) - ARRAY['max_pdf_pages','interval_days','next_due_at','last_attempt_at','last_success_at','health']) =
    (to_jsonb(OLD) - ARRAY['max_pdf_pages','interval_days','next_due_at','last_attempt_at','last_success_at','health']) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Rule source identity and rights are immutable';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER rule_sources_identity BEFORE UPDATE OR DELETE ON public.rule_sources FOR EACH ROW EXECUTE FUNCTION public.state_pack_source_identity();
--> statement-breakpoint
CREATE FUNCTION public.state_pack_version_creation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.created_in_transaction := pg_current_xact_id()::text;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER state_rule_versions_creation BEFORE INSERT ON public.state_rule_versions FOR EACH ROW EXECUTE FUNCTION public.state_pack_version_creation();
--> statement-breakpoint
CREATE FUNCTION public.state_pack_dependency_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.state_rule_versions
    WHERE rule_id=NEW.rule_id AND version=NEW.version AND created_in_transaction=pg_current_xact_id()::text) THEN
    RAISE EXCEPTION 'Rule dependencies are immutable outside the version creation transaction';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER rule_version_sources_creation BEFORE INSERT ON public.rule_version_sources FOR EACH ROW EXECUTE FUNCTION public.state_pack_dependency_insert();
--> statement-breakpoint
CREATE TRIGGER rule_version_calendars_creation BEFORE INSERT ON public.rule_version_calendars FOR EACH ROW EXECUTE FUNCTION public.state_pack_dependency_insert();
--> statement-breakpoint
CREATE TRIGGER state_pack_releases_no_truncate BEFORE TRUNCATE ON public.state_pack_releases FOR EACH STATEMENT EXECUTE FUNCTION public.state_pack_immutable();
--> statement-breakpoint
CREATE TRIGGER state_rules_no_truncate BEFORE TRUNCATE ON public.state_rules FOR EACH STATEMENT EXECUTE FUNCTION public.state_pack_immutable();
--> statement-breakpoint
CREATE TRIGGER state_rule_versions_no_truncate BEFORE TRUNCATE ON public.state_rule_versions FOR EACH STATEMENT EXECUTE FUNCTION public.state_pack_immutable();
--> statement-breakpoint
CREATE TRIGGER rule_sources_no_truncate BEFORE TRUNCATE ON public.rule_sources FOR EACH STATEMENT EXECUTE FUNCTION public.state_pack_immutable();
--> statement-breakpoint
CREATE TRIGGER rule_source_snapshots_no_truncate BEFORE TRUNCATE ON public.rule_source_snapshots FOR EACH STATEMENT EXECUTE FUNCTION public.state_pack_immutable();
--> statement-breakpoint
CREATE TRIGGER rule_source_observations_no_truncate BEFORE TRUNCATE ON public.rule_source_observations FOR EACH STATEMENT EXECUTE FUNCTION public.state_pack_immutable();
--> statement-breakpoint
CREATE TRIGGER rule_version_sources_no_truncate BEFORE TRUNCATE ON public.rule_version_sources FOR EACH STATEMENT EXECUTE FUNCTION public.state_pack_immutable();
--> statement-breakpoint
CREATE TRIGGER rule_version_calendars_no_truncate BEFORE TRUNCATE ON public.rule_version_calendars FOR EACH STATEMENT EXECUTE FUNCTION public.state_pack_immutable();
--> statement-breakpoint
CREATE TRIGGER rule_coverage_no_truncate BEFORE TRUNCATE ON public.rule_coverage FOR EACH STATEMENT EXECUTE FUNCTION public.state_pack_immutable();
--> statement-breakpoint
CREATE TRIGGER state_readiness_no_truncate BEFORE TRUNCATE ON public.state_readiness FOR EACH STATEMENT EXECUTE FUNCTION public.state_pack_immutable();
