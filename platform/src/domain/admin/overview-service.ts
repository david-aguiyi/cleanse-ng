/**
 * AdminOverviewService — lightweight read-only telemetry for the /admin Command
 * Overview dashboard and live left-sidebar badge counts. Focused on the core
 * Cleanse workflow: Invoices -> Jobs & Visits -> Cleanse Pros -> Payouts.
 */
import "server-only";
import { serviceClient } from "@/db/service-client";
import { cachedAdminRead } from "@/lib/admin-cache";
import { lagosTodayIso } from "@/domain/invoice/schedule";
import {
  isMissingJobSchemaError,
  isMissingVariableSuppliesColumnError,
} from "@/domain/job/invoice-job-service";
import {
  computeClientPaymentBreakdown,
  computeOrderMargin,
  extractStoredPaymentStatus,
  getServiceCategory,
  isRegularCleaningService,
  type ClientPaymentStatus,
  type ServiceCategory,
  type SuppliesStatus,
} from "@/domain/job/pricing";
import { summarizeMonthlyPayouts } from "@/domain/payout/payout-summary";
import { processDueAutoRenewals } from "@/domain/job/renewal-service";
import {
  listSuppliesExpenses,
  type SuppliesExpenseRow,
} from "@/domain/admin/supplies-service";
import { buildMonthlyAnalytics, type MonthlyAnalyticsPoint } from "./monthly-analytics";

export type { MonthlyAnalyticsPoint, SuppliesExpenseRow };

export interface AdminNavCounts {
  jobsActionNeeded: number;
  onboardingsPending: number;
  applicantsNew: number;
  payoutsDuePros: number;
}

export interface AttentionItem {
  id: string;
  kind:
    | "UNASSIGNED_JOB"
    | "PENDING_JOB"
    | "CONTRACT_ENDED"
    | "ONBOARDING_REVIEW"
    | "NEW_APPLICANT"
    | "PAYOUT_MISSING_BANK"
    | "SUPPLIES_UNFINALIZED";
  tone: "red" | "amber" | "purple";
  title: string;
  detail: string;
  href: string;
  cta: string;
}

export interface TodayVisitItem {
  visitId: string;
  jobId: string;
  invoiceNumber: string;
  slot: string;
  visitStatus: string;
  clientName: string;
  clientArea: string;
  serviceName: string;
  cleaners: Array<{ id: string; cleaner_code: string; full_name: string }>;
  poolNaira: number;
}

export interface OverviewRecentJob {
  id: string;
  invoice_number: string;
  client_name: string;
  client_area: string;
  service_name: string;
  status: string;
  cleaner_count: number;
  contract_end: string | null;
}

export interface OrderFinancialRow {
  jobId: string;
  invoiceNumber: string;
  status: string;
  clientName: string;
  clientArea: string;
  serviceName: string;
  serviceCategory: ServiceCategory;
  propertyBedrooms: number;
  billing: string;
  sessionsCount: number;
  visitsServed: number;
  visitsTotal: number;
  cleanerNames: string[];
  monthKey: string;
  dateLabel: string;
  suppliesIsFixed: boolean;
  suppliesStatus: SuppliesStatus;
  suppliesPerVisitNaira: number;
  suppliesTotalNaira: number;
  suppliesActualTotalNaira: number | null;
  suppliesNotes: string | null;
  transportSupportEnabled: boolean;
  transportSupportNaira: number;
  transportSupportNote: string | null;
  clientPaymentStatus: ClientPaymentStatus;
  depositPct: number;
  invoiceTotalNaira: number;
  revenueNaira: number; // Paid Monies collected
  balanceDueNaira: number; // To Be Balanced (0 when FULLY_PAID or TERMINATED)
  waivedBalanceNaira: number; // Unserved balance waived on TERMINATED
  pricePerCleanNaira: number;
  cleanerPoolPerCleanNaira: number;
  cleanerPayoutNaira: number;
  netProfitNaira: number;
  profitMarginPct: number;
  realizedRevenueNaira: number;
  realizedSuppliesNaira: number;
  realizedCleanerPayoutNaira: number;
  realizedProfitNaira: number;
  paidEarningsNaira: number;
  unpaidEarningsNaira: number;
  hasLockedPayoutOverride: boolean;
}

