CREATE TABLE "document_files" (
	"document_id" uuid PRIMARY KEY NOT NULL,
	"object_id" uuid NOT NULL,
	"source_document_id" uuid,
	"deal_id" uuid,
	"check_version" text NOT NULL,
	"blocked_at" timestamp with time zone,
	"block_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_files_block_chk" CHECK (("document_files"."blocked_at" is null) = ("document_files"."block_code" is null))
);
--> statement-breakpoint
CREATE TABLE "document_objects" (
	"id" uuid PRIMARY KEY NOT NULL,
	"plan_id" uuid NOT NULL,
	"locator" text NOT NULL,
	"upload_id" uuid NOT NULL,
	"uploaded_at" timestamp with time zone NOT NULL,
	"sha256" text,
	"mime_type" text,
	"byte_size" bigint,
	"page_count" integer,
	"check_version" text,
	"verified_at" timestamp with time zone,
	"state" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_objects_state_chk" CHECK ("document_objects"."state" in ('quarantined','available','disposal_pending','deleting','disposed')),
	CONSTRAINT "document_objects_sha_chk" CHECK ("document_objects"."sha256" is null or "document_objects"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "document_objects_available_chk" CHECK ("document_objects"."state" <> 'available' or ("document_objects"."sha256" is not null and "document_objects"."mime_type" = 'application/pdf' and "document_objects"."byte_size" > 0 and "document_objects"."page_count" between 1 and 200 and "document_objects"."verified_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "document_storage_reservations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"operation" text NOT NULL,
	"mutation_id" uuid NOT NULL,
	"plan_id" uuid,
	"object_id" uuid,
	"disposal_locator" text,
	"storage_bytes" bigint DEFAULT 0 NOT NULL,
	"store_read_bytes" bigint DEFAULT 0 NOT NULL,
	"browser_bytes" bigint DEFAULT 0 NOT NULL,
	"origin_transfer_bytes" bigint DEFAULT 0 NOT NULL,
	"simple_ops" integer DEFAULT 0 NOT NULL,
	"advanced_ops" integer DEFAULT 0 NOT NULL,
	"token_issued_at" timestamp with time zone,
	"outcome" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone,
	CONSTRAINT "document_storage_reservations_operation_chk" CHECK ("document_storage_reservations"."operation" in ('upload','verify','read','page_read','delete')),
	CONSTRAINT "document_storage_reservations_outcome_chk" CHECK ("document_storage_reservations"."outcome" in ('reserved','succeeded','failed','uncertain','released')),
	CONSTRAINT "document_storage_reservations_bytes_chk" CHECK (least("document_storage_reservations"."storage_bytes", "document_storage_reservations"."store_read_bytes", "document_storage_reservations"."browser_bytes", "document_storage_reservations"."origin_transfer_bytes", "document_storage_reservations"."simple_ops", "document_storage_reservations"."advanced_ops") >= 0)
);
--> statement-breakpoint
CREATE TABLE "document_uploads" (
	"id" uuid PRIMARY KEY NOT NULL,
	"document_id" uuid,
	"plan_id" uuid NOT NULL,
	"deal_id" uuid,
	"uploader_user_id" text,
	"object_path" text NOT NULL,
	"declared_size" integer NOT NULL,
	"category" text NOT NULL,
	"confirmation_version" text NOT NULL,
	"confirmed_at" timestamp with time zone NOT NULL,
	"state" text NOT NULL,
	"token_issued_at" timestamp with time zone,
	"token_expires_at" timestamp with time zone,
	"uploaded_at" timestamp with time zone,
	"lease_until" timestamp with time zone,
	"attempt_id" uuid,
	"outcome" text,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_uploads_state_chk" CHECK ("document_uploads"."state" in ('prepared','token_issued','uploaded','checking','available','rejected','expired')),
	CONSTRAINT "document_uploads_category_chk" CHECK ("document_uploads"."category" in ('preapproval_letter','buyer_agreement','purchase_contract','disclosure','hoa_package','condo_package','inspection_report','loan_estimate','closing_disclosure')),
	CONSTRAINT "document_uploads_size_chk" CHECK ("document_uploads"."declared_size" between 1 and 20971520),
	CONSTRAINT "document_uploads_path_chk" CHECK ("document_uploads"."object_path" ~ '^documents/[0-9a-f-]{36}/[0-9a-f-]{36}\.pdf$'),
	CONSTRAINT "document_uploads_outcome_chk" CHECK ("document_uploads"."outcome" is null or char_length("document_uploads"."outcome") <= 64)
);
--> statement-breakpoint
ALTER TABLE "document_files" ADD CONSTRAINT "document_files_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_files" ADD CONSTRAINT "document_files_object_id_document_objects_id_fk" FOREIGN KEY ("object_id") REFERENCES "public"."document_objects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_files" ADD CONSTRAINT "document_files_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_uploads" ADD CONSTRAINT "document_uploads_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_uploads" ADD CONSTRAINT "document_uploads_uploader_user_id_user_id_fk" FOREIGN KEY ("uploader_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "document_files_object_idx" ON "document_files" USING btree ("object_id");--> statement-breakpoint
CREATE UNIQUE INDEX "document_files_deal_copy_uidx" ON "document_files" USING btree ("source_document_id","deal_id") WHERE "document_files"."source_document_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "document_objects_locator_uidx" ON "document_objects" USING btree ("locator");--> statement-breakpoint
CREATE UNIQUE INDEX "document_objects_upload_uidx" ON "document_objects" USING btree ("upload_id");--> statement-breakpoint
CREATE INDEX "document_objects_plan_idx" ON "document_objects" USING btree ("plan_id");--> statement-breakpoint
CREATE UNIQUE INDEX "document_storage_reservations_mutation_uidx" ON "document_storage_reservations" USING btree ("mutation_id","operation");--> statement-breakpoint
CREATE INDEX "document_storage_reservations_created_idx" ON "document_storage_reservations" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "document_storage_reservations_plan_idx" ON "document_storage_reservations" USING btree ("plan_id");--> statement-breakpoint
CREATE UNIQUE INDEX "document_uploads_path_uidx" ON "document_uploads" USING btree ("object_path");--> statement-breakpoint
CREATE UNIQUE INDEX "document_uploads_one_active_uidx" ON "document_uploads" USING btree ("document_id") WHERE "document_uploads"."state" in ('prepared','token_issued','uploaded','checking');--> statement-breakpoint
CREATE INDEX "document_uploads_plan_idx" ON "document_uploads" USING btree ("plan_id");