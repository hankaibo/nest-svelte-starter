import { z } from "zod";
import { uuidSchema } from "./common.js";
import { PLAN_SOURCE_VALUES } from "./tenants.js";

export const SUBSCRIPTION_STATUS_VALUES = [
  "active",
  "grace_period",
  "billing_retry",
  "expired",
  "revoked",
] as const;

export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUS_VALUES)[number];

export const subscriptionStatusSchema = z.enum(SUBSCRIPTION_STATUS_VALUES);
export const planSourceSchema = z.enum(PLAN_SOURCE_VALUES);

export const APPLE_ENVIRONMENT_VALUES = ["sandbox", "production"] as const;
export type AppleEnvironment = (typeof APPLE_ENVIRONMENT_VALUES)[number];

/** Only a compact JWS (`header.payload.signature`) signed by Apple; server extracts IDs itself. */
export const appleReceiptSchema = z
  .string()
  .trim()
  .min(20, "receipt must be an Apple compact JWS")
  .refine(
    (value) => value.split(".").length === 3,
    "receipt must be a compact JWS (3 segments)",
  );

export const appleSyncInputSchema = z.object({
  /** StoreKit 2 `transaction.jwsRepresentation` (not base64-encoded jsonRepresentation). */
  receipt: appleReceiptSchema,
});

export const appleRestoreInputSchema = z.object({
  /** StoreKit 2 current-entitlement JWS obtained after `AppStore.sync()` / StoreKit transaction listener. */
  receipt: appleReceiptSchema,
});

export const appleNotificationInputSchema = z.object({
  /** App Store Server Notifications V2 `signedPayload` (compact JWS). */
  signedPayload: appleReceiptSchema,
});

export const appleSubscriptionSchema = z.object({
  id: uuidSchema,
  tenantId: uuidSchema,
  originalTransactionId: z.string(),
  lastTransactionId: z.string(),
  productId: z.string(),
  plan: z.string(),
  status: subscriptionStatusSchema,
  environment: z.enum(APPLE_ENVIRONMENT_VALUES),
  appAccountToken: uuidSchema.nullable(),
  autoRenewStatus: z.boolean(),
  expiresAt: z.string().datetime().nullable(),
  gracePeriodExpiresAt: z.string().datetime().nullable(),
  signedDate: z.string().datetime().nullable(),
  lastVerifiedAt: z.string().datetime(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const appleSubscriptionViewSchema = z.object({
  subscription: appleSubscriptionSchema.nullable(),
  subscriptions: z.array(appleSubscriptionSchema),
  plan: z.string(),
  planSource: planSourceSchema,
});

export const appleSyncResultSchema = z.object({
  subscription: appleSubscriptionSchema,
  plan: z.string(),
  planSource: planSourceSchema,
  updated: z.boolean(),
});

export const appleRestoreResultSchema = z.object({
  restored: z.boolean(),
  subscription: appleSubscriptionSchema.nullable(),
  plan: z.string(),
  planSource: planSourceSchema,
});

export const appleProductMappingSchema = z.object({
  productId: z.string(),
  plan: z.string(),
});

export const appleProductListSchema = z.object({
  products: z.array(appleProductMappingSchema),
});

export const appleNotificationAckSchema = z.object({
  handled: z.boolean(),
  duplicate: z.boolean().optional(),
});

export type AppleSyncInput = z.infer<typeof appleSyncInputSchema>;
export type AppleRestoreInput = z.infer<typeof appleRestoreInputSchema>;
export type AppleNotificationInput = z.infer<
  typeof appleNotificationInputSchema
>;
export type AppleSubscription = z.infer<typeof appleSubscriptionSchema>;
export type AppleSubscriptionView = z.infer<typeof appleSubscriptionViewSchema>;
export type AppleSyncResult = z.infer<typeof appleSyncResultSchema>;
export type AppleRestoreResult = z.infer<typeof appleRestoreResultSchema>;
export type AppleProductMapping = z.infer<typeof appleProductMappingSchema>;
export type AppleProductList = z.infer<typeof appleProductListSchema>;
export type AppleNotificationAck = z.infer<typeof appleNotificationAckSchema>;
