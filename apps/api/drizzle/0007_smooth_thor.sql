CREATE TABLE "file_upload_intents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"uploaded_by" uuid,
	"key" varchar(255) NOT NULL,
	"purpose" varchar(40) NOT NULL,
	"visibility" varchar(10) DEFAULT 'private' NOT NULL,
	"content_type" varchar(80) NOT NULL,
	"size_bytes" bigint NOT NULL,
	"status" varchar(12) DEFAULT 'pending' NOT NULL,
	"file_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "file_upload_intents" ADD CONSTRAINT "file_upload_intents_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_upload_intents" ADD CONSTRAINT "file_upload_intents_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_upload_intents" ADD CONSTRAINT "file_upload_intents_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "file_upload_intents_key_idx" ON "file_upload_intents" USING btree ("key");--> statement-breakpoint
CREATE INDEX "file_upload_intents_tenant_status_expires_idx" ON "file_upload_intents" USING btree ("tenant_id","status","expires_at");