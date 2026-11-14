ALTER TABLE "searches" DROP CONSTRAINT "searches_owner_user_id_unique";--> statement-breakpoint
CREATE INDEX "invitations_inviter_created_idx" ON "invitations" USING btree ("invited_by_user_id","created_at");--> statement-breakpoint
CREATE INDEX "searches_owner_user_id_idx" ON "searches" USING btree ("owner_user_id");