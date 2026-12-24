CREATE TABLE "plans" (
	"code" varchar(40) PRIMARY KEY NOT NULL,
	"name" varchar(80) NOT NULL,
	"limits" jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- Seed built-in plans before adding the tenants.plan foreign key.
INSERT INTO "plans" ("code", "name", "limits", "active") VALUES
	('free', '免费版', '{"storageBytes":209715200,"aiMonthlyTokens":50000,"aiMonthlyCalls":200,"storesMax":1,"membersMax":5}'::jsonb, true),
	('pro', '专业版', '{"storageBytes":21474836480,"aiMonthlyTokens":2000000,"aiMonthlyCalls":2000,"storesMax":5,"membersMax":30}'::jsonb, true),
	('max', '旗舰版', '{"storageBytes":214748364800,"aiMonthlyTokens":20000000,"aiMonthlyCalls":20000,"storesMax":null,"membersMax":null}'::jsonb, true)
ON CONFLICT ("code") DO NOTHING;
--> statement-breakpoint
CREATE TABLE "ai_usage_counters" (
	"tenant_id" uuid NOT NULL,
	"period" char(7) NOT NULL,
	"feature" varchar(60) DEFAULT '*' NOT NULL,
	"calls" integer DEFAULT 0 NOT NULL,
	"input_tokens" bigint DEFAULT 0 NOT NULL,
	"output_tokens" bigint DEFAULT 0 NOT NULL,
	"total_tokens" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_usage_counters_tenant_id_period_feature_pk" PRIMARY KEY("tenant_id","period","feature")
);
--> statement-breakpoint
CREATE TABLE "tenant_quota_overrides" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"key" varchar(40) NOT NULL,
	"value" bigint NOT NULL,
	"note" varchar(200),
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tenant_usage" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"storage_bytes" bigint DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_usage_counters" ADD CONSTRAINT "ai_usage_counters_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_quota_overrides" ADD CONSTRAINT "tenant_quota_overrides_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_usage" ADD CONSTRAINT "tenant_usage_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_usage_counters_tenant_period_idx" ON "ai_usage_counters" USING btree ("tenant_id","period");--> statement-breakpoint
CREATE UNIQUE INDEX "tenant_quota_overrides_tenant_key_idx" ON "tenant_quota_overrides" USING btree ("tenant_id","key");--> statement-breakpoint
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_plan_plans_code_fk" FOREIGN KEY ("plan") REFERENCES "public"."plans"("code") ON DELETE no action ON UPDATE no action;