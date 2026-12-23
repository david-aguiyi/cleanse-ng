/**
 * Central configuration. Pilot defaults are read from environment so operations
 * can tune them without a code deployment (Blueprint §4 Configurability, §10.2).
 */

function num(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export const appConfig = {
  appUrl: process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000",
  currency: "NGN",
  timezone: "Africa/Lagos",
  quoteTtlSeconds: num("QUOTE_TTL_SECONDS", 600), // 10 min quote validity
} as const;

/** Configurable dispatch policy — starting values, not product promises. */
export const dispatchConfig = {
  round1Size: num("DISPATCH_ROUND_1_SIZE", 5),
  pushGraceSeconds: num("DISPATCH_PUSH_GRACE_SECONDS", 60),
  round2AfterSeconds: num("DISPATCH_ROUND_2_AFTER_SECONDS", 120),
  round2Size: num("DISPATCH_ROUND_2_SIZE", 10),
  offerTtlSeconds: num("DISPATCH_OFFER_TTL_SECONDS", 300),
  escalationSeconds: num("DISPATCH_ESCALATION_SECONDS", 300),
} as const;

/**
 * Configurable cleaner-payout share used only for the offer/earnings DISPLAY.
 * This is a pilot display default, not a pay promise; real cleaner pay, transport
 * and supplies are internal unit economics (Blueprint Appendix A.3). Store in
 * config so operations can tune it without a deploy.
 */
export const payoutConfig = {
  cleanerPayoutBps: num("CLEANER_PAYOUT_BPS", 7000), // 70% of customer total (display)
} as const;

/** SMS cost logging — provider rate varies; store as config (Appendix C). */
export const smsConfig = {
  unitCostKobo: num("SMS_UNIT_COST_KOBO", 0), // per-segment estimate for cost reporting
} as const;

/** Cleaner share-card lifetime (Blueprint §12.1). */
export const shareCardConfig = {
  ttlHours: num("SHARE_CARD_TTL_HOURS", 24), // hours after scheduled service
} as const;

/** Feature flags. Kept here so build order stages can be toggled per environment. */
export const featureFlags = {
  paystackEnabled: Boolean(process.env.PAYSTACK_SECRET_KEY),
  asapBookingEnabled: process.env.FEATURE_ASAP_BOOKING === "true",
} as const;

export type CommissionUnlockMode = "cash_collected" | "full_payment_only";
export type CommissionScope = "first_month_only" | "recurring";
export type AttributionMode = "last_touch" | "first_touch";

/** Marketer & Affiliate tracking configuration (env-configurable). */
export const marketerConfig = {
  siteUrl:
    process.env.NEXT_PUBLIC_SITE_URL ??
    process.env.NEXT_PUBLIC_APP_URL ??
    "https://cleanse.ng",
  commissionRate: num("MARKETER_COMMISSION_RATE", 0.2),
  commissionScope: (process.env.COMMISSION_SCOPE === "recurring"
    ? "recurring"
    : "first_month_only") as CommissionScope,
  commissionUnlockMode: (process.env.COMMISSION_UNLOCK_MODE === "full_payment_only"
    ? "full_payment_only"
    : "cash_collected") as CommissionUnlockMode,
  attributionMode: (process.env.MARKETER_ATTRIBUTION_MODE === "first_touch"
    ? "first_touch"
    : "last_touch") as AttributionMode,
  refTtlDays: num("MARKETER_REF_TTL_DAYS", 30),
} as const;
