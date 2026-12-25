CREATE TABLE "platform_audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_admin_id" uuid NOT NULL,
	"target_admin_id" uuid NOT NULL,
	"action" varchar(80) NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "platform_admins" ADD COLUMN "role" varchar(20) DEFAULT 'admin' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_usage_events" ADD COLUMN "reserved_tokens" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "platform_audit_events" ADD CONSTRAINT "platform_audit_events_actor_admin_id_platform_admins_id_fk" FOREIGN KEY ("actor_admin_id") REFERENCES "public"."platform_admins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform_audit_events" ADD CONSTRAINT "platform_audit_events_target_admin_id_platform_admins_id_fk" FOREIGN KEY ("target_admin_id") REFERENCES "public"."platform_admins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "platform_audit_events_created_idx" ON "platform_audit_events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "platform_audit_events_target_idx" ON "platform_audit_events" USING btree ("target_admin_id");--> statement-breakpoint
CREATE INDEX "users_avatar_key_idx" ON "users" USING btree ("avatar_key");--> statement-breakpoint
CREATE INDEX "ai_usage_events_status_created_idx" ON "ai_usage_events" USING btree ("status","created_at");--> statement-breakpoint
UPDATE "platform_admins" SET "role" = 'superadmin', "updated_at" = now() WHERE "id" = (SELECT "id" FROM "platform_admins" ORDER BY "created_at" ASC, "id" ASC LIMIT 1) AND NOT EXISTS (SELECT 1 FROM "platform_admins" WHERE "role" = 'superadmin');