export interface FinancialAggregate {
  orderCount: number;
  invoicedTotalNaira: number;
  revenueNaira: number; // Paid Monies collected
  toBeBalancedNaira: number; // Active uncollected balances
  toBeBalancedCount: number;
  suppliesTotalNaira: number;
  fixedSuppliesNaira: number;
  variableSuppliesNaira: number;
  pendingVariableCount: number;
  transportSupportNaira: number;
  cleanerPayoutNaira: number;
  netProfitNaira: number;
  profitMarginPct: number;
}

export interface AdminOverviewData {
  todayIso: string;
  currentMonthKey: string;
  counts: AdminNavCounts;
  kpis: {
    todayTotal: number;
    todayServed: number;
    todayUpcoming: number;
    activeJobsCount: number;
    jobsActionNeeded: number;
    activeProsCount: number;
    hiringQueueCount: number;
    unpaidPoolNaira: number;
    unpaidProsCount: number;
    currentMonthLabel: string;
    paidThisMonthNaira: number;
    paidThisMonthWorkersCount: number;
    paidTotalAllTimeNaira: number;
    paidWorkersAllTimeCount: number;
  };
  financialSummary: {
    allTime: FinancialAggregate;
    thisMonth: FinancialAggregate;
  };
  suppliesLedger: {
    schemaReady: boolean;
    items: SuppliesExpenseRow[];
    totalAllTimeNaira: number;
    totalThisMonthNaira: number;
  };
  monthlyAnalytics: MonthlyAnalyticsPoint[];
  orderFinancials: OrderFinancialRow[];
  attention: AttentionItem[];
  todayVisits: TodayVisitItem[];
  recentJobs: OverviewRecentJob[];
}

function countJobsNeedingAction(
  jobs: Array<{
    id: string;
    status: string;
    contract_end: string | null;
    invoice_job_cleaners?: Array<{ cleaner_id: string }> | null;
  }>,
  todayIso: string
): Set<string> {
  const flagged = new Set<string>();
  for (const j of jobs) {
    const cleaners = Array.isArray(j.invoice_job_cleaners) ? j.invoice_job_cleaners : [];
    const needsPro = j.status === "ACTIVE" && cleaners.length === 0;
    const isPending = j.status === "PENDING";
    const suggestedEnd =
      j.status === "ACTIVE" && Boolean(j.contract_end) && String(j.contract_end) < todayIso;
    if (needsPro || isPending || suggestedEnd) flagged.add(j.id);
  }
  return flagged;
}

/** Fast SWR-cached sidebar notification counters shown across every /admin page. */
export async function getAdminNavCounts(): Promise<AdminNavCounts> {
  return cachedAdminRead("admin:nav-counts", async () => {
    const db = serviceClient();
    const todayIso = lagosTodayIso();

    const [jobsRes, onboardingsRes, applicantsRes, earningsRes] = await Promise.all([
      db
        .from("invoice_jobs")
        .select("id, status, contract_end, invoice_job_cleaners(cleaner_id)")
        .in("status", ["ACTIVE", "PENDING"]),
      db
        .from("cleaner_onboardings")
        .select("id", { count: "exact", head: true })
        .in("status", ["SUBMITTED", "UNDER_REVIEW"]),
      db
        .from("cleaner_applications")
        .select("id", { count: "exact", head: true })
        .eq("status", "NEW"),
      db.from("cleaner_visit_earnings").select("cleaner_id").is("payout_id", null),
    ]);

    const flaggedJobs =
      jobsRes.error && isMissingJobSchemaError(jobsRes.error)
        ? 0
        : countJobsNeedingAction((jobsRes.data ?? []) as Array<any>, todayIso).size;

    const unpaidProIds = new Set<string>();
    if (!earningsRes.error && Array.isArray(earningsRes.data)) {
      for (const row of earningsRes.data as Array<{ cleaner_id?: string }>) {
        if (row.cleaner_id) unpaidProIds.add(row.cleaner_id);
      }
    }

    return {
      jobsActionNeeded: flaggedJobs,
      onboardingsPending: onboardingsRes.error ? 0 : onboardingsRes.count ?? 0,
      applicantsNew: applicantsRes.error ? 0 : applicantsRes.count ?? 0,
      payoutsDuePros: unpaidProIds.size,
    };
  });
}

