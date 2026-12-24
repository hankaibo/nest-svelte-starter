CREATE TABLE "sync_changes" (
	"seq" bigserial PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"resource" varchar(60) NOT NULL,
	"record_id" uuid NOT NULL,
	"operation" varchar(10) NOT NULL,
	"version" integer NOT NULL,
	"payload" jsonb,
	"changed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sync_mutations" (
	"tenant_id" uuid NOT NULL,
	"idempotency_key" varchar(100) NOT NULL,
	"resource" varchar(60) NOT NULL,
	"record_id" uuid NOT NULL,
	"operation" varchar(10) NOT NULL,
	"response" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sync_mutations_tenant_id_idempotency_key_pk" PRIMARY KEY("tenant_id","idempotency_key")
);
--> statement-breakpoint
CREATE TABLE "sync_records" (
	"tenant_id" uuid NOT NULL,
	"resource" varchar(60) NOT NULL,
	"record_id" uuid NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sync_records_tenant_id_resource_record_id_pk" PRIMARY KEY("tenant_id","resource","record_id")
);
--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "kind" varchar(20) DEFAULT 'team' NOT NULL;--> statement-breakpoint
ALTER TABLE "sync_changes" ADD CONSTRAINT "sync_changes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_changes" ADD CONSTRAINT "sync_changes_changed_by_users_id_fk" FOREIGN KEY ("changed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_mutations" ADD CONSTRAINT "sync_mutations_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_records" ADD CONSTRAINT "sync_records_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sync_changes_tenant_seq_idx" ON "sync_changes" USING btree ("tenant_id","seq");--> statement-breakpoint
CREATE INDEX "sync_changes_tenant_resource_seq_idx" ON "sync_changes" USING btree ("tenant_id","resource","seq");