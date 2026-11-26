CREATE TABLE "notification_digest_items" (
	"search_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"source" text NOT NULL,
	"event_id" uuid NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"envelope_id" uuid NOT NULL,
	"occurred_at" timestamp with time zone,
	"selected_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"attempted_at" timestamp with time zone,
	"outcome" text DEFAULT 'selected' NOT NULL,
	CONSTRAINT "notification_digest_items_search_id_user_id_source_event_id_pk" PRIMARY KEY("search_id","user_id","source","event_id"),
	CONSTRAINT "notification_digest_items_source" CHECK ("notification_digest_items"."source" in ('plan_events','search_changes')),
	CONSTRAINT "notification_digest_items_outcome" CHECK ("notification_digest_items"."outcome" in ('selected','attempted','accepted','delivered','failed','unknown')),
	CONSTRAINT "notification_digest_items_attempt" CHECK (("notification_digest_items"."outcome" = 'selected' and "notification_digest_items"."attempted_at" is null) or ("notification_digest_items"."outcome" <> 'selected' and "notification_digest_items"."attempted_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "notification_warning_observations" (
	"step_id" uuid NOT NULL,
	"warning_kind" text NOT NULL,
	"present" boolean NOT NULL,
	"evidence_revision" text NOT NULL,
	"capture_generation" integer NOT NULL,
	"revision" bigint DEFAULT 0 NOT NULL,
	"first_observed_at" timestamp with time zone NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "notification_warning_observations_step_id_warning_kind_pk" PRIMARY KEY("step_id","warning_kind"),
	CONSTRAINT "notification_warning_observations_valid" CHECK ("notification_warning_observations"."warning_kind" in ('needs_recheck','rule_updated','retired','source_check_overdue') and "notification_warning_observations"."evidence_revision" ~ '^[a-f0-9]{64}$' and "notification_warning_observations"."capture_generation" >= 1 and "notification_warning_observations"."revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE "search_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"search_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"capture_generation" integer NOT NULL,
	"actor_user_id" text,
	"origin_id" uuid NOT NULL,
	"home_id" uuid,
	"comment_id" uuid,
	"step_id" uuid,
	"vote_subject_key" uuid,
	"warning_kind" text,
	CONSTRAINT "search_changes_kind" CHECK ("search_changes"."kind" in ('home.added','home.updated','vote.changed','comment.added','step.created','warning.added','warning.removed')),
	CONSTRAINT "search_changes_generation" CHECK ("search_changes"."capture_generation" >= 1),
	CONSTRAINT "search_changes_warning" CHECK ("search_changes"."warning_kind" is null or "search_changes"."warning_kind" in ('needs_recheck','rule_updated','retired','source_check_overdue')),
	CONSTRAINT "search_changes_resource" CHECK ((
    ("search_changes"."kind" in ('home.added','home.updated') and "search_changes"."home_id" is not null and "search_changes"."comment_id" is null and "search_changes"."step_id" is null and "search_changes"."vote_subject_key" is null and "search_changes"."warning_kind" is null)
    or ("search_changes"."kind" = 'vote.changed' and "search_changes"."home_id" is not null and "search_changes"."vote_subject_key" is not null and "search_changes"."comment_id" is null and "search_changes"."step_id" is null and "search_changes"."warning_kind" is null)
    or ("search_changes"."kind" = 'comment.added' and "search_changes"."home_id" is not null and "search_changes"."comment_id" is not null and "search_changes"."step_id" is null and "search_changes"."vote_subject_key" is null and "search_changes"."warning_kind" is null)
    or ("search_changes"."kind" = 'step.created' and "search_changes"."step_id" is not null and "search_changes"."home_id" is null and "search_changes"."comment_id" is null and "search_changes"."vote_subject_key" is null and "search_changes"."warning_kind" is null)
    or ("search_changes"."kind" in ('warning.added','warning.removed') and "search_changes"."step_id" is not null and "search_changes"."warning_kind" is not null and "search_changes"."home_id" is null and "search_changes"."comment_id" is null and "search_changes"."vote_subject_key" is null)
  ))
);
--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD COLUMN "digest_access_baseline" jsonb;--> statement-breakpoint
ALTER TABLE "notification_runtime" ADD COLUMN "capture_protocol" integer;--> statement-breakpoint
ALTER TABLE "notification_runtime" ADD COLUMN "capture_generation" integer;--> statement-breakpoint
ALTER TABLE "notification_runtime" ADD COLUMN "digest_footer_ready" boolean;--> statement-breakpoint
ALTER TABLE "notification_digest_items" ADD CONSTRAINT "notification_digest_items_search_id_searches_id_fk" FOREIGN KEY ("search_id") REFERENCES "public"."searches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_digest_items" ADD CONSTRAINT "notification_digest_items_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_digest_items" ADD CONSTRAINT "notification_digest_items_opportunity_id_notification_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."notification_opportunities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_digest_items" ADD CONSTRAINT "notification_digest_items_envelope_id_notification_deliveries_id_fk" FOREIGN KEY ("envelope_id") REFERENCES "public"."notification_deliveries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_warning_observations" ADD CONSTRAINT "notification_warning_observations_step_id_steps_id_fk" FOREIGN KEY ("step_id") REFERENCES "public"."steps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_changes" ADD CONSTRAINT "search_changes_search_id_searches_id_fk" FOREIGN KEY ("search_id") REFERENCES "public"."searches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_changes" ADD CONSTRAINT "search_changes_actor_user_id_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_changes" ADD CONSTRAINT "search_changes_home_id_homes_id_fk" FOREIGN KEY ("home_id") REFERENCES "public"."homes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_changes" ADD CONSTRAINT "search_changes_comment_id_comments_id_fk" FOREIGN KEY ("comment_id") REFERENCES "public"."comments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "search_changes" ADD CONSTRAINT "search_changes_step_id_steps_id_fk" FOREIGN KEY ("step_id") REFERENCES "public"."steps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notification_digest_items_user_idx" ON "notification_digest_items" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "notification_digest_items_opportunity_idx" ON "notification_digest_items" USING btree ("opportunity_id");--> statement-breakpoint
CREATE INDEX "notification_digest_items_envelope_idx" ON "notification_digest_items" USING btree ("envelope_id");--> statement-breakpoint
CREATE INDEX "notification_warning_observations_time_idx" ON "notification_warning_observations" USING btree ("observed_at","step_id","warning_kind");--> statement-breakpoint
CREATE INDEX "notification_warning_observations_generation_idx" ON "notification_warning_observations" USING btree ("capture_generation","step_id");--> statement-breakpoint
CREATE UNIQUE INDEX "search_changes_origin_uidx" ON "search_changes" USING btree ("search_id","kind","origin_id");--> statement-breakpoint
CREATE INDEX "search_changes_search_time_idx" ON "search_changes" USING btree ("search_id","occurred_at","id");--> statement-breakpoint
CREATE INDEX "search_changes_time_idx" ON "search_changes" USING btree ("occurred_at","id");--> statement-breakpoint
CREATE INDEX "search_changes_home_idx" ON "search_changes" USING btree ("home_id") WHERE "search_changes"."home_id" is not null;--> statement-breakpoint
CREATE INDEX "search_changes_comment_idx" ON "search_changes" USING btree ("comment_id") WHERE "search_changes"."comment_id" is not null;--> statement-breakpoint
CREATE INDEX "search_changes_step_idx" ON "search_changes" USING btree ("step_id") WHERE "search_changes"."step_id" is not null;--> statement-breakpoint
CREATE INDEX "search_changes_actor_idx" ON "search_changes" USING btree ("actor_user_id") WHERE "search_changes"."actor_user_id" is not null;--> statement-breakpoint
CREATE INDEX "search_changes_vote_pair_idx" ON "search_changes" USING btree ("home_id","actor_user_id","occurred_at" DESC NULLS LAST) WHERE "search_changes"."kind" = 'vote.changed';--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_digest_baseline" CHECK ("notification_preferences"."digest_access_baseline" is null or coalesce((
    jsonb_typeof("notification_preferences"."digest_access_baseline") = 'object'
    and "notification_preferences"."digest_access_baseline"->'version' = '1'::jsonb
    and jsonb_typeof("notification_preferences"."digest_access_baseline"->'captureGeneration') = 'number'
    and ("notification_preferences"."digest_access_baseline"->>'captureGeneration') ~ '^[1-9][0-9]*$'
    and jsonb_typeof("notification_preferences"."digest_access_baseline"->'observedAt') = 'string'
    and jsonb_typeof("notification_preferences"."digest_access_baseline"->'membership') in ('object','null')
    and case when jsonb_typeof("notification_preferences"."digest_access_baseline"->'participants') = 'array'
      then jsonb_array_length("notification_preferences"."digest_access_baseline"->'participants') <= 500
        and not jsonb_path_exists("notification_preferences"."digest_access_baseline", '$.participants[*] ? (@.type() != "object")') else false end
    and case when jsonb_typeof("notification_preferences"."digest_access_baseline"->'assignments') = 'array'
      then jsonb_array_length("notification_preferences"."digest_access_baseline"->'assignments') <= 2000
        and not jsonb_path_exists("notification_preferences"."digest_access_baseline", '$.assignments[*] ? (@.type() != "object")') else false end
  ),false));--> statement-breakpoint
ALTER TABLE "notification_runtime" ADD CONSTRAINT "notification_runtime_capture_protocol" CHECK ("notification_runtime"."capture_protocol" is null or "notification_runtime"."capture_protocol" = 1);--> statement-breakpoint
ALTER TABLE "notification_runtime" ADD CONSTRAINT "notification_runtime_capture_generation" CHECK ("notification_runtime"."capture_generation" is null or "notification_runtime"."capture_generation" >= 1);--> statement-breakpoint
ALTER TABLE "notification_runtime" ADD CONSTRAINT "notification_runtime_capture_state" CHECK ("notification_runtime"."capture_protocol" is null or ("notification_runtime"."capture_generation" is not null and "notification_runtime"."capture_generation" >= 1 and "notification_runtime"."capture_started_at" is not null));