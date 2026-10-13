ALTER TABLE "memberships" DROP CONSTRAINT "memberships_role_chk";
--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_role_chk" CHECK ("memberships"."role" in ('buyer', 'partner', 'family', 'realtor'));
--> statement-breakpoint
ALTER TABLE "invitations" DROP CONSTRAINT "invitations_role_chk";
--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_role_chk" CHECK ("invitations"."role" in ('partner', 'family', 'realtor'));
--> statement-breakpoint
ALTER TABLE "votes" DROP CONSTRAINT "votes_role_chk";
--> statement-breakpoint
ALTER TABLE "votes" ADD CONSTRAINT "votes_role_chk" CHECK ("votes"."voter_role" in ('buyer', 'partner', 'family', 'realtor'));
--> statement-breakpoint
ALTER TABLE "comments" DROP CONSTRAINT "comments_role_chk";
--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_role_chk" CHECK ("comments"."author_role" in ('buyer', 'partner', 'family', 'realtor'));
