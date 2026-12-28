/**
 * Pure operational pricing, supplies deductions, cleaner splits, and
 * subscription/visit lifecycle rules for Cleanse Jobs & Payouts.
 */

import { normalizeSlot, type CanonicalSlot } from "../invoice/schedule";

export const CLEANER_SHARE_BPS = 7000; // 70% cleaner cut after supplies

export const JOB_STATUSES = ["PENDING", "ACTIVE", "PAUSED", "ENDED", "TERMINATED"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const VISIT_STATUSES = ["SCHEDULED", "SERVED", "PAUSED", "CANCELLED"] as const;
export type VisitStatus = (typeof VISIT_STATUSES)[number];

export type SuppliesStatus = "FIXED" | "PENDING" | "FINALIZED";

export interface CleanerSplit {
  shareBps: number;
  amountNaira: number;
}

export interface JobEconomics {
  sessionsCount: number;
  invoiceTotalNaira: number;
  pricePerCleanNaira: number;
  suppliesIsFixed: boolean;
  suppliesPerVisitNaira: number;
  suppliesTotalNaira: number;
  netBasePerCleanNaira: number;
  cleanerPoolPerCleanNaira: number;
  planCleanerCutNaira: number;
  cleanseProfitPerCleanNaira: number;
  planCleanseProfitNaira: number;
  profitMarginPct: number;
  cleanerSplits: CleanerSplit[];
}

export interface OrderMarginBreakdown {
  revenueNaira: number;
  suppliesTotalNaira: number;
  cleanerPayoutNaira: number;
  netProfitNaira: number;
  profitMarginPct: number;
  realizedRevenueNaira: number;
  realizedSuppliesNaira: number;
  realizedCleanerPayoutNaira: number;
  realizedProfitNaira: number;
  suppliesStatus: SuppliesStatus;
  hasLockedPayoutOverride: boolean;
}

const REGULAR_SERVICE_NAMES = new Set([
  "residential home cleaning",
  "regular cleaning",
  "regular home cleaning",
  "regular house cleaning",
  "routine cleaning",
]);

/**
 * Only standard Regular/Routine home cleaning has fixed per-visit supplies tiers
 * (₦800 for 1–2BR, ₦1,500 for 3–5+BR). Deep, Move-in/Move-out, Post-Fumigation,
 * and custom services have variable supplies starting at ₦0 until updated.
 */
export function isRegularCleaningService(serviceName?: string | null): boolean {
  const normalized = String(serviceName ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!normalized) return true;
  return REGULAR_SERVICE_NAMES.has(normalized);
}

/**
 * Cleaning supplies base kit cost by bedroom tier:
 * - Regular cleaning: ₦800 per 4-visit cycle (1–2 bedrooms), ₦1,500 (3–5+ bedrooms)
 *   (So 1–4 visits = 1× kit, 5–8 visits = 2× kit / doubles for 8 visits.)
 * - Non-regular cleaning: variable (starts at ₦0 until actual spend is recorded)
 */
export function suppliesDeductionPerVisit(
  bedrooms: number,
  _materialsBy?: string | null,
  serviceName?: string | null,
  sessionsCount = 1
): number {
  const total = fixedSuppliesTotalForPlan(bedrooms, sessionsCount, serviceName);
  if (total <= 0) return 0;
  const sessions =
    Number.isFinite(sessionsCount) && sessionsCount > 0 ? Math.floor(sessionsCount) : 1;
  return Math.round(total / sessions);
}

/**
 * Total fixed supplies cost for a regular cleaning plan:
 * 1× tier (₦800 / ₦1,500) for 1–4 visits, doubling (2×) for 5–8 visits (twice weekly).
 */
export function fixedSuppliesTotalForPlan(
  bedrooms: number,
  sessionsCount = 1,
  serviceName?: string | null
): number {
  if (serviceName != null && !isRegularCleaningService(serviceName)) {
    return 0;
  }
  const br = Number.isFinite(bedrooms) && bedrooms > 0 ? Math.floor(bedrooms) : 1;
  const baseTier = br <= 2 ? 800 : 1500;
  const sessions =
    Number.isFinite(sessionsCount) && sessionsCount > 0 ? Math.floor(sessionsCount) : 1;
  const packs = Math.max(1, Math.ceil(sessions / 4));
  return baseTier * packs;
}

/**
 * Splits a single visit's 70% cleaner payout pool across 1 or 2 serving cleaners.
 * 1 cleaner -> 100% of the 70% pool.
 * 2 cleaners -> 50% / 50% (35% each of net base), summing strictly to poolNaira.
 */
export function splitCleanerPool(poolNaira: number, cleanerCount: number): CleanerSplit[] {
  const pool = Math.max(0, Math.round(poolNaira || 0));
  const count = Math.min(2, Math.max(0, Math.floor(cleanerCount || 0)));
  if (count === 0) return [];
  if (count === 1) return [{ shareBps: 10000, amountNaira: pool }];
  const first = Math.round(pool / 2);
  const second = pool - first;
  return [
    { shareBps: 5000, amountNaira: first },
    { shareBps: 5000, amountNaira: second },
  ];
}

export function computeInvoiceJobEconomics(input: {
  totalNaira: number;
  sessionsCount: number;
  bedrooms: number;
  materialsBy?: string | null;
  cleanerCount?: number;
  serviceName?: string | null;
  suppliesOverridePerVisitNaira?: number | null;
  customCleanerPoolPerCleanNaira?: number | null;
}): JobEconomics {
  const sessionsCount =
    Number.isFinite(input.sessionsCount) && input.sessionsCount > 0
      ? Math.floor(input.sessionsCount)
      : 1;
  const invoiceTotalNaira = Math.max(0, Math.round(input.totalNaira || 0));
  const pricePerCleanNaira = Math.round(invoiceTotalNaira / sessionsCount);
  const suppliesIsFixed =
    input.serviceName != null ? isRegularCleaningService(input.serviceName) : true;
  const hasOverride =
    !suppliesIsFixed &&
    input.suppliesOverridePerVisitNaira != null &&
    Number.isFinite(input.suppliesOverridePerVisitNaira) &&
    input.suppliesOverridePerVisitNaira >= 0;

  const suppliesPerVisitNaira = hasOverride
    ? Math.round(input.suppliesOverridePerVisitNaira as number)
    : suppliesDeductionPerVisit(input.bedrooms, input.materialsBy, input.serviceName, sessionsCount);
  const suppliesTotalNaira = hasOverride
    ? suppliesPerVisitNaira * sessionsCount
    : fixedSuppliesTotalForPlan(input.bedrooms, sessionsCount, input.serviceName);
  const netBasePerCleanNaira = Math.max(0, pricePerCleanNaira - suppliesPerVisitNaira);
  const hasCustomPool =
    !suppliesIsFixed &&
    input.customCleanerPoolPerCleanNaira != null &&
    Number.isFinite(input.customCleanerPoolPerCleanNaira) &&
    input.customCleanerPoolPerCleanNaira >= 0;
  const cleanerPoolPerCleanNaira = hasCustomPool
    ? Math.round(input.customCleanerPoolPerCleanNaira as number)
    : Math.round((netBasePerCleanNaira * CLEANER_SHARE_BPS) / 10000);
  const planCleanerCutNaira = cleanerPoolPerCleanNaira * sessionsCount;
  const cleanseProfitPerCleanNaira =
    pricePerCleanNaira - suppliesPerVisitNaira - cleanerPoolPerCleanNaira;
  const planCleanseProfitNaira = invoiceTotalNaira - suppliesTotalNaira - planCleanerCutNaira;
  const profitMarginPct =
    invoiceTotalNaira > 0
      ? Math.round((planCleanseProfitNaira / invoiceTotalNaira) * 1000) / 10
      : 0;
  const cleanerSplits = splitCleanerPool(cleanerPoolPerCleanNaira, input.cleanerCount ?? 1);

  return {
    sessionsCount,
    invoiceTotalNaira,
    pricePerCleanNaira,
    suppliesIsFixed,
    suppliesPerVisitNaira,
    suppliesTotalNaira,
    netBasePerCleanNaira,
    cleanerPoolPerCleanNaira,
    planCleanerCutNaira,
    cleanseProfitPerCleanNaira,
    planCleanseProfitNaira,
    profitMarginPct,
    cleanerSplits,
  };
}

/**
 * Computes full-contract and realized-to-date margin breakdown for an order.
 * If cleaner payouts have already been settled/locked while actual supplies changed
 * afterward, preserves the locked payout amount so realized profit stays accurate.
 */
export function computeOrderMargin(input: {
  invoiceTotalNaira: number;
  pricePerCleanNaira: number;
  sessionsCount: number;
  suppliesIsFixed: boolean;
  suppliesPerVisitNaira: number;
  suppliesActualTotalNaira: number | null;
  cleanerPoolPerCleanNaira: number;
  servedVisitsCount: number;
  paidEarningsNaira: number;
  unpaidEarningsNaira: number;
}): OrderMarginBreakdown {
  const sessions = Math.max(1, Math.floor(input.sessionsCount || 1));
  const revenueNaira = Math.max(0, Math.round(input.invoiceTotalNaira || 0));
  const pricePerClean =
    input.pricePerCleanNaira > 0
      ? Math.round(input.pricePerCleanNaira)
      : Math.round(revenueNaira / sessions);

  const suppliesStatus: SuppliesStatus = input.suppliesIsFixed
    ? "FIXED"
    : input.suppliesActualTotalNaira != null
      ? "FINALIZED"
      : "PENDING";

  const suppliesTotalNaira = input.suppliesIsFixed
    ? Math.max(0, Math.round(input.suppliesPerVisitNaira || 0)) * sessions
    : input.suppliesActualTotalNaira != null
      ? Math.max(0, Math.round(input.suppliesActualTotalNaira))
      : Math.max(0, Math.round(input.suppliesPerVisitNaira || 0)) * sessions;

  const served = Math.max(0, Math.floor(input.servedVisitsCount || 0));
  const paid = Math.max(0, Math.round(input.paidEarningsNaira || 0));
  const unpaid = Math.max(0, Math.round(input.unpaidEarningsNaira || 0));
  const accruedEarnings = paid + unpaid;
  const plannedFullCleanerCut = Math.max(0, Math.round(input.cleanerPoolPerCleanNaira || 0)) * sessions;
  const remainingUnserved = Math.max(0, sessions - served);
  const remainingPlannedCut = Math.max(0, Math.round(input.cleanerPoolPerCleanNaira || 0)) * remainingUnserved;

  // If paid earnings exist and differ from the current pool formula (e.g. actual
  // supplies updated after cleaner was already paid), keep the actual locked payout.
  const cleanerPayoutNaira =
    paid > 0
      ? accruedEarnings + remainingPlannedCut
      : Math.max(plannedFullCleanerCut, accruedEarnings);

  const hasLockedPayoutOverride =
    paid > 0 && !input.suppliesIsFixed && input.suppliesActualTotalNaira != null;

  const netProfitNaira = revenueNaira - suppliesTotalNaira - cleanerPayoutNaira;
  const profitMarginPct =
    revenueNaira > 0 ? Math.round((netProfitNaira / revenueNaira) * 1000) / 10 : 0;

  const realizedVisits = Math.min(served, sessions);
  const realizedRevenueNaira =
    realizedVisits >= sessions ? revenueNaira : pricePerClean * realizedVisits;
  const realizedSuppliesNaira =
    realizedVisits >= sessions
      ? suppliesTotalNaira
      : Math.round((suppliesTotalNaira / sessions) * realizedVisits);
  const realizedCleanerPayoutNaira =
    accruedEarnings > 0
      ? accruedEarnings
      : Math.max(0, Math.round(input.cleanerPoolPerCleanNaira || 0)) * realizedVisits;
  const realizedProfitNaira =
    realizedRevenueNaira - realizedSuppliesNaira - realizedCleanerPayoutNaira;

  return {
    revenueNaira,
    suppliesTotalNaira,
    cleanerPayoutNaira,
    netProfitNaira,
    profitMarginPct,
    realizedRevenueNaira,
    realizedSuppliesNaira,
    realizedCleanerPayoutNaira,
    realizedProfitNaira,
    suppliesStatus,
    hasLockedPayoutOverride,
  };
}

/**
 * Only ACTIVE jobs with reserveCalendar !== false reserve public booking slots
 * and show upcoming scheduled days on cleaner /pro dashboards.
 */
export function isJobActiveForCalendar(status: string | null | undefined, reserveCalendar?: boolean): boolean {
  return status === "ACTIVE" && reserveCalendar !== false;
}

/**
 * Determines target visit status for unserved visits when a job transitions to `nextStatus`.
 * SERVED visits are strictly preserved across ALL status transitions.
 */
export function targetStatusForUnservedVisit(
  nextJobStatus: JobStatus,
  currentVisitStatus: VisitStatus,
  visitDate: string,
  todayIso: string
): VisitStatus {
  if (currentVisitStatus === "SERVED") return "SERVED";

  switch (nextJobStatus) {
    case "ACTIVE":
      // Resuming/activating makes upcoming or previously paused visits active again.
      if (currentVisitStatus === "PAUSED" || (visitDate >= todayIso && currentVisitStatus === "CANCELLED")) {
        return "SCHEDULED";
      }
      return currentVisitStatus;
    case "PENDING":
      return currentVisitStatus === "PAUSED" ? "SCHEDULED" : currentVisitStatus;
    case "PAUSED":
      return currentVisitStatus === "SCHEDULED" && visitDate >= todayIso ? "PAUSED" : currentVisitStatus;
    case "ENDED":
      // Completing a plan counts due/past scheduled or paused visits as Served;
      // any visits strictly in the future are cancelled/freed.
      if (visitDate <= todayIso && (currentVisitStatus === "SCHEDULED" || currentVisitStatus === "PAUSED")) {
        return "SERVED";
      }
      return visitDate > todayIso || currentVisitStatus === "SCHEDULED" || currentVisitStatus === "PAUSED"
        ? "CANCELLED"
        : currentVisitStatus;
    case "TERMINATED":
      return visitDate >= todayIso || currentVisitStatus === "SCHEDULED" || currentVisitStatus === "PAUSED"
        ? "CANCELLED"
        : currentVisitStatus;
  }
}

/**
 * Pure helper to determine unpaid payout totals and which earning IDs settle
 * up through an inclusive `cutoffDate` (YYYY-MM-DD), ensuring rows already
 * linked to a `payoutId` can never be settled twice.
 */
export function selectEarningsForSettlement<
  T extends { id: string; earned_on: string; amount_naira: number; payout_id: string | null }
>(earnings: T[], cutoffDate: string): { ids: string[]; totalNaira: number; count: number } {
  const eligible = earnings.filter((e) => !e.payout_id && e.earned_on <= cutoffDate);
  const totalNaira = eligible.reduce((sum, e) => sum + Math.max(0, Math.round(e.amount_naira)), 0);
  return {
    ids: eligible.map((e) => e.id),
    totalNaira,
    count: eligible.length,
  };
}

export interface AddressUnlockState {
  unlocked: boolean;
  unlockTimeLabel: string;
}

const SLOT_UNLOCK_WINDOW: Record<string, { unlockHour: number; label: string }> = {
  "8am - 12pm": { unlockHour: 7, label: "7:00 AM" },
  "1pm - 5pm": { unlockHour: 12, label: "12:00 PM" },
  // Legacy slot fallbacks for already-scheduled visits
  "8am - 11am": { unlockHour: 7, label: "7:00 AM" },
  "11am - 2pm": { unlockHour: 10, label: "10:00 AM" },
  "2pm - 5pm": { unlockHour: 13, label: "1:00 PM" },
};

/**
 * Hides exact client house details from Cleanse Pros until 1 hour before
 * the scheduled visit window on job morning (Africa/Lagos, UTC+1), and hides
 * them again after the visit day passes.
 */
export function isAddressUnlockedForSlot(
  visitDate: string,
  slot: string,
  now: Date = new Date()
): AddressUnlockState {
  const cfg = SLOT_UNLOCK_WINDOW[slot] ?? { unlockHour: 7, label: "7:00 AM" };
  const unlockHourStr = String(cfg.unlockHour).padStart(2, "0");
  const unlockMs = Date.parse(`${visitDate}T${unlockHourStr}:00:00+01:00`);
  const endOfDayMs = Date.parse(`${visitDate}T23:59:59+01:00`);
  const nowMs = now.getTime();
  const unlocked = Number.isFinite(unlockMs) && nowMs >= unlockMs && nowMs <= endOfDayMs;
  return {
    unlocked,
    unlockTimeLabel: `${cfg.label} on job day`,
  };
}

/**
 * Timestamp variant for online bookings: unlocks 1 hour before scheduled_start_at
 * and hides again 12 hours after scheduled_start_at (or when already completed).
 */
export function isAddressUnlockedForTimestamp(
  scheduledStartAtIso: string,
  now: Date = new Date()
): AddressUnlockState {
  const startMs = Date.parse(scheduledStartAtIso);
  if (!Number.isFinite(startMs)) {
    return { unlocked: false, unlockTimeLabel: "1 hour before job start" };
  }
  const unlockMs = startMs - 60 * 60 * 1000;
  const expireMs = startMs + 12 * 60 * 60 * 1000;
  const nowMs = now.getTime();
  const label = new Intl.DateTimeFormat("en-NG", {
    timeZone: "Africa/Lagos",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(unlockMs));

  return {
    unlocked: nowMs >= unlockMs && nowMs <= expireMs,
    unlockTimeLabel: label,
  };
}

// ---------------------------------------------------------------------------
// Outside Cleaners, 50% Partial Payment Tracking & Serving Timeline Helpers
// ---------------------------------------------------------------------------

export function isExternalCleanerRecord(
  cleaner: { is_external?: boolean | null; cleaner_code?: string | null } | null | undefined
): boolean {
  if (!cleaner) return false;
  return Boolean(cleaner.is_external) || /^EXT-/i.test(String(cleaner.cleaner_code ?? "").trim());
}

export const CLIENT_PAYMENT_STATUSES = ["UNPAID", "DEPOSIT_PAID", "FULLY_PAID"] as const;
export type ClientPaymentStatus = (typeof CLIENT_PAYMENT_STATUSES)[number];

export interface ClientPaymentBreakdown {
  paymentStatus: ClientPaymentStatus;
  depositPct: number;
  totalNaira: number;
  amountPaidNaira: number;
  balanceDueNaira: number;
  paidPct: number;
}

export function normalizeDepositPct(rawDepositPct: unknown, fallback = 50): number {
  if (rawDepositPct === null || rawDepositPct === undefined || rawDepositPct === "") {
    return fallback;
  }
  const n = Number(rawDepositPct);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(100, Math.round(n)));
}

export function resolveClientPaymentStatus(
  rawPaymentStatus: unknown,
  jobStatus?: string | null,
  depositPct = 50
): ClientPaymentStatus {
  const up = String(rawPaymentStatus ?? "").trim().toUpperCase();
  if ((CLIENT_PAYMENT_STATUSES as readonly string[]).includes(up)) {
    return up as ClientPaymentStatus;
  }
  const js = String(jobStatus ?? "ACTIVE").trim().toUpperCase();
  if (js === "PENDING" || js === "TERMINATED") return "UNPAID";
  if (js === "ENDED") return "FULLY_PAID";
  return depositPct < 100 ? "DEPOSIT_PAID" : "FULLY_PAID";
}

/**
 * Calculates exact Naira paid so far and remaining balance left to request from the client
 * across the 3 explicit states (`UNPAID`, `DEPOSIT_PAID`, `FULLY_PAID`) with zero reminders.
 */
export function computeClientPaymentBreakdown(input: {
  totalNaira: number;
  rawDepositPct?: unknown;
  paymentStatus?: unknown;
  jobStatus?: string | null;
}): ClientPaymentBreakdown {
  const totalNaira = Math.max(0, Math.round(Number(input.totalNaira) || 0));
  const rawDep = normalizeDepositPct(input.rawDepositPct, 50);
  const paymentStatus = resolveClientPaymentStatus(input.paymentStatus, input.jobStatus, rawDep);

  if (paymentStatus === "UNPAID") {
    return {
      paymentStatus: "UNPAID",
      depositPct: rawDep,
      totalNaira,
      amountPaidNaira: 0,
      balanceDueNaira: totalNaira,
      paidPct: 0,
    };
  }

  if (paymentStatus === "FULLY_PAID") {
    return {
      paymentStatus: "FULLY_PAID",
      depositPct: rawDep,
      totalNaira,
      amountPaidNaira: totalNaira,
      balanceDueNaira: 0,
      paidPct: 100,
    };
  }

  // DEPOSIT_PAID: if the invoice deposit % was 100 (full upfront) and operator explicitly
  // switched it to Deposit Paid (50%), compute 50%; otherwise honour the invoice deposit %.
  const effectivePct = rawDep >= 1 && rawDep < 100 ? rawDep : 50;
  const amountPaidNaira = Math.round((totalNaira * effectivePct) / 100);
  const balanceDueNaira = Math.max(0, totalNaira - amountPaidNaira);

  return {
    paymentStatus: "DEPOSIT_PAID",
    depositPct: effectivePct,
    totalNaira,
    amountPaidNaira,
    balanceDueNaira,
    paidPct: effectivePct,
  };
}

export type TimelineGroupKey = "TODAY" | "TOMORROW" | "THIS_WEEK" | "UPCOMING" | "NEEDS_SCHEDULE";

export function addDaysIsoDate(isoDate: string, days: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return isoDate;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  return dt.toISOString().slice(0, 10);
}

export function classifyVisitTimelineGroup(
  nextVisitDate: string | null | undefined,
  todayIso: string
): TimelineGroupKey {
  if (!nextVisitDate || !/^\d{4}-\d{2}-\d{2}$/.test(nextVisitDate) || nextVisitDate < todayIso) {
    return "NEEDS_SCHEDULE";
  }
  if (nextVisitDate === todayIso) return "TODAY";
  if (nextVisitDate === addDaysIsoDate(todayIso, 1)) return "TOMORROW";
  if (nextVisitDate <= addDaysIsoDate(todayIso, 7)) return "THIS_WEEK";
  return "UPCOMING";
}

export function slotChronologicalRank(slot: string | null | undefined): number {
  const s = String(slot ?? "").trim().toLowerCase();
  if (s === "8am - 12pm" || s === "8am - 11am") return 1;
  if (s === "11am - 2pm") return 2;
  if (s === "1pm - 5pm" || s === "2pm - 5pm") return 3;
  return 9;
}

export interface TimelineSortableItem {
  nextVisitDate?: string | null;
  nextVisitSlot?: string | null;
  clientName?: string | null;
  invoiceNumber?: string | null;
}

export function compareActiveTimelineItems(
  a: TimelineSortableItem,
  b: TimelineSortableItem,
  todayIso: string
): number {
  const aValid = Boolean(a.nextVisitDate && a.nextVisitDate >= todayIso);
  const bValid = Boolean(b.nextVisitDate && b.nextVisitDate >= todayIso);
  if (aValid && !bValid) return -1;
  if (!aValid && bValid) return 1;

  if (aValid && bValid) {
    const dateCmp = String(a.nextVisitDate).localeCompare(String(b.nextVisitDate));
    if (dateCmp !== 0) return dateCmp;
    const slotCmp = slotChronologicalRank(a.nextVisitSlot) - slotChronologicalRank(b.nextVisitSlot);
    if (slotCmp !== 0) return slotCmp;
  }

  const nameCmp = String(a.clientName ?? "").localeCompare(String(b.clientName ?? ""), undefined, {
    sensitivity: "base",
  });
  if (nameCmp !== 0) return nameCmp;

  return String(b.invoiceNumber ?? "").localeCompare(String(a.invoiceNumber ?? ""), undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

/**
 * Plans which unserved visits to remove, insert, or keep when re-syncing an
 * invoice schedule so preserved SERVED visits + newly scheduled visits never
 * exceed `sessionsCount` (e.g. when switching weekdays mid-month).
 */
export function planSyncedVisits<
  TCurrent extends { id: string; visit_date: string; slot: string; status: VisitStatus },
  TDesired extends { date: string; slot: CanonicalSlot },
>(params: {
  currentVisits: TCurrent[];
  desiredVisits: TDesired[];
  sessionsCount: number;
}): {
  removeIds: string[];
  toInsert: TDesired[];
  keptUnserved: TCurrent[];
} {
  const { currentVisits, desiredVisits, sessionsCount } = params;
  const visitNormKey = (date: string, slot: string) => `${date}|${normalizeSlot(slot) || slot}`;

  const desiredSorted = [...desiredVisits].sort((a, b) => a.date.localeCompare(b.date));
  const desiredKeys = new Set(desiredSorted.map((v) => `${v.date}|${v.slot}`));

  const servedCount = currentVisits.filter((cv) => cv.status === "SERVED").length;
  const remainingSlots =
    sessionsCount > 0 ? Math.max(0, sessionsCount - servedCount) : desiredSorted.length;

  const currentServedKeys = new Set(
    currentVisits
      .filter((cv) => cv.status === "SERVED")
      .map((cv) => visitNormKey(cv.visit_date, cv.slot))
  );
  const desiredUnservedPool = desiredSorted.filter(
    (dv) => !currentServedKeys.has(`${dv.date}|${dv.slot}`)
  );
  const selectedDesiredUnserved =
    remainingSlots === 0
      ? []
      : desiredUnservedPool.slice(Math.max(0, desiredUnservedPool.length - remainingSlots));
  const selectedUnservedKeys = new Set(
    selectedDesiredUnserved.map((dv) => `${dv.date}|${dv.slot}`)
  );

  const removeIds = currentVisits
    .filter((cv) => {
      if (cv.status === "SERVED") return false;
      const key = visitNormKey(cv.visit_date, cv.slot);
      return !desiredKeys.has(key) || !selectedUnservedKeys.has(key);
    })
    .map((cv) => cv.id);

  const currentByKey = new Map<string, TCurrent>();
  for (const cv of currentVisits) {
    currentByKey.set(visitNormKey(cv.visit_date, cv.slot), cv);
  }

  const toInsert = selectedDesiredUnserved.filter(
    (dv) => !currentByKey.has(`${dv.date}|${dv.slot}`)
  );

  const keptUnserved = currentVisits.filter(
    (cv) => cv.status !== "SERVED" && selectedUnservedKeys.has(visitNormKey(cv.visit_date, cv.slot))
  );

  return { removeIds, toInsert, keptUnserved };
}
