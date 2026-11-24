CREATE TABLE "data_deletion_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"target_kind" text DEFAULT 'search' NOT NULL,
	"search_id" uuid,
	"search_id_snapshot" uuid NOT NULL,
	"requester_user_id" text,
	"requester_user_id_snapshot" text,
	"mutation_id" uuid NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"purge_after" timestamp with time zone NOT NULL,
	"copy_version" text NOT NULL,
	"parent_request_id" uuid,
	"state" text DEFAULT 'pending' NOT NULL,
	"stage" text DEFAULT 'adopt_output_manifests' NOT NULL,
	"cursor" text,
	"lease_token" uuid,
	"lease_expires_at" timestamp with time zone,
	"generation" integer DEFAULT 0 NOT NULL,
	"cancelled_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"database_erased_at" timestamp with time zone,
	"last_error" text,
	"security_notice_state" text DEFAULT 'not_applicable' NOT NULL,
	CONSTRAINT "data_deletion_requests_target_chk" CHECK ("data_deletion_requests"."target_kind" = 'search'),
	CONSTRAINT "data_deletion_requests_state_chk" CHECK ("data_deletion_requests"."state" in ('pending','erasing','cleanup_pending','cancelled','completed')),
	CONSTRAINT "data_deletion_requests_notice_chk" CHECK ("data_deletion_requests"."security_notice_state" = 'not_applicable'),
	CONSTRAINT "data_deletion_requests_generation_chk" CHECK ("data_deletion_requests"."generation" >= 0),
	CONSTRAINT "data_deletion_requests_stage_chk" CHECK (length("data_deletion_requests"."stage") between 1 and 80),
	CONSTRAINT "data_deletion_requests_error_chk" CHECK ("data_deletion_requests"."last_error" is null or "data_deletion_requests"."last_error" in ('database','configuration','lease_lost','inventory')),
	CONSTRAINT "data_deletion_requests_lease_chk" CHECK (("data_deletion_requests"."lease_token" is null) = ("data_deletion_requests"."lease_expires_at" is null))
);
--> statement-breakpoint
CREATE TABLE "data_rights_cleanup_objects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid,
	"search_id_snapshot" uuid NOT NULL,
	"provider_kind" text NOT NULL,
	"object_id" uuid NOT NULL,
	"locator" text,
	"earliest_safe_delete" timestamp with time zone NOT NULL,
	"state" text DEFAULT 'cleanup_pending' NOT NULL,
	"retry_at" timestamp with time zone,
	"reservation" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "data_rights_cleanup_objects_kind_chk" CHECK ("data_rights_cleanup_objects"."provider_kind" in ('photo','photo_upload','document')),
	CONSTRAINT "data_rights_cleanup_objects_state_chk" CHECK ("data_rights_cleanup_objects"."state" in ('cleanup_pending','completed')),
	CONSTRAINT "data_rights_cleanup_objects_reservation_chk" CHECK ("data_rights_cleanup_objects"."reservation" = '{}'::jsonb),
	CONSTRAINT "data_rights_cleanup_objects_locator_chk" CHECK ("data_rights_cleanup_objects"."locator" is null or octet_length("data_rights_cleanup_objects"."locator") <= 8192)
);
--> statement-breakpoint
CREATE TABLE "data_rights_runtime" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"worker_origin" text,
	"project_id" text,
	"generation" integer DEFAULT 0 NOT NULL,
	"lease_token" uuid,
	"lease_expires_at" timestamp with time zone,
	"cursor" uuid,
	"last_success_at" timestamp with time zone,
	"verified_plan" text,
	"restore_window_hours" integer,
	"retention_checked_at" timestamp with time zone,
	"replay_ledger_hash" text,
	"replay_cursor" uuid,
	"replay_generation" integer,
	CONSTRAINT "data_rights_runtime_replay_chk" CHECK (("data_rights_runtime"."replay_ledger_hash" is null and "data_rights_runtime"."replay_cursor" is null and "data_rights_runtime"."replay_generation" is null) or ("data_rights_runtime"."replay_ledger_hash" is not null and "data_rights_runtime"."replay_ledger_hash" ~ '^[a-f0-9]{64}$' and "data_rights_runtime"."replay_generation" is not null and "data_rights_runtime"."replay_generation" >= 0)),
	CONSTRAINT "data_rights_runtime_singleton_chk" CHECK ("data_rights_runtime"."id" = 1),
	CONSTRAINT "data_rights_runtime_generation_chk" CHECK ("data_rights_runtime"."generation" >= 0),
	CONSTRAINT "data_rights_runtime_window_chk" CHECK ("data_rights_runtime"."restore_window_hours" is null or "data_rights_runtime"."restore_window_hours" between 0 and 840),
	CONSTRAINT "data_rights_runtime_lease_chk" CHECK (("data_rights_runtime"."lease_token" is null) = ("data_rights_runtime"."lease_expires_at" is null))
);
--> statement-breakpoint
ALTER TABLE "searches" ADD COLUMN "deletion_request_id" uuid;--> statement-breakpoint
ALTER TABLE "data_deletion_requests" ADD CONSTRAINT "data_deletion_requests_search_id_searches_id_fk" FOREIGN KEY ("search_id") REFERENCES "public"."searches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_deletion_requests" ADD CONSTRAINT "data_deletion_requests_requester_user_id_user_id_fk" FOREIGN KEY ("requester_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_rights_cleanup_objects" ADD CONSTRAINT "data_rights_cleanup_objects_request_id_data_deletion_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."data_deletion_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "data_deletion_requests_search_idx" ON "data_deletion_requests" USING btree ("search_id");--> statement-breakpoint
CREATE INDEX "data_deletion_requests_requester_idx" ON "data_deletion_requests" USING btree ("requester_user_id");--> statement-breakpoint
CREATE INDEX "data_deletion_requests_parent_idx" ON "data_deletion_requests" USING btree ("parent_request_id");--> statement-breakpoint
CREATE INDEX "data_deletion_requests_due_idx" ON "data_deletion_requests" USING btree ("state","purge_after","id");--> statement-breakpoint
CREATE UNIQUE INDEX "data_deletion_requests_mutation_uidx" ON "data_deletion_requests" USING btree ("search_id_snapshot","mutation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "data_deletion_requests_active_uidx" ON "data_deletion_requests" USING btree ("search_id_snapshot") WHERE "data_deletion_requests"."state" in ('pending','erasing','cleanup_pending');--> statement-breakpoint
CREATE UNIQUE INDEX "data_rights_cleanup_objects_object_uidx" ON "data_rights_cleanup_objects" USING btree ("request_id","provider_kind","object_id");--> statement-breakpoint
CREATE UNIQUE INDEX "data_rights_cleanup_objects_scope_object_uidx" ON "data_rights_cleanup_objects" USING btree ("search_id_snapshot","provider_kind","object_id");--> statement-breakpoint
CREATE INDEX "data_rights_cleanup_objects_unscoped_idx" ON "data_rights_cleanup_objects" USING btree ("search_id_snapshot","id") WHERE "data_rights_cleanup_objects"."request_id" is null and "data_rights_cleanup_objects"."state" = 'cleanup_pending';--> statement-breakpoint
CREATE INDEX "data_rights_cleanup_objects_due_idx" ON "data_rights_cleanup_objects" USING btree ("state","retry_at");