function summarizeFinancials(
  rows: OrderFinancialRow[],
  sharedSuppliesTotalNaira: number
): FinancialAggregate {
  let invoicedTotalNaira = 0;
  let revenueNaira = 0;
  let toBeBalancedNaira = 0;
  let toBeBalancedCount = 0;
  let transportSupportNaira = 0;
  let cleanerPayoutNaira = 0;

  for (const r of rows) {
    invoicedTotalNaira += r.invoiceTotalNaira;
    revenueNaira += r.revenueNaira;
    if (r.balanceDueNaira > 0) {
      toBeBalancedNaira += r.balanceDueNaira;
      toBeBalancedCount += 1;
    }
    transportSupportNaira += r.transportSupportNaira;
    cleanerPayoutNaira += r.cleanerPayoutNaira;
  }

  const suppliesTotalNaira = Math.max(0, Math.round(sharedSuppliesTotalNaira || 0));
  const netProfitNaira =
    revenueNaira - cleanerPayoutNaira - transportSupportNaira - suppliesTotalNaira;

  const profitMarginPct =
    revenueNaira > 0 ? Math.round((netProfitNaira / revenueNaira) * 1000) / 10 : 0;

  return {
    orderCount: rows.length,
    invoicedTotalNaira,
    revenueNaira,
    toBeBalancedNaira,
    toBeBalancedCount,
    suppliesTotalNaira,
    fixedSuppliesNaira: 0,
    variableSuppliesNaira: suppliesTotalNaira,
    pendingVariableCount: 0,
    transportSupportNaira,
    cleanerPayoutNaira,
    netProfitNaira,
    profitMarginPct,
  };
}

/** Full telemetry payload for the /admin Command Overview landing page (single parallel DB wave). */
export async function getAdminOverviewData(): Promise<AdminOverviewData> {
  return cachedAdminRead("admin:overview", loadAdminOverviewData);
}

