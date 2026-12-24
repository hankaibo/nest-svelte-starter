CREATE TABLE "apple_subscription_notifications" (
	"notification_uuid" varchar(64) PRIMARY KEY NOT NULL,
	"notification_type" varchar(64) NOT NULL,
	"subtype" varchar(64),
	"tenant_id" uuid,
	"original_transaction_id" varchar(128),
	"environment" varchar(20),
	"result" varchar(32) NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"signed_date" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "apple_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"original_transaction_id" varchar(128) NOT NULL,
	"last_transaction_id" varchar(128) NOT NULL,
	"product_id" varchar(200) NOT NULL,
	"plan" varchar(40) NOT NULL,
	"status" varchar(24) NOT NULL,
	"environment" varchar(20) NOT NULL,
	"app_account_token" uuid,
	"auto_renew_status" boolean DEFAULT true NOT NULL,
	"expires_at" timestamp with time zone,
	"grace_period_expires_at" timestamp with time zone,
	"signed_date" timestamp with time zone,
	"last_verified_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tenants" ADD COLUMN "plan_source" varchar(20) DEFAULT 'default' NOT NULL;--> statement-breakpoint
UPDATE "tenants" SET "plan_source" = 'manual' WHERE "plan" <> 'free';--> statement-breakpoint
ALTER TABLE "apple_subscription_notifications" ADD CONSTRAINT "apple_subscription_notifications_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "apple_subscriptions" ADD CONSTRAINT "apple_subscriptions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "apple_subscription_notifications_tenant_created_idx" ON "apple_subscription_notifications" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "apple_subscription_notifications_original_tx_idx" ON "apple_subscription_notifications" USING btree ("original_transaction_id");--> statement-breakpoint
CREATE UNIQUE INDEX "apple_subscriptions_original_tx_idx" ON "apple_subscriptions" USING btree ("original_transaction_id");--> statement-breakpoint
CREATE INDEX "apple_subscriptions_tenant_created_idx" ON "apple_subscriptions" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "apple_subscriptions_last_verified_idx" ON "apple_subscriptions" USING btree ("last_verified_at");