async function loadAdminOverviewData(): Promise<AdminOverviewData> {
  // Silently process any due auto-renew monthly plans before reading telemetry.
  await processDueAutoRenewals().catch(() => undefined);

  const db = serviceClient();
  const todayIso = lagosTodayIso();
  const currentMonthKey = todayIso.slice(0, 7);

  const JOB_SELECT_FULL =
    "id, invoice_number, status, client_name, client_area, service_name, property_bedrooms, billing, sessions_count, contract_start, contract_end, invoice_total_naira, price_per_clean_naira, supplies_per_visit_naira, cleaner_pool_per_clean_naira, supplies_is_fixed, supplies_actual_total_naira, supplies_finalized_at, supplies_notes, transport_support_enabled, transport_support_naira, transport_support_note, client_payment_status, deposit_pct, amount_paid_naira, balance_due_naira, deposit_paid_at, fully_paid_at, created_at, updated_at, invoice:invoices(data), invoice_job_cleaners(slot_order, cleaner:cleaners(id, cleaner_code, full_name)), invoice_job_visits(id, visit_date, slot, status, cleaner_visit_earnings(amount_naira, payout_id))";
  const JOB_SELECT_LEGACY =
    "id, invoice_number, status, client_name, client_area, service_name, property_bedrooms, billing, sessions_count, contract_start, contract_end, invoice_total_naira, price_per_clean_naira, supplies_per_visit_naira, cleaner_pool_per_clean_naira, created_at, updated_at, invoice:invoices(data), invoice_job_cleaners(slot_order, cleaner:cleaners(id, cleaner_code, full_name)), invoice_job_visits(id, visit_date, slot, status, cleaner_visit_earnings(amount_naira, payout_id))";

  const [
    initialJobsRes,
    visitsRes,
    activeProsRes,
    onboardingsRes,
    applicantsRes,
    earningsRes,
    banksRes,
    payoutsRes,
    onboardingTimelineRes,
    cleanersTimelineRes,
    suppliesLedgerRes,
  ] = await Promise.all([
    db
      .from("invoice_jobs")
      .select(JOB_SELECT_FULL)
      .order("updated_at", { ascending: false })
      .limit(120),
    db
      .from("invoice_job_visits")
      .select("id, job_id, visit_date, slot, status")
      .eq("visit_date", todayIso)
      .neq("status", "CANCELLED"),
    db
      .from("cleaners")
      .select("id", { count: "exact", head: true })
      .eq("account_status", "ACTIVE")
      .not("cleaner_code", "ilike", "EXT-%"),
    db
      .from("cleaner_onboardings")
      .select("id, full_name, preferred_zone, nin_verified, guarantor_called, status")
      .in("status", ["SUBMITTED", "UNDER_REVIEW"])
      .order("created_at", { ascending: true })
      .limit(12),
    db
      .from("cleaner_applications")
      .select("id, full_name, residential_area, status")
      .eq("status", "NEW")
      .order("created_at", { ascending: true })
      .limit(12),
    db
      .from("cleaner_visit_earnings")
      .select("cleaner_id, earned_on, amount_naira, cleaner:cleaners(id, cleaner_code, full_name)")
      .is("payout_id", null),
    db.from("cleaner_bank_accounts").select("cleaner_id"),
    db
      .from("cleaner_payouts")
      .select("cleaner_id, period_key, cutoff_date, total_amount_naira, earning_count, settled_at"),
    db
      .from("cleaner_onboardings")
      .select("created_at")
      .order("created_at", { ascending: false })
      .limit(400),
    db
      .from("cleaners")
      .select("created_at")
      .not("cleaner_code", "ilike", "EXT-%")
      .order("created_at", { ascending: false })
      .limit(400),
    listSuppliesExpenses(),
  ]);

  let jobsRes = initialJobsRes;
  if (jobsRes.error && isMissingVariableSuppliesColumnError(jobsRes.error)) {
    jobsRes = (await db
      .from("invoice_jobs")
      .select(JOB_SELECT_LEGACY)
      .order("updated_at", { ascending: false })
      .limit(120)) as typeof jobsRes;
  }

  const jobs =
    jobsRes.error && isMissingJobSchemaError(jobsRes.error) ? [] : ((jobsRes.data ?? []) as Array<any>);

  // Extract embedded visits & earnings for non-PENDING orders with zero extra DB round-trips.
  const financialJobs = jobs.filter((j) => j.status !== "PENDING");
  const allVisitsByJob = new Map<string, Array<{ id: string; status: string }>>();
  const earningsByJob = new Map<string, { paid: number; unpaid: number }>();

  for (const j of financialJobs) {
    const rawVisits = Array.isArray(j.invoice_job_visits) ? j.invoice_job_visits : [];
    const visitList: Array<{ id: string; status: string }> = [];
    let paid = 0;
    let unpaid = 0;

    for (const v of rawVisits) {
      visitList.push({ id: v.id, status: v.status });
      const rawEarns = Array.isArray(v.cleaner_visit_earnings) ? v.cleaner_visit_earnings : [];
      for (const e of rawEarns) {
        const amt = Number(e.amount_naira || 0);
        if (e.payout_id) paid += amt;
        else unpaid += amt;
      }
    }

    allVisitsByJob.set(j.id, visitList);
    earningsByJob.set(j.id, { paid, unpaid });
  }

  const jobMap = new Map<string, any>();
  const jobCleanersMap = new Map<string, Array<{ id: string; cleaner_code: string; full_name: string }>>();

  let activeJobsCount = 0;
  for (const j of jobs) {
    if (j.status === "ACTIVE") activeJobsCount += 1;
    jobMap.set(j.id, j);
    const assigned = ((j.invoice_job_cleaners ?? []) as Array<any>)
      .slice()
      .sort((a, b) => Number(a.slot_order ?? 9) - Number(b.slot_order ?? 9))
      .map((entry) => entry.cleaner)
      .filter(Boolean);
    jobCleanersMap.set(j.id, assigned);
  }

  const flaggedJobIds = countJobsNeedingAction(jobs, todayIso);

  // Build priority attention feed (most urgent operational blockers first)
  const attention: AttentionItem[] = [];

  for (const j of jobs) {
    if (j.status !== "ACTIVE") continue;
    const cleaners = jobCleanersMap.get(j.id) ?? [];
    if (cleaners.length === 0) {
      attention.push({
        id: `unassigned-${j.id}`,
        kind: "UNASSIGNED_JOB",
        tone: "red",
        title: `No Pro assigned · ${j.client_name || j.invoice_number}`,
        detail: `${j.invoice_number} · ${j.client_area || "Ibadan"} · ${j.service_name}`,
        href: `/admin/jobs/${j.id}`,
        cta: "Assign Pro →",
      });
    }
  }

  for (const j of jobs) {
    if (j.status === "PENDING") {
      attention.push({
        id: `pending-${j.id}`,
        kind: "PENDING_JOB",
        tone: "amber",
        title: `Awaiting payment · ${j.client_name || j.invoice_number}`,
        detail: `${j.invoice_number} is a quote/pending plan — activate once payment clears.`,
        href: `/admin/jobs/${j.id}`,
        cta: "Review & Activate →",
      });
    }
  }

  for (const j of jobs) {
    if (j.status === "ACTIVE" && j.contract_end && String(j.contract_end) < todayIso) {
      attention.push({
        id: `ended-${j.id}`,
        kind: "CONTRACT_ENDED",
        tone: "amber",
        title: `Contract period finished · ${j.client_name || j.invoice_number}`,
        detail: `End date was ${j.contract_end}. Mark Ended or renew invoice.`,
        href: `/admin/jobs/${j.id}`,
        cta: "Update Status →",
      });
    }
  }

  const onboardings = (onboardingsRes.data ?? []) as Array<any>;
  for (const ob of onboardings) {
    attention.push({
      id: `ob-${ob.id}`,
      kind: "ONBOARDING_REVIEW",
      tone: "purple",
      title: `Onboarding review · ${ob.full_name}`,
      detail: `${ob.preferred_zone || "Zone unset"} · ${ob.nin_verified ? "NIN verified" : "Verify NIN"} · ${
        ob.guarantor_called ? "Guarantor called" : "Call guarantor"
      }`,
      href: `/admin/onboardings/${ob.id}`,
      cta: "Verify & Approve →",
    });
  }

  const applicants = (applicantsRes.data ?? []) as Array<any>;
  for (const app of applicants) {
    attention.push({
      id: `app-${app.id}`,
      kind: "NEW_APPLICANT",
      tone: "amber",
      title: `New Pro applicant · ${app.full_name}`,
      detail: app.residential_area ? `Lives in ${app.residential_area}` : "Awaiting shortlisting",
      href: `/admin/applicants/${app.id}`,
      cta: "Review →",
    });
  }

  // Unpaid earnings & missing bank details check
  const unpaidByPro = new Map<string, { name: string; code: string; total: number }>();
  let unpaidPoolNaira = 0;
  if (!earningsRes.error && Array.isArray(earningsRes.data)) {
    for (const row of earningsRes.data as Array<any>) {
      const amt = Number(row.amount_naira ?? 0);
      unpaidPoolNaira += amt;
      if (row.cleaner_id) {
        const prev = unpaidByPro.get(row.cleaner_id) ?? {
          name: row.cleaner?.full_name ?? "Cleanse Pro",
          code: row.cleaner?.cleaner_code ?? "",
          total: 0,
        };
        prev.total += amt;
        unpaidByPro.set(row.cleaner_id, prev);
      }
    }
  }

  const bankSet = new Set<string>(
    !banksRes.error && Array.isArray(banksRes.data)
      ? (banksRes.data as Array<{ cleaner_id: string }>).map((b) => b.cleaner_id)
      : []
  );

  for (const [cid, info] of unpaidByPro.entries()) {
    if (info.total > 0 && !bankSet.has(cid)) {
      const isExt = /^EXT-/i.test(info.code);
      attention.push({
        id: `bank-${cid}`,
        kind: "PAYOUT_MISSING_BANK",
        tone: isExt ? "amber" : "red",
        title: isExt
          ? `Settle outside cleaner · ${info.name}`
          : `Missing bank details · ${info.name}`,
        detail: isExt
          ? `${info.code} (Outside Cleaner) has ₦${info.total.toLocaleString("en-NG")} owed — add bank details or confirm direct payout.`
          : `${info.code} has ₦${info.total.toLocaleString("en-NG")} owed — ask them to add bank details on /pro/profile.`,
        href: isExt ? "/admin/payouts?view=due" : `/admin/cleaners/${cid}`,
        cta: isExt ? "Open Payouts Desk →" : "Open Pro Profile →",
      });
    }
  }

  // Today's scheduled visits ordered chronologically by slot
  const SLOT_ORDER: Record<string, number> = {
    "8am - 12pm": 1,
    "1pm - 5pm": 2,
    "8am - 11am": 1,
    "11am - 2pm": 2,
    "2pm - 5pm": 3,
  };
  const rawTodayVisits =
    visitsRes.error && isMissingJobSchemaError(visitsRes.error) ? [] : ((visitsRes.data ?? []) as Array<any>);

  const todayVisits: TodayVisitItem[] = rawTodayVisits
    .map((v) => {
      const job = jobMap.get(v.job_id);
      if (!job || job.status === "ENDED" || job.status === "TERMINATED") return null;
      return {
        visitId: v.id,
        jobId: v.job_id,
        invoiceNumber: job.invoice_number,
        slot: v.slot,
        visitStatus: v.status,
        clientName: job.client_name || "Unnamed Client",
        clientArea: job.client_area || "Ibadan",
        serviceName: job.service_name,
        cleaners: jobCleanersMap.get(v.job_id) ?? [],
        poolNaira: Number(job.cleaner_pool_per_clean_naira ?? 0),
      } satisfies TodayVisitItem;
    })
    .filter((item): item is TodayVisitItem => item !== null)
    .sort((a, b) => (SLOT_ORDER[a.slot] ?? 9) - (SLOT_ORDER[b.slot] ?? 9));

  const todayServed = todayVisits.filter((v) => v.visitStatus === "SERVED").length;
  const todayUpcoming = todayVisits.filter((v) => v.visitStatus !== "SERVED").length;

  const recentJobs: OverviewRecentJob[] = jobs.slice(0, 6).map((j) => ({
    id: j.id,
    invoice_number: j.invoice_number,
    client_name: j.client_name || "Unnamed Client",
    client_area: j.client_area || "—",
    service_name: j.service_name,
    status: j.status,
    cleaner_count: (jobCleanersMap.get(j.id) ?? []).length,
    contract_end: j.contract_end ?? null,
  }));

  const payoutRows =
    payoutsRes.error && isMissingJobSchemaError(payoutsRes.error)
      ? []
      : ((payoutsRes.data ?? []) as Array<any>);
  const paidSummary = summarizeMonthlyPayouts(payoutRows, currentMonthKey);

  // Build per-order Supplies Spend & Profit Margin ledger (excluding PENDING quotes).
  const orderFinancials: OrderFinancialRow[] = financialJobs
    .map((j) => {
      const assigned = jobCleanersMap.get(j.id) ?? [];
      const jVisits = allVisitsByJob.get(j.id) ?? [];
      const visitsServed = jVisits.filter((v) => v.status === "SERVED").length;
      const sessionsCount = Math.max(1, Number(j.sessions_count || 1));
      const earn = earningsByJob.get(j.id) ?? { paid: 0, unpaid: 0 };
      const suppliesIsFixed =
        typeof j.supplies_is_fixed === "boolean"
          ? j.supplies_is_fixed
          : isRegularCleaningService(j.service_name);
      const suppliesActualTotal =
        j.supplies_actual_total_naira != null ? Number(j.supplies_actual_total_naira) : null;

      const transportSupportEnabled = Boolean(j.transport_support_enabled);
      const transportSupportNaira = transportSupportEnabled
        ? Math.max(0, Math.round(Number(j.transport_support_naira || 0)))
        : 0;

      const invoiceTotalNaira = Math.max(0, Math.round(Number(j.invoice_total_naira || 0)));
      const invData = ((j.invoice?.data ?? {}) as Record<string, unknown>) || {};
      const pay = computeClientPaymentBreakdown({
        totalNaira: invoiceTotalNaira,
        rawDepositPct: invData.dep ?? j.deposit_pct,
        paymentStatus: extractStoredPaymentStatus(j, invData),
        jobStatus: j.status,
        servedVisitsCount: visitsServed,
      });

      // Omit zero-activity terminated quotes (unpaid, 0 served visits, 0 transport) from confirmed financials.
      if (
        j.status === "TERMINATED" &&
        pay.amountPaidNaira === 0 &&
        visitsServed === 0 &&
        earn.paid + earn.unpaid === 0 &&
        transportSupportNaira === 0
      ) {
        return null;
      }

      const margin = computeOrderMargin({
        invoiceTotalNaira,
        pricePerCleanNaira: Number(j.price_per_clean_naira || 0),
        sessionsCount,
        suppliesIsFixed,
        suppliesPerVisitNaira: 0,
        suppliesActualTotalNaira: null,
        cleanerPoolPerCleanNaira: Number(j.cleaner_pool_per_clean_naira || 0),
        servedVisitsCount: visitsServed,
        paidEarningsNaira: earn.paid,
        unpaidEarningsNaira: earn.unpaid,
        transportSupportNaira,
        jobStatus: j.status,
        amountPaidNaira: pay.amountPaidNaira,
        balanceDueNaira: pay.balanceDueNaira,
        waivedBalanceNaira: pay.waivedBalanceNaira,
      });

      const dateSource = String(j.contract_start || j.created_at || todayIso);
      const monthKey = dateSource.slice(0, 7);

      return {
        jobId: String(j.id),
        invoiceNumber: String(j.invoice_number),
        status: String(j.status),
        clientName: j.client_name || "Unnamed Client",
        clientArea: j.client_area || "Ibadan",
        serviceName: String(j.service_name || "Residential Home Cleaning"),
        serviceCategory: getServiceCategory(j.service_name, suppliesIsFixed),
        propertyBedrooms: Math.max(1, Number(j.property_bedrooms || 1)),
        billing: String(j.billing || "monthly"),
        sessionsCount,
        visitsServed,
        visitsTotal: jVisits.length || sessionsCount,
        cleanerNames: assigned.map((c) => c.full_name),
        monthKey,
        dateLabel: j.contract_start || dateSource.slice(0, 10),
        suppliesIsFixed,
        suppliesStatus: margin.suppliesStatus,
        suppliesPerVisitNaira: 0,
        suppliesTotalNaira: 0,
        suppliesActualTotalNaira: suppliesActualTotal,
        suppliesNotes: (j.supplies_notes as string | null) ?? null,
        transportSupportEnabled,
        transportSupportNaira,
        transportSupportNote: (j.transport_support_note as string | null) ?? null,
        clientPaymentStatus: pay.paymentStatus,
        depositPct: pay.depositPct,
        invoiceTotalNaira,
        revenueNaira: margin.revenueNaira,
        balanceDueNaira: margin.balanceDueNaira,
        waivedBalanceNaira: margin.waivedBalanceNaira,
        pricePerCleanNaira: Number(j.price_per_clean_naira || 0),
        cleanerPoolPerCleanNaira: Number(j.cleaner_pool_per_clean_naira || 0),
        cleanerPayoutNaira: margin.cleanerPayoutNaira,
        netProfitNaira: margin.netProfitNaira,
        profitMarginPct: margin.profitMarginPct,
        realizedRevenueNaira: margin.realizedRevenueNaira,
        realizedSuppliesNaira: margin.realizedSuppliesNaira,
        realizedCleanerPayoutNaira: margin.realizedCleanerPayoutNaira,
        realizedProfitNaira: margin.realizedProfitNaira,
        paidEarningsNaira: earn.paid,
        unpaidEarningsNaira: earn.unpaid,
        hasLockedPayoutOverride: margin.hasLockedPayoutOverride,
      } satisfies OrderFinancialRow;
    })
    .filter((row): row is OrderFinancialRow => row !== null)
    .sort((a, b) =>
      (b.invoiceNumber || "").localeCompare(a.invoiceNumber || "", undefined, {
        numeric: true,
        sensitivity: "base",
      })
    );

  const sharedSuppliesAllTime = suppliesLedgerRes.items.reduce(
    (sum, s) => sum + s.amount_naira,
    0
  );
  const sharedSuppliesThisMonth = suppliesLedgerRes.items
    .filter((s) => s.month_key === currentMonthKey)
    .reduce((sum, s) => sum + s.amount_naira, 0);

  const allTimeSummary = summarizeFinancials(orderFinancials, sharedSuppliesAllTime);
  const thisMonthSummary = summarizeFinancials(
    orderFinancials.filter((r) => r.monthKey === currentMonthKey),
    sharedSuppliesThisMonth
  );
  const monthlyAnalytics = buildMonthlyAnalytics({
    currentMonthKey,
    orders: orderFinancials,
    suppliesExpenses: suppliesLedgerRes.items,
    payouts: payoutRows,
    unpaidEarnings: !earningsRes.error && Array.isArray(earningsRes.data) ? (earningsRes.data as Array<any>) : [],
    onboardings:
      !onboardingTimelineRes.error && Array.isArray(onboardingTimelineRes.data)
        ? (onboardingTimelineRes.data as Array<any>)
        : [],
    cleaners:
      !cleanersTimelineRes.error && Array.isArray(cleanersTimelineRes.data)
        ? (cleanersTimelineRes.data as Array<any>)
        : [],
    maxMonths: 12,
  });

  return {
    todayIso,
    currentMonthKey,
    counts: {
      jobsActionNeeded: flaggedJobIds.size,
      onboardingsPending: onboardings.length,
      applicantsNew: applicants.length,
      payoutsDuePros: unpaidByPro.size,
    },
    kpis: {
      todayTotal: todayVisits.length,
      todayServed,
      todayUpcoming,
      activeJobsCount,
      jobsActionNeeded: flaggedJobIds.size,
      activeProsCount: activeProsRes.count ?? 0,
      hiringQueueCount: onboardings.length + applicants.length,
      unpaidPoolNaira,
      unpaidProsCount: unpaidByPro.size,
      currentMonthLabel: paidSummary.current_month_label,
      paidThisMonthNaira: paidSummary.this_month_paid_naira,
      paidThisMonthWorkersCount: paidSummary.this_month_workers_paid_count,
      paidTotalAllTimeNaira: paidSummary.cumulative_paid_naira,
      paidWorkersAllTimeCount: paidSummary.cumulative_workers_paid_count,
    },
    financialSummary: {
      allTime: allTimeSummary,
      thisMonth: thisMonthSummary,
    },
    suppliesLedger: {
      schemaReady: suppliesLedgerRes.schemaReady,
      items: suppliesLedgerRes.items,
      totalAllTimeNaira: sharedSuppliesAllTime,
      totalThisMonthNaira: sharedSuppliesThisMonth,
    },
    monthlyAnalytics,
    orderFinancials,
    attention: attention.slice(0, 12),
    todayVisits,
    recentJobs,
  };
}

