/**
 * InvoiceJobService — automatically creates and synchronizes operational Jobs,
 * cleaner assignments (up to 2 onboarded Cleanse Pros), scheduled visit logs,
 * and subscription lifecycle states (`PENDING | ACTIVE | PAUSED | ENDED | TERMINATED`)
 * from saved invoices.
 */
import "server-only";
import { serviceClient } from "@/db/service-client";
import { cachedAdminRead, invalidateAdminCache } from "@/lib/admin-cache";
import { AppError } from "@/http/errors";
import type { AdminContext } from "@/auth/admin";
import {
  expandInvoiceVisits,
  isValidIsoDate,
  lagosTodayIso,
  normalizeSlot,
  type CanonicalSlot,
} from "@/domain/invoice/schedule";
import {
  CLIENT_PAYMENT_STATUSES,
  computeClientPaymentBreakdown,
  computeInvoiceJobEconomics,
  computeOrderMargin,
  extractStoredPaymentStatus,
  isAddressUnlockedForSlot,
  isExternalCleanerRecord,
  isRegularCleaningService,
  JOB_STATUSES,
  planSyncedVisits,
  splitCleanerPool,
  targetStatusForUnservedVisit,
  type ClientPaymentBreakdown,
  type ClientPaymentStatus,
  type JobStatus,
  type OrderMarginBreakdown,
  type VisitStatus,
} from "./pricing";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isMissingJobSchemaError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  return (
    err.code === "42P01" ||
    err.code === "PGRST205" ||
    /invoice_jobs|invoice_job_visits|invoice_job_cleaners|cleaner_bank_accounts|cleaner_payouts|cleaner_visit_earnings|does not exist|schema cache/i.test(
      err.message ?? ""
    )
  );
}

function uniqueCleanUuids(raw: unknown, maxCount = 20): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const s = String(item ?? "").trim();
    if (!UUID.test(s) || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
    if (out.length >= maxCount) break;
  }
  return out;
}

interface TeamMemberAssignment {
  cleaner_id: string;
  custom_pay_naira: number | null;
}

/**
 * Finds an existing outside/external cleaner (`EXT-XXX`) by case-insensitive name
 * or creates a new external worker record so they can be assigned to non-routine
 * cleans and settled in `/admin/payouts` without needing a `/pro` login or phone number.
 */
export async function findOrCreateExternalCleaner(rawName: string): Promise<string> {
  const fullName = String(rawName ?? "").trim().replace(/\s+/g, " ");
  if (fullName.length < 2 || fullName.length > 120) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Outside cleaner name must be between 2 and 120 characters.",
      400
    );
  }

  const db = serviceClient();
  const { data: existingRows, error: listErr } = await db
    .from("cleaners")
    .select("id, cleaner_code, full_name")
    .ilike("cleaner_code", "EXT-%")
    .limit(500);

  if (listErr) {
    throw new AppError("INTERNAL_ERROR", "Could not look up outside cleaners.");
  }

  const targetLower = fullName.toLowerCase();
  let maxNum = 0;
  for (const r of (existingRows ?? []) as Array<{ id: string; cleaner_code: string; full_name: string }>) {
    if (String(r.full_name ?? "").trim().replace(/\s+/g, " ").toLowerCase() === targetLower) {
      return r.id;
    }
    const m = /^EXT-(\d+)$/i.exec(String(r.cleaner_code ?? "").trim());
    if (m && m[1]) {
      const n = parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    const nextNum = maxNum + 1 + attempt;
    const code = `EXT-${String(nextNum).padStart(3, "0")}`;

    let insRes = await db
      .from("cleaners")
      .insert({
        cleaner_code: code,
        full_name: fullName,
        is_external: true,
        phone_e164: null,
        account_status: "ACTIVE",
        availability: "UNAVAILABLE",
        verified: false,
        deployment_ready: false,
      })
      .select("id")
      .single();

    if (
      insRes.error &&
      (insRes.error.code === "42703" ||
        insRes.error.code === "23502" ||
        /is_external|phone_e164/i.test(insRes.error.message ?? ""))
    ) {
      // Pre-0025 fallback when `is_external` does not exist yet or `phone_e164` is still NOT NULL.
      insRes = await db
        .from("cleaners")
        .insert({
          cleaner_code: code,
          full_name: fullName,
          phone_e164: `ext:${code.toLowerCase()}:${Date.now().toString(36)}`,
          account_status: "ACTIVE",
          availability: "UNAVAILABLE",
          verified: false,
          deployment_ready: false,
        })
        .select("id")
        .single();
    }

    if (!insRes.error && insRes.data?.id) {
      invalidateAdminCache();
      return insRes.data.id as string;
    }
    if (insRes.error?.code === "23505") continue;
    throw new AppError("INTERNAL_ERROR", "Could not register outside cleaner.");
  }

  throw new AppError("INTERNAL_ERROR", "Could not register outside cleaner.");
}

async function resolveTeamFromInvoiceData(
  data: Record<string, unknown>,
  isRegular: boolean
): Promise<{ team: TeamMemberAssignment[]; resolvedOutside: boolean }> {
  const maxCount = isRegular ? 2 : 20;
  const out: TeamMemberAssignment[] = [];
  const seen = new Set<string>();
  let resolvedOutside = false;

  if (Array.isArray(data.cleanerTeam) && data.cleanerTeam.length > 0) {
    for (const raw of data.cleanerTeam) {
      if (!raw || typeof raw !== "object") continue;
      const entry = raw as Record<string, unknown>;
      let cid = String(entry.cleaner_id ?? "").trim();
      const outsideName = String(entry.outside_name ?? "").trim();

      if ((!UUID.test(cid) || cid === "__outside_new__") && outsideName.length > 0) {
        cid = await findOrCreateExternalCleaner(outsideName);
        resolvedOutside = true;
      }

      if (!UUID.test(cid) || seen.has(cid)) continue;
      seen.add(cid);
      const rawPay = entry.pay_naira;
      const parsedPay =
        !isRegular &&
        rawPay !== null &&
        rawPay !== undefined &&
        rawPay !== "" &&
        Number.isFinite(Number(rawPay))
          ? Math.max(0, Math.round(Number(rawPay)))
          : null;
      out.push({ cleaner_id: cid, custom_pay_naira: parsedPay });
      if (out.length >= maxCount) break;
    }
    if (out.length > 0) return { team: out, resolvedOutside };
  }

  for (const cid of uniqueCleanUuids(data.cleanerIds, maxCount)) {
    out.push({ cleaner_id: cid, custom_pay_naira: null });
  }
  return { team: out, resolvedOutside };
}

function parseStatus(raw: unknown, fallback: JobStatus = "ACTIVE"): JobStatus {
  const up = String(raw ?? "").trim().toUpperCase();
  return (JOB_STATUSES as readonly string[]).includes(up) ? (up as JobStatus) : fallback;
}

function parsePositiveInt(raw: unknown, fallback: number): number {
  const n = parseInt(String(raw ?? ""), 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function resolveServiceName(data: Record<string, unknown>): string {
  if (data.svc === "__custom") {
    const custom = String(data.svcCustom ?? "").trim();
    return custom || "Custom Cleaning Service";
  }
  const s = String(data.svc ?? "").trim();
  return s || "Residential Home Cleaning";
}

export interface SelectableCleaner {
  id: string;
  cleaner_code: string;
  full_name: string;
  account_status: string;
  verified: boolean;
  is_external: boolean;
}

/**
 * Lists onboarded Cleanse Pros (and previously used Outside Cleaners marked `is_external: true`)
 * eligible for assignment in the Invoice Maker and Jobs panel (excludes SUSPENDED / FIRED).
 */
export async function listSelectableCleaners(): Promise<SelectableCleaner[]> {
  return cachedAdminRead("admin:selectable-cleaners", async () => {
    const { data, error } = await serviceClient()
      .from("cleaners")
      .select("id, cleaner_code, full_name, account_status, verified")
      .in("account_status", ["ACTIVE", "ONBOARDING", "INACTIVE"])
      .order("full_name", { ascending: true });

    if (error) {
      console.error("listSelectableCleaners.error", error.message);
      return [];
    }
    const orderWeight: Record<string, number> = { ACTIVE: 0, ONBOARDING: 1, INACTIVE: 2 };
    return ((data ?? []) as Array<Omit<SelectableCleaner, "is_external">>)
      .map((c) => ({
        ...c,
        is_external: isExternalCleanerRecord(c),
      }))
      .sort(
        (a, b) =>
          Number(a.is_external) - Number(b.is_external) ||
          (orderWeight[a.account_status] ?? 9) - (orderWeight[b.account_status] ?? 9) ||
          a.full_name.localeCompare(b.full_name)
      );
  });
}

async function validateCleanerIds(
  ids: string[],
  options?: { allowExternal?: boolean }
): Promise<void> {
  if (ids.length === 0) return;
  const allowExternal = options?.allowExternal ?? true;
  const { data, error } = await serviceClient()
    .from("cleaners")
    .select("id, cleaner_code")
    .in("id", ids);
  if (error) throw new AppError("INTERNAL_ERROR", "Could not verify assigned workers.");
  const byId = new Map(
    ((data ?? []) as Array<{ id: string; cleaner_code: string }>).map((r) => [r.id, r])
  );
  for (const id of ids) {
    const row = byId.get(id);
    if (!row) {
      throw new AppError("VALIDATION_ERROR", "One of the selected workers was not found.");
    }
    if (!allowExternal && isExternalCleanerRecord(row)) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Outside cleaners can only be assigned to Deep Cleaning and non-routine services.",
        400
      );
    }
  }
}

export function isMissingVariableSuppliesColumnError(
  err: { code?: string; message?: string } | null | undefined
): boolean {
  if (!err) return false;
  return (
    err.code === "42703" ||
    /supplies_is_fixed|supplies_actual_total_naira|supplies_finalized_at|supplies_notes|uses_custom_pay|custom_pay_naira|client_payment_status|deposit_pct|amount_paid_naira|balance_due_naira|deposit_paid_at|fully_paid_at|is_external|transport_support_enabled|transport_support_naira|transport_support_note/i.test(
      err.message ?? ""
    )
  );
}

export function isMissingPaymentColumnError(
  err: { code?: string; message?: string } | null | undefined
): boolean {
  if (!err) return false;
  return (
    err.code === "42703" ||
    /client_payment_status|deposit_pct|amount_paid_naira|balance_due_naira|deposit_paid_at|fully_paid_at/i.test(
      err.message ?? ""
    )
  );
}

/**
 * Computes and writes unpaid `cleaner_visit_earnings` rows for a SERVED visit,
 * replacing any previously accrued unpaid rows for that visit. Returns the
 * inserted rows (or [] if no attending cleaners were provided).
 */
async function creditServedVisitEarnings(
  db: ReturnType<typeof serviceClient>,
  job: {
    invoice_number: string;
    service_name: string;
    property_bedrooms: number;
    invoice_total_naira: number;
    sessions_count: number;
    materials_by: string;
    supplies_per_visit_naira?: number | null;
    uses_custom_pay?: boolean | null;
  },
  visitId: string,
  visitDate: string,
  attendingCleanerIds: string[],
  customPaysByCleaner?: Map<string, number> | null
) {
  if (attendingCleanerIds.length === 0) return [];

  const isRegular = isRegularCleaningService(job.service_name);
  const useCustom =
    !isRegular &&
    Boolean(customPaysByCleaner && attendingCleanerIds.some((cid) => customPaysByCleaner.has(cid)));

  const customAmounts = useCustom
    ? attendingCleanerIds.map((cid) => Math.max(0, Math.round(customPaysByCleaner?.get(cid) ?? 0)))
    : null;
  const customPoolTotal = customAmounts ? customAmounts.reduce((s, a) => s + a, 0) : null;

  const econ = computeInvoiceJobEconomics({
    totalNaira: Number(job.invoice_total_naira || 0),
    sessionsCount: Number(job.sessions_count || 1),
    bedrooms: Number(job.property_bedrooms || 1),
    materialsBy: job.materials_by,
    cleanerCount: attendingCleanerIds.length,
    serviceName: job.service_name,
    suppliesOverridePerVisitNaira:
      !isRegular && job.supplies_per_visit_naira != null
        ? Number(job.supplies_per_visit_naira)
        : undefined,
    customCleanerPoolPerCleanNaira: customPoolTotal,
  });

  await db
    .from("cleaner_visit_earnings")
    .delete()
    .eq("invoice_visit_id", visitId)
    .is("payout_id", null);

  const jobLabel = `${job.invoice_number} · ${job.service_name} (${job.property_bedrooms}BR)`;
  const rowsToInsert = attendingCleanerIds.map((cid, idx) => {
    if (customAmounts) {
      const amt = customAmounts[idx] ?? 0;
      const pool = econ.cleanerPoolPerCleanNaira;
      const bps =
        pool > 0
          ? Math.max(1, Math.min(10000, Math.round((amt / pool) * 10000)))
          : Math.max(1, Math.round(10000 / attendingCleanerIds.length));
      return {
        source_type: "INVOICE_VISIT",
        invoice_visit_id: visitId,
        booking_id: null,
        cleaner_id: cid,
        job_label: jobLabel,
        earned_on: visitDate,
        gross_clean_naira: econ.pricePerCleanNaira,
        supplies_deducted_naira: econ.suppliesPerVisitNaira,
        net_pool_naira: pool,
        share_bps: bps,
        amount_naira: amt,
        payout_id: null,
      };
    }

    return {
      source_type: "INVOICE_VISIT",
      invoice_visit_id: visitId,
      booking_id: null,
      cleaner_id: cid,
      job_label: jobLabel,
      earned_on: visitDate,
      gross_clean_naira: econ.pricePerCleanNaira,
      supplies_deducted_naira: econ.suppliesPerVisitNaira,
      net_pool_naira: econ.cleanerPoolPerCleanNaira,
      share_bps: econ.cleanerSplits[idx]?.shareBps ?? 10000,
      amount_naira: econ.cleanerSplits[idx]?.amountNaira ?? econ.cleanerPoolPerCleanNaira,
      payout_id: null,
    };
  });

  const { error: earnErr } = await db.from("cleaner_visit_earnings").insert(rowsToInsert);
  if (earnErr) throw new AppError("INTERNAL_ERROR", "Could not record cleaner earnings.");
  return rowsToInsert;
}

/**
 * Creates or updates the operational job, assigned cleaners (max 2), and
 * scheduled visit log whenever an invoice is saved or updated.
 */
export async function syncJobFromInvoice(
  invoice: { id: string; invoice_number: string; total_naira: number },
  data: Record<string, unknown>,
  admin: AdminContext
): Promise<{ synced: boolean; schemaReady: boolean; jobId?: string }> {
  const db = serviceClient();
  const todayIso = lagosTodayIso();

  let hasSuppliesCols = true;
  let existingRes = await db
    .from("invoice_jobs")
    .select("*")
    .eq("invoice_id", invoice.id)
    .maybeSingle();

  if (existingRes.error && isMissingVariableSuppliesColumnError(existingRes.error)) {
    hasSuppliesCols = false;
    existingRes = (await db
      .from("invoice_jobs")
      .select("id, status, paused_at, ended_at, terminated_at, status_reason")
      .eq("invoice_id", invoice.id)
      .maybeSingle()) as typeof existingRes;
  }

  if (existingRes.error) {
    if (isMissingJobSchemaError(existingRes.error)) {
      return { synced: false, schemaReady: false };
    }
    throw new AppError("INTERNAL_ERROR", "Could not sync job for this invoice.");
  }

  const existingJob = existingRes.data as {
    id: string;
    status: JobStatus;
    paused_at: string | null;
    ended_at: string | null;
    terminated_at: string | null;
    status_reason: string | null;
    supplies_is_fixed?: boolean | null;
    supplies_actual_total_naira?: number | null;
    supplies_finalized_at?: string | null;
    supplies_notes?: string | null;
    client_payment_status?: string | null;
    deposit_pct?: number | null;
    deposit_paid_at?: string | null;
    fully_paid_at?: string | null;
  } | null;

  const serviceName = resolveServiceName(data);
  const suppliesIsFixed = isRegularCleaningService(serviceName);
  const { team: teamAssignments, resolvedOutside } = await resolveTeamFromInvoiceData(
    data,
    suppliesIsFixed
  );
  const cleanerIds = teamAssignments.map((t) => t.cleaner_id);
  await validateCleanerIds(cleanerIds, { allowExternal: true });

  const hasCustomPay =
    !suppliesIsFixed && teamAssignments.some((t) => t.custom_pay_naira != null);
  const customPayMap = new Map<string, number>();
  if (hasCustomPay) {
    for (const t of teamAssignments) {
      customPayMap.set(t.cleaner_id, t.custom_pay_naira ?? 0);
    }
  }
  const customCleanerPoolPerCleanNaira = hasCustomPay
    ? teamAssignments.reduce((s, t) => s + (t.custom_pay_naira ?? 0), 0)
    : null;

  const nextStatus = parseStatus(data.jobStatus, existingJob?.status ?? "ACTIVE");
  const bedrooms = parsePositiveInt(data.beds, 3);
  const billing = data.billing === "oneoff" ? "oneoff" : "monthly";
  const sessionsCount = billing === "oneoff" ? 1 : parsePositiveInt(data.sessions, 4);
  const materialsBy = data.mat === "client" ? "client" : "cleanse";
  const equipmentBy = data.equip === "cleanse" ? "cleanse" : "client";

  const preservedActualTotal =
    !suppliesIsFixed && existingJob?.supplies_actual_total_naira != null
      ? Number(existingJob.supplies_actual_total_naira)
      : null;

  const econ = computeInvoiceJobEconomics({
    totalNaira: Number(invoice.total_naira || 0),
    sessionsCount,
    bedrooms,
    materialsBy,
    cleanerCount: cleanerIds.length || 1,
    serviceName,
    suppliesOverridePerVisitNaira:
      preservedActualTotal != null ? Math.round(preservedActualTotal / sessionsCount) : undefined,
    customCleanerPoolPerCleanNaira,
  });

  const nowIso = new Date().toISOString();
  const statusChanged = existingJob ? existingJob.status !== nextStatus : true;
  const pausedAt =
    nextStatus === "PAUSED" ? (statusChanged ? nowIso : existingJob?.paused_at ?? nowIso) : existingJob?.paused_at ?? null;
  const endedAt =
    nextStatus === "ENDED" ? (statusChanged ? nowIso : existingJob?.ended_at ?? nowIso) : null;
  const terminatedAt =
    nextStatus === "TERMINATED"
      ? statusChanged
        ? nowIso
        : existingJob?.terminated_at ?? nowIso
      : null;

  const payBreakdown = computeClientPaymentBreakdown({
    totalNaira: econ.invoiceTotalNaira,
    rawDepositPct: data.dep ?? existingJob?.deposit_pct,
    paymentStatus: data.clientPaymentStatus ?? extractStoredPaymentStatus(existingJob, data),
    jobStatus: nextStatus,
  });
  const depositPaidAt =
    payBreakdown.paymentStatus === "DEPOSIT_PAID" || payBreakdown.paymentStatus === "FULLY_PAID"
      ? existingJob?.deposit_paid_at ?? nowIso
      : null;
  const fullyPaidAt =
    payBreakdown.paymentStatus === "FULLY_PAID"
      ? existingJob?.fully_paid_at ?? nowIso
      : null;

  const jobPayload: Record<string, unknown> = {
    invoice_id: invoice.id,
    invoice_number: invoice.invoice_number,
    status: nextStatus,
    client_name: String(data.client ?? "").trim() || null,
    client_phone: String(data.phone ?? "").trim() || null,
    client_address: String(data.addr ?? "").trim() || null,
    client_area: String(data.area ?? "").trim() || null,
    service_name: serviceName,
    property_bedrooms: bedrooms,
    billing,
    frequency: billing === "monthly" ? String(data.freq ?? "").trim() || null : "One-off",
    sessions_count: econ.sessionsCount,
    materials_by: materialsBy,
    equipment_by: equipmentBy,
    contract_start: isValidIsoDate(data.startDate) ? data.startDate.trim() : null,
    contract_end: isValidIsoDate(data.endDate) ? data.endDate.trim() : null,
    serving_slot: String(data.visitSlot ?? "").trim() || null,
    serving_days: Array.isArray(data.visitDays) ? data.visitDays : [],
    invoice_total_naira: econ.invoiceTotalNaira,
    price_per_clean_naira: econ.pricePerCleanNaira,
    supplies_per_visit_naira: econ.suppliesPerVisitNaira,
    cleaner_pool_per_clean_naira: econ.cleanerPoolPerCleanNaira,
    client_payment_status: payBreakdown.paymentStatus,
    deposit_pct: payBreakdown.depositPct,
    amount_paid_naira: payBreakdown.amountPaidNaira,
    balance_due_naira: payBreakdown.balanceDueNaira,
    deposit_paid_at: depositPaidAt,
    fully_paid_at: fullyPaidAt,
    ...(hasSuppliesCols
      ? {
          supplies_is_fixed: suppliesIsFixed,
          uses_custom_pay: hasCustomPay,
          ...(suppliesIsFixed
            ? {
                supplies_actual_total_naira: null,
                supplies_finalized_at: null,
                supplies_notes: null,
              }
            : {}),
        }
      : {}),
    reserve_calendar: data.reserveCalendar !== false,
    paused_at: pausedAt,
    ended_at: endedAt,
    terminated_at: terminatedAt,
    created_by: existingJob ? undefined : admin.adminId,
    updated_by: admin.adminId,
    updated_at: nowIso,
  };

  let upsertRes = await db
    .from("invoice_jobs")
    .upsert(jobPayload, { onConflict: "invoice_id" })
    .select("id")
    .single();

  if (upsertRes.error && isMissingPaymentColumnError(upsertRes.error)) {
    delete jobPayload.client_payment_status;
    delete jobPayload.deposit_pct;
    delete jobPayload.amount_paid_naira;
    delete jobPayload.balance_due_naira;
    delete jobPayload.deposit_paid_at;
    delete jobPayload.fully_paid_at;
    upsertRes = await db
      .from("invoice_jobs")
      .upsert(jobPayload, { onConflict: "invoice_id" })
      .select("id")
      .single();
  }

  if (upsertRes.error && isMissingVariableSuppliesColumnError(upsertRes.error)) {
    delete jobPayload.uses_custom_pay;
    delete jobPayload.supplies_is_fixed;
    delete jobPayload.supplies_actual_total_naira;
    delete jobPayload.supplies_finalized_at;
    delete jobPayload.supplies_notes;
    upsertRes = await db
      .from("invoice_jobs")
      .upsert(jobPayload, { onConflict: "invoice_id" })
      .select("id")
      .single();
  }

  const { data: upserted, error: upsertErr } = upsertRes;
  if (upsertErr || !upserted) {
    throw new AppError("INTERNAL_ERROR", "Could not save operational job record.");
  }
  const jobId = upserted.id as string;

  // Keep invoices.data synchronized with canonical resolved worker UUIDs & clientPaymentStatus.
  if (resolvedOutside || data.clientPaymentStatus !== payBreakdown.paymentStatus) {
    await patchInvoiceJsonData(
      invoice.id,
      {
        cleanerIds,
        clientPaymentStatus: payBreakdown.paymentStatus,
        ...(suppliesIsFixed
          ? {}
          : {
              cleanerTeam: teamAssignments.map((t) => ({
                cleaner_id: t.cleaner_id,
                pay_naira: t.custom_pay_naira,
              })),
            }),
      },
      admin
    );
  }

  // Replace cleaner assignments (up to 2 for regular, up to 20 for non-regular).
  await db.from("invoice_job_cleaners").delete().eq("job_id", jobId);
  if (teamAssignments.length > 0) {
    let { error: jcErr } = await db.from("invoice_job_cleaners").insert(
      teamAssignments.map((t, idx) => ({
        job_id: jobId,
        cleaner_id: t.cleaner_id,
        slot_order: idx + 1,
        ...(hasCustomPay ? { custom_pay_naira: t.custom_pay_naira } : {}),
      }))
    );
    if (jcErr && isMissingVariableSuppliesColumnError(jcErr)) {
      const retry = await db.from("invoice_job_cleaners").insert(
        teamAssignments.map((t, idx) => ({
          job_id: jobId,
          cleaner_id: t.cleaner_id,
          slot_order: idx + 1,
        }))
      );
      jcErr = retry.error;
    }
    if (jcErr) throw new AppError("INTERNAL_ERROR", "Could not assign workers to job.");
  }

  // Sync visits while preserving any SERVED history cleanly and capping total visits at sessionsCount.
  const desiredVisits = expandInvoiceVisits(data, { includeUnreserved: true });
  const { data: currentVisitsRaw } = await db
    .from("invoice_job_visits")
    .select("id, visit_date, slot, status")
    .eq("job_id", jobId);

  const currentVisits = (currentVisitsRaw ?? []) as Array<{
    id: string;
    visit_date: string;
    slot: CanonicalSlot;
    status: VisitStatus;
  }>;

  const { removeIds, toInsert: plannedInsert, keptUnserved } = planSyncedVisits({
    currentVisits,
    desiredVisits,
    sessionsCount: econ.sessionsCount,
  });

  if (removeIds.length > 0) {
    await db.from("invoice_job_visits").delete().in("id", removeIds);
  }

  // When editing an already-ACTIVE job's schedule (e.g. changing weekday mid-month),
  // newly inserted dates must start as SCHEDULED rather than auto-serving past dates
  // and silently crediting cleaner payouts without explicit admin confirmation.
  const isEditingAlreadyActiveJob = Boolean(existingJob && existingJob.status === "ACTIVE");
  const toInsert = plannedInsert.map((dv) => {
    const vStatus = isEditingAlreadyActiveJob
      ? "SCHEDULED"
      : targetStatusForUnservedVisit(nextStatus, "SCHEDULED", dv.date, todayIso);
    return {
      job_id: jobId,
      visit_date: dv.date,
      slot: dv.slot,
      status: vStatus,
      ...(vStatus === "SERVED" ? { served_at: nowIso, served_by_admin_id: admin.adminId } : {}),
    };
  });

  if (toInsert.length > 0) {
    const { data: insertedVisits, error: insErr } = await db
      .from("invoice_job_visits")
      .insert(toInsert)
      .select("id, visit_date, status");
    if (insErr) throw new AppError("INTERNAL_ERROR", "Could not generate scheduled job visits.");
    if (cleanerIds.length > 0) {
      for (const iv of insertedVisits ?? []) {
        if (iv.status === "SERVED") {
          await creditServedVisitEarnings(
            db,
            {
              invoice_number: invoice.invoice_number,
              service_name: String(jobPayload.service_name),
              property_bedrooms: bedrooms,
              invoice_total_naira: econ.invoiceTotalNaira,
              sessions_count: econ.sessionsCount,
              materials_by: materialsBy,
              supplies_per_visit_naira: econ.suppliesPerVisitNaira,
              uses_custom_pay: hasCustomPay,
            },
            iv.id as string,
            iv.visit_date as string,
            cleanerIds,
            hasCustomPay ? customPayMap : null
          );
        }
      }
    }
  }

  // If subscription status changed via Invoice Maker, transition kept unserved visits.
  for (const cv of keptUnserved) {
    const nextVStatus = targetStatusForUnservedVisit(nextStatus, cv.status, cv.visit_date, todayIso);
    if (nextVStatus !== cv.status) {
      await db
        .from("invoice_job_visits")
        .update({
          status: nextVStatus,
          ...(nextVStatus === "SERVED"
            ? { served_at: nowIso, served_by_admin_id: admin.adminId }
            : {}),
          updated_at: nowIso,
        })
        .eq("id", cv.id);
      if (nextVStatus === "SERVED" && cleanerIds.length > 0) {
        const { data: paidExisting } = await db
          .from("cleaner_visit_earnings")
          .select("id")
          .eq("invoice_visit_id", cv.id)
          .limit(1);
        if (!paidExisting || paidExisting.length === 0) {
          await creditServedVisitEarnings(
            db,
            {
              invoice_number: invoice.invoice_number,
              service_name: String(jobPayload.service_name),
              property_bedrooms: bedrooms,
              invoice_total_naira: econ.invoiceTotalNaira,
              sessions_count: econ.sessionsCount,
              materials_by: materialsBy,
              supplies_per_visit_naira: econ.suppliesPerVisitNaira,
              uses_custom_pay: hasCustomPay,
            },
            cv.id,
            cv.visit_date,
            cleanerIds,
            hasCustomPay ? customPayMap : null
          );
        }
      }
    }
  }

  invalidateAdminCache();
  return { synced: true, schemaReady: true, jobId };
}

export interface AdminJobListItem {
  id: string;
  invoice_id: string;
  invoice_number: string;
  status: JobStatus;
  client_name: string | null;
  client_phone: string | null;
  client_address: string | null;
  client_area: string | null;
  service_name: string;
  property_bedrooms: number;
  billing: string;
  frequency: string | null;
  sessions_count: number;
  materials_by: string;
  contract_start: string | null;
  contract_end: string | null;
  invoice_total_naira: number;
  price_per_clean_naira: number;
  supplies_per_visit_naira: number;
  cleaner_pool_per_clean_naira: number;
  plan_cleaner_cut_naira: number;
  client_payment_status: ClientPaymentStatus;
  deposit_pct: number;
  amount_paid_naira: number;
  balance_due_naira: number;
  waived_balance_naira: number;
  cleaners: Array<{
    cleaner_id: string;
    cleaner_code: string;
    full_name: string;
    is_external: boolean;
    slot_order: number;
    per_clean_share_naira: number;
  }>;
  visits_total: number;
  visits_served: number;
  visits_scheduled: number;
  next_visit: { visit_date: string; slot: string } | null;
  earned_so_far_naira: number;
  unpaid_earned_naira: number;
  suggested_end: boolean;
  updated_at: string;
}

export async function listInvoiceJobs(filters?: {
  status?: string;
  search?: string;
}): Promise<{ schemaReady: boolean; jobs: AdminJobListItem[] }> {
  const cacheKey = `admin:jobs:${filters?.status || "ALL"}:${(filters?.search || "").trim().toLowerCase()}`;
  return cachedAdminRead(cacheKey, () => loadInvoiceJobs(filters));
}

async function loadInvoiceJobs(filters?: {
  status?: string;
  search?: string;
}): Promise<{ schemaReady: boolean; jobs: AdminJobListItem[] }> {
  const db = serviceClient();
  const todayIso = lagosTodayIso();

  let query = db
    .from("invoice_jobs")
    .select(
      "*, invoice:invoices(data), invoice_job_cleaners(cleaner_id, slot_order, custom_pay_naira, cleaner:cleaners(cleaner_code, full_name)), invoice_job_visits(id, visit_date, slot, status, cleaner_visit_earnings(amount_naira, payout_id))"
    )
    .order("invoice_number", { ascending: false })
    .order("updated_at", { ascending: false })
    .limit(300);

  if (filters?.status && (JOB_STATUSES as readonly string[]).includes(filters.status)) {
    query = query.eq("status", filters.status);
  }
  if (filters?.search && filters.search.trim()) {
    const term = filters.search.trim().replace(/[,()%*]/g, " ");
    query = query.or(
      `invoice_number.ilike.%${term}%,client_name.ilike.%${term}%,client_address.ilike.%${term}%,client_phone.ilike.%${term}%`
    );
  }

  const { data: jobsRaw, error } = await query;
  if (error) {
    if (isMissingJobSchemaError(error)) return { schemaReady: false, jobs: [] };
    throw new AppError("INTERNAL_ERROR", "Could not load jobs.");
  }

  const jobs = (jobsRaw ?? []) as Array<Record<string, any>>;
  if (jobs.length === 0) return { schemaReady: true, jobs: [] };

  const cleanersByJob = new Map<string, Array<Record<string, any>>>();
  const visitsByJob = new Map<
    string,
    Array<{ id: string; job_id: string; visit_date: string; slot: string; status: VisitStatus }>
  >();
  const earnedByJob = new Map<string, { total: number; unpaid: number }>();

  for (const j of jobs) {
    const rawCleaners = (Array.isArray(j.invoice_job_cleaners) ? j.invoice_job_cleaners : [])
      .slice()
      .sort((a: any, b: any) => Number(a.slot_order ?? 9) - Number(b.slot_order ?? 9));
    cleanersByJob.set(j.id, rawCleaners);

    const rawVisits = (Array.isArray(j.invoice_job_visits) ? j.invoice_job_visits : [])
      .slice()
      .sort((a: any, b: any) => String(a.visit_date || "").localeCompare(String(b.visit_date || "")));

    const vList: Array<{ id: string; job_id: string; visit_date: string; slot: string; status: VisitStatus }> = [];
    let total = 0;
    let unpaid = 0;

    for (const v of rawVisits) {
      vList.push({
        id: v.id,
        job_id: j.id,
        visit_date: v.visit_date,
        slot: v.slot,
        status: v.status as VisitStatus,
      });
      const rawEarns = Array.isArray(v.cleaner_visit_earnings) ? v.cleaner_visit_earnings : [];
      for (const e of rawEarns) {
        const amt = Number(e.amount_naira || 0);
        total += amt;
        if (!e.payout_id) unpaid += amt;
      }
    }

    visitsByJob.set(j.id, vList);
    earnedByJob.set(j.id, { total, unpaid });
  }

  const out: AdminJobListItem[] = jobs.map((j) => {
    const assigned = cleanersByJob.get(j.id) ?? [];
    const pool = Number(j.cleaner_pool_per_clean_naira || 0);
    const splits = splitCleanerPool(pool, assigned.length);
    const jVisits = visitsByJob.get(j.id) ?? [];
    const visitsServed = jVisits.filter((v) => v.status === "SERVED").length;
    const scheduledFuture = jVisits.filter((v) => v.status === "SCHEDULED" && v.visit_date >= todayIso);
    const earned = earnedByJob.get(j.id) ?? { total: 0, unpaid: 0 };
    const sessions = Math.max(1, Number(j.sessions_count || 1));
    const invData = ((j.invoice?.data ?? {}) as Record<string, unknown>) || {};
    const pay = computeClientPaymentBreakdown({
      totalNaira: Number(j.invoice_total_naira || 0),
      rawDepositPct: invData.dep ?? j.deposit_pct,
      paymentStatus: extractStoredPaymentStatus(j, invData),
      jobStatus: j.status,
      servedVisitsCount: visitsServed,
    });

    return {
      id: j.id,
      invoice_id: j.invoice_id,
      invoice_number: j.invoice_number,
      status: j.status as JobStatus,
      client_name: j.client_name ?? null,
      client_phone: j.client_phone ?? null,
      client_address: j.client_address ?? null,
      client_area: j.client_area ?? null,
      service_name: j.service_name,
      property_bedrooms: Number(j.property_bedrooms || 1),
      billing: j.billing,
      frequency: j.frequency ?? null,
      sessions_count: sessions,
      materials_by: j.materials_by,
      contract_start: j.contract_start ?? null,
      contract_end: j.contract_end ?? null,
      invoice_total_naira: Number(j.invoice_total_naira || 0),
      price_per_clean_naira: Number(j.price_per_clean_naira || 0),
      supplies_per_visit_naira: Number(j.supplies_per_visit_naira || 0),
      cleaner_pool_per_clean_naira: pool,
      plan_cleaner_cut_naira: pool * sessions,
      client_payment_status: pay.paymentStatus,
      deposit_pct: pay.depositPct,
      amount_paid_naira: pay.amountPaidNaira,
      balance_due_naira: pay.balanceDueNaira,
      waived_balance_naira: pay.waivedBalanceNaira,
      cleaners: assigned.map((c, idx) => ({
        cleaner_id: c.cleaner_id,
        cleaner_code: c.cleaner?.cleaner_code ?? "",
        full_name: c.cleaner?.full_name ?? "Cleanse Pro",
        is_external: isExternalCleanerRecord(c.cleaner),
        slot_order: c.slot_order,
        per_clean_share_naira:
          c.custom_pay_naira != null
            ? Number(c.custom_pay_naira)
            : splits[idx]?.amountNaira ?? 0,
      })),
      visits_total: jVisits.length,
      visits_served: visitsServed,
      visits_scheduled: jVisits.filter((v) => v.status === "SCHEDULED").length,
      next_visit: scheduledFuture[0]
        ? { visit_date: scheduledFuture[0].visit_date, slot: scheduledFuture[0].slot }
        : null,
      earned_so_far_naira: earned.total,
      unpaid_earned_naira: earned.unpaid,
      suggested_end: Boolean(
        j.status === "ACTIVE" &&
          j.contract_end &&
          String(j.contract_end) < todayIso &&
          scheduledFuture.length === 0
      ),
      updated_at: j.updated_at,
    };
  });

  out.sort((a, b) =>
    (b.invoice_number || "").localeCompare(a.invoice_number || "", undefined, {
      numeric: true,
      sensitivity: "base",
    })
  );

  return { schemaReady: true, jobs: out };
}

export async function getInvoiceJob(jobId: string) {
  if (!UUID.test(jobId)) throw new AppError("NOT_FOUND", "Job not found.");
  const db = serviceClient();

  const [jobRes, selectable] = await Promise.all([
    db
      .from("invoice_jobs")
      .select(
        "*, invoice:invoices(data), invoice_job_cleaners(cleaner_id, slot_order, custom_pay_naira, cleaner:cleaners(id, cleaner_code, full_name, phone_e164, account_status)), invoice_job_visits(*, cleaner_visit_earnings(id, invoice_visit_id, cleaner_id, amount_naira, share_bps, payout_id, cleaner:cleaners(full_name, cleaner_code)))"
      )
      .eq("id", jobId)
      .maybeSingle(),
    listSelectableCleaners(),
  ]);

  const { data: job, error } = jobRes;
  if (error) {
    if (isMissingJobSchemaError(error)) {
      throw new AppError("INTERNAL_ERROR", "Run migration 0015_jobs_and_payouts.sql first.");
    }
    throw new AppError("INTERNAL_ERROR", "Could not load job.");
  }
  if (!job) throw new AppError("NOT_FOUND", "Job not found.");

  const assigned = ((Array.isArray(job.invoice_job_cleaners) ? job.invoice_job_cleaners : []) as Array<
    Record<string, any>
  >)
    .slice()
    .sort((a, b) => Number(a.slot_order ?? 9) - Number(b.slot_order ?? 9));

  const visits = ((Array.isArray(job.invoice_job_visits) ? job.invoice_job_visits : []) as Array<
    Record<string, any>
  >)
    .slice()
    .sort(
      (a, b) =>
        String(a.visit_date || "").localeCompare(String(b.visit_date || "")) ||
        String(a.slot || "").localeCompare(String(b.slot || ""))
    );

  const earningsRows: Array<Record<string, any>> = [];
  const earningsByVisit = new Map<string, Array<Record<string, any>>>();
  for (const v of visits) {
    const rawEarns = (Array.isArray(v.cleaner_visit_earnings) ? v.cleaner_visit_earnings : []) as Array<
      Record<string, any>
    >;
    earningsByVisit.set(v.id, rawEarns);
    for (const e of rawEarns) earningsRows.push(e);
  }
  const pool = Number(job.cleaner_pool_per_clean_naira || 0);
  const splits = splitCleanerPool(pool, assigned.length);
  const todayIso = lagosTodayIso();

  const suppliesIsFixed =
    typeof job.supplies_is_fixed === "boolean"
      ? job.supplies_is_fixed
      : isRegularCleaningService(job.service_name);
  const suppliesActualTotal =
    job.supplies_actual_total_naira != null ? Number(job.supplies_actual_total_naira) : null;
  const paidEarningsNaira = earningsRows
    .filter((e) => Boolean(e.payout_id))
    .reduce((sum, e) => sum + Number(e.amount_naira || 0), 0);
  const unpaidEarningsNaira = earningsRows
    .filter((e) => !e.payout_id)
    .reduce((sum, e) => sum + Number(e.amount_naira || 0), 0);
  const servedVisitsCount = visits.filter((v) => v.status === "SERVED").length;

  const invData = ((job.invoice?.data ?? {}) as Record<string, unknown>) || {};
  const payment: ClientPaymentBreakdown = computeClientPaymentBreakdown({
    totalNaira: Number(job.invoice_total_naira || 0),
    rawDepositPct: invData.dep ?? job.deposit_pct,
    paymentStatus: extractStoredPaymentStatus(job, invData),
    jobStatus: job.status,
    servedVisitsCount,
  });

  const transportEnabled = Boolean(job.transport_support_enabled);
  const transportNaira = transportEnabled
    ? Math.max(0, Math.round(Number(job.transport_support_naira || 0)))
    : 0;

  const margin: OrderMarginBreakdown = computeOrderMargin({
    invoiceTotalNaira: Number(job.invoice_total_naira || 0),
    pricePerCleanNaira: Number(job.price_per_clean_naira || 0),
    sessionsCount: Math.max(1, Number(job.sessions_count || 1)),
    suppliesIsFixed,
    suppliesPerVisitNaira: 0,
    suppliesActualTotalNaira: null,
    cleanerPoolPerCleanNaira: pool,
    servedVisitsCount,
    paidEarningsNaira,
    unpaidEarningsNaira,
    transportSupportNaira: transportNaira,
    jobStatus: job.status,
    amountPaidNaira: payment.amountPaidNaira,
    balanceDueNaira: payment.balanceDueNaira,
    waivedBalanceNaira: payment.waivedBalanceNaira,
  });

  return {
    job: {
      ...job,
      supplies_is_fixed: suppliesIsFixed,
      uses_custom_pay: Boolean(job.uses_custom_pay) || assigned.some((c) => c.custom_pay_naira != null),
      supplies_actual_total_naira: suppliesActualTotal,
      supplies_finalized_at: (job.supplies_finalized_at as string | null) ?? null,
      supplies_notes: (job.supplies_notes as string | null) ?? null,
      transport_support_enabled: transportEnabled,
      transport_support_naira: transportNaira,
      transport_support_note: (job.transport_support_note as string | null) ?? null,
      plan_cleaner_cut_naira: pool * Math.max(1, Number(job.sessions_count || 1)),
      client_payment_status: payment.paymentStatus,
      deposit_pct: payment.depositPct,
      amount_paid_naira: payment.amountPaidNaira,
      balance_due_naira: payment.balanceDueNaira,
      waived_balance_naira: payment.waivedBalanceNaira,
      payment,
      margin,
      suggested_end: Boolean(
        job.status === "ACTIVE" &&
          job.contract_end &&
          String(job.contract_end) < todayIso &&
          visits.filter((v) => v.status === "SCHEDULED" && v.visit_date >= todayIso).length === 0
      ),
    },
    cleaners: assigned.map((c, idx) => ({
      cleaner_id: c.cleaner_id as string,
      slot_order: c.slot_order as number,
      cleaner_code: c.cleaner?.cleaner_code ?? "",
      full_name: c.cleaner?.full_name ?? "Cleanse Pro",
      is_external: isExternalCleanerRecord(c.cleaner),
      phone_e164: c.cleaner?.phone_e164 ?? "",
      account_status: c.cleaner?.account_status ?? "ACTIVE",
      custom_pay_naira: c.custom_pay_naira != null ? Number(c.custom_pay_naira) : null,
      per_clean_share_naira:
        c.custom_pay_naira != null ? Number(c.custom_pay_naira) : splits[idx]?.amountNaira ?? 0,
    })),
    visits: visits.map((v) => {
      const vEarnings = earningsByVisit.get(v.id) ?? [];
      return {
        ...v,
        id: String(v.id),
        job_id: String(v.job_id),
        visit_date: String(v.visit_date),
        slot: String(v.slot),
        status: String(v.status),
        served_at: (v.served_at as string | null) ?? null,
        notes: (v.notes as string | null) ?? null,
        earnings: vEarnings.map((e) => ({
          id: String(e.id),
          cleaner_id: String(e.cleaner_id),
          cleaner_name: e.cleaner?.full_name ?? "Cleanse Pro",
          is_external: isExternalCleanerRecord(e.cleaner),
          amount_naira: Number(e.amount_naira || 0),
          share_bps: Number(e.share_bps || 10000),
          payout_id: (e.payout_id as string | null) ?? null,
        })),
        locked_paid: vEarnings.some((e) => Boolean(e.payout_id)),
      };
    }),
    selectable_cleaners: selectable,
  };
}

async function patchInvoiceJsonData(invoiceId: string, patch: Record<string, unknown>, admin: AdminContext) {
  const db = serviceClient();
  const { data: inv } = await db
    .from("invoices")
    .select("data")
    .eq("id", invoiceId)
    .maybeSingle();
  if (!inv) return;
  const merged = { ...(inv.data as Record<string, unknown>), ...patch };
  await db
    .from("invoices")
    .update({ data: merged, updated_by: admin.adminId, updated_at: new Date().toISOString() })
    .eq("id", invoiceId);
}

/**
 * Transitions subscription/job lifecycle state (`PENDING | ACTIVE | PAUSED | ENDED | TERMINATED`).
 * Preserves all SERVED visits & earned amounts while freeing/restoring unserved visits on the calendar.
 */
export async function updateInvoiceJobStatus(
  jobId: string,
  nextStatus: JobStatus,
  admin: AdminContext,
  reason?: string
) {
  if (!UUID.test(jobId)) throw new AppError("NOT_FOUND", "Job not found.");
  const db = serviceClient();
  const todayIso = lagosTodayIso();
  const nowIso = new Date().toISOString();

  const { data: job, error } = await db
    .from("invoice_jobs")
    .select("*, invoice:invoices(data)")
    .eq("id", jobId)
    .maybeSingle();
  if (error || !job) throw new AppError("NOT_FOUND", "Job not found.");

  const { data: visits } = await db
    .from("invoice_job_visits")
    .select("id, visit_date, status")
    .eq("job_id", jobId);

  let assignedIds: string[] = [];
  const customPayMap = new Map<string, number>();
  if (nextStatus === "ENDED") {
    const { data: assigned } = await db
      .from("invoice_job_cleaners")
      .select("cleaner_id, custom_pay_naira")
      .eq("job_id", jobId)
      .order("slot_order", { ascending: true });
    for (const r of (assigned ?? []) as Array<{ cleaner_id: string; custom_pay_naira?: number | null }>) {
      assignedIds.push(r.cleaner_id);
      if (r.custom_pay_naira != null) {
        customPayMap.set(r.cleaner_id, Number(r.custom_pay_naira));
      }
    }
  }

  let servedVisitsCount = 0;
  for (const v of visits ?? []) {
    const nextV = targetStatusForUnservedVisit(
      nextStatus,
      v.status as VisitStatus,
      v.visit_date as string,
      todayIso
    );
    if (nextV === "SERVED") servedVisitsCount += 1;
    if (nextV !== v.status) {
      await db
        .from("invoice_job_visits")
        .update({
          status: nextV,
          ...(nextV === "SERVED" ? { served_at: nowIso, served_by_admin_id: admin.adminId } : {}),
          updated_at: nowIso,
        })
        .eq("id", v.id);

      if (nextV === "SERVED" && assignedIds.length > 0) {
        const { data: existingEarn } = await db
          .from("cleaner_visit_earnings")
          .select("id")
          .eq("invoice_visit_id", v.id)
          .limit(1);
        if (!existingEarn || existingEarn.length === 0) {
          await creditServedVisitEarnings(
            db,
            {
              invoice_number: String(job.invoice_number),
              service_name: String(job.service_name),
              property_bedrooms: Number(job.property_bedrooms || 1),
              invoice_total_naira: Number(job.invoice_total_naira || 0),
              sessions_count: Number(job.sessions_count || 1),
              materials_by: String(job.materials_by ?? "cleanse"),
              supplies_per_visit_naira: Number(job.supplies_per_visit_naira || 0),
              uses_custom_pay: Boolean(job.uses_custom_pay) || customPayMap.size > 0,
            },
            v.id as string,
            v.visit_date as string,
            assignedIds,
            customPayMap.size > 0 ? customPayMap : null
          );
        }
      }
    }
  }

  const cleanReason = reason?.trim() || null;
  const patch: Record<string, unknown> = {
    status: nextStatus,
    status_reason: cleanReason ?? job.status_reason,
    updated_by: admin.adminId,
    updated_at: nowIso,
  };
  if (nextStatus === "PAUSED") patch.paused_at = nowIso;
  if (nextStatus === "ACTIVE") {
    patch.ended_at = null;
    patch.terminated_at = null;
  }
  if (nextStatus === "ENDED") patch.ended_at = nowIso;
  if (nextStatus === "TERMINATED") patch.terminated_at = nowIso;

  const invData = ((job.invoice?.data ?? {}) as Record<string, unknown>) || {};
  const storedPay = extractStoredPaymentStatus(job, invData);
  let syncedPaymentStatus: ClientPaymentStatus | undefined;

  if (job.status === "PENDING" && nextStatus === "ACTIVE") {
    const currentPay = String(storedPay ?? "UNPAID").toUpperCase();
    if (currentPay === "UNPAID") {
      const nextPay = computeClientPaymentBreakdown({
        totalNaira: Number(job.invoice_total_naira || 0),
        rawDepositPct: invData.dep ?? job.deposit_pct,
        jobStatus: "ACTIVE",
        servedVisitsCount,
      });
      syncedPaymentStatus = nextPay.paymentStatus;
      patch.client_payment_status = nextPay.paymentStatus;
      patch.deposit_pct = nextPay.depositPct;
      patch.amount_paid_naira = nextPay.amountPaidNaira;
      patch.balance_due_naira = nextPay.balanceDueNaira;
      patch.deposit_paid_at = nowIso;
      if (nextPay.paymentStatus === "FULLY_PAID") patch.fully_paid_at = nowIso;
    }
  } else if (nextStatus === "TERMINATED") {
    // Preserve whatever money was actually paid (e.g. 50% deposit) and close balance_due_naira to 0.
    const termPay = computeClientPaymentBreakdown({
      totalNaira: Number(job.invoice_total_naira || 0),
      rawDepositPct: invData.dep ?? job.deposit_pct,
      paymentStatus: storedPay,
      jobStatus: "TERMINATED",
      servedVisitsCount,
    });
    syncedPaymentStatus = termPay.paymentStatus;
    patch.client_payment_status = termPay.paymentStatus;
    patch.deposit_pct = termPay.depositPct;
    patch.amount_paid_naira = termPay.amountPaidNaira;
    patch.balance_due_naira = 0;
  } else if (job.status === "TERMINATED") {
    // Re-opening a terminated job restores its remaining uncollected balance due.
    const restoredPay = computeClientPaymentBreakdown({
      totalNaira: Number(job.invoice_total_naira || 0),
      rawDepositPct: invData.dep ?? job.deposit_pct,
      paymentStatus: storedPay,
      jobStatus: nextStatus,
      servedVisitsCount,
    });
    syncedPaymentStatus = restoredPay.paymentStatus;
    patch.client_payment_status = restoredPay.paymentStatus;
    patch.deposit_pct = restoredPay.depositPct;
    patch.amount_paid_naira = restoredPay.amountPaidNaira;
    patch.balance_due_naira = restoredPay.balanceDueNaira;
  }

  let updRes = await db.from("invoice_jobs").update(patch).eq("id", jobId);
  if (updRes.error && isMissingPaymentColumnError(updRes.error)) {
    delete patch.client_payment_status;
    delete patch.deposit_pct;
    delete patch.amount_paid_naira;
    delete patch.balance_due_naira;
    delete patch.deposit_paid_at;
    delete patch.fully_paid_at;
    await db.from("invoice_jobs").update(patch).eq("id", jobId);
  }
  await patchInvoiceJsonData(
    job.invoice_id,
    {
      jobStatus: nextStatus,
      ...(syncedPaymentStatus ? { clientPaymentStatus: syncedPaymentStatus } : {}),
    },
    admin
  );

  await db.from("audit_logs").insert({
    actor_auth_user_id: admin.authUserId,
    action: "invoice_job.status_changed",
    entity_type: "invoice_job",
    entity_id: jobId,
    after_data: { status: nextStatus, reason: cleanReason },
  });

  invalidateAdminCache();
  return { id: jobId, status: nextStatus };
}

export async function updateInvoiceJobCleaners(
  jobId: string,
  cleanerIdsRaw: string[],
  admin: AdminContext,
  teamInput?: Array<{
    cleaner_id?: string | null;
    outside_name?: string | null;
    custom_pay_naira?: number | null;
  }>
) {
  if (!UUID.test(jobId)) throw new AppError("NOT_FOUND", "Job not found.");
  const db = serviceClient();

  const { data: job } = await db
    .from("invoice_jobs")
    .select("*")
    .eq("id", jobId)
    .maybeSingle();
  if (!job) throw new AppError("NOT_FOUND", "Job not found.");

  const isRegular =
    typeof job.supplies_is_fixed === "boolean"
      ? job.supplies_is_fixed
      : isRegularCleaningService(job.service_name);

  const maxCount = isRegular ? 2 : 20;
  let team: TeamMemberAssignment[] = [];
  if (Array.isArray(teamInput) && teamInput.length > 0) {
    const seen = new Set<string>();
    for (const item of teamInput) {
      let cid = String(item.cleaner_id ?? "").trim();
      const outsideName = String(item.outside_name ?? "").trim();
      if ((!UUID.test(cid) || cid === "__outside_new__") && outsideName.length > 0) {
        cid = await findOrCreateExternalCleaner(outsideName);
      }
      if (!UUID.test(cid) || seen.has(cid)) continue;
      seen.add(cid);
      const rawPay = item.custom_pay_naira;
      const pay =
        !isRegular && rawPay !== null && rawPay !== undefined && Number.isFinite(Number(rawPay))
          ? Math.max(0, Math.round(Number(rawPay)))
          : null;
      team.push({ cleaner_id: cid, custom_pay_naira: pay });
      if (team.length >= maxCount) break;
    }
  } else {
    const ids = uniqueCleanUuids(cleanerIdsRaw, maxCount);
    team = ids.map((cid) => ({ cleaner_id: cid, custom_pay_naira: null }));
  }

  const cleanerIds = team.map((t) => t.cleaner_id);
  await validateCleanerIds(cleanerIds, { allowExternal: true });

  const hasCustomPay = !isRegular && team.some((t) => t.custom_pay_naira != null);
  const customPoolTotal = hasCustomPay
    ? team.reduce((s, t) => s + (t.custom_pay_naira ?? 0), 0)
    : null;

  await db.from("invoice_job_cleaners").delete().eq("job_id", jobId);
  if (team.length > 0) {
    let { error: jcErr } = await db.from("invoice_job_cleaners").insert(
      team.map((t, idx) => ({
        job_id: jobId,
        cleaner_id: t.cleaner_id,
        slot_order: idx + 1,
        ...(hasCustomPay ? { custom_pay_naira: t.custom_pay_naira } : {}),
      }))
    );
    if (jcErr && isMissingVariableSuppliesColumnError(jcErr)) {
      const retry = await db.from("invoice_job_cleaners").insert(
        team.map((t, idx) => ({
          job_id: jobId,
          cleaner_id: t.cleaner_id,
          slot_order: idx + 1,
        }))
      );
      jcErr = retry.error;
    }
    if (jcErr) throw new AppError("INTERNAL_ERROR", "Could not assign workers to job.");
  }

  const sessionsCount = Math.max(1, Number(job.sessions_count || 1));
  const econ = computeInvoiceJobEconomics({
    totalNaira: Number(job.invoice_total_naira || 0),
    sessionsCount,
    bedrooms: Number(job.property_bedrooms || 1),
    materialsBy: String(job.materials_by ?? "cleanse"),
    cleanerCount: cleanerIds.length || 1,
    serviceName: String(job.service_name ?? ""),
    suppliesOverridePerVisitNaira:
      !isRegular && job.supplies_per_visit_naira != null
        ? Number(job.supplies_per_visit_naira)
        : undefined,
    customCleanerPoolPerCleanNaira: customPoolTotal,
  });

  const nowIso = new Date().toISOString();
  const jobPatch: Record<string, unknown> = {
    uses_custom_pay: hasCustomPay,
    cleaner_pool_per_clean_naira: econ.cleanerPoolPerCleanNaira,
    updated_by: admin.adminId,
    updated_at: nowIso,
  };
  let { error: updErr } = await db.from("invoice_jobs").update(jobPatch).eq("id", jobId);
  if (updErr && isMissingVariableSuppliesColumnError(updErr)) {
    delete jobPatch.uses_custom_pay;
    await db.from("invoice_jobs").update(jobPatch).eq("id", jobId);
  }

  await patchInvoiceJsonData(
    job.invoice_id,
    {
      cleanerIds,
      ...(isRegular
        ? { cleanerTeam: undefined }
        : {
            cleanerTeam: team.map((t) => ({
              cleaner_id: t.cleaner_id,
              pay_naira: t.custom_pay_naira,
            })),
          }),
    },
    admin
  );

  await db.from("audit_logs").insert({
    actor_auth_user_id: admin.authUserId,
    action: "invoice_job.cleaners_updated",
    entity_type: "invoice_job",
    entity_id: jobId,
    after_data: {
      cleaner_ids: cleanerIds,
      uses_custom_pay: hasCustomPay,
      cleaner_pool_per_clean_naira: econ.cleanerPoolPerCleanNaira,
    },
  });

  invalidateAdminCache();
  return {
    id: jobId,
    cleaner_ids: cleanerIds,
    uses_custom_pay: hasCustomPay,
    cleaner_pool_per_clean_naira: econ.cleanerPoolPerCleanNaira,
  };
}

/**
 * Updates client payment state (`UNPAID` 0%, `DEPOSIT_PAID` e.g. 50%, or `FULLY_PAID` 100%)
 * on an invoice job and syncs `clientPaymentStatus` into `invoices.data` JSONB.
 * Strictly tracks amount paid & balance left to request — zero automated reminders.
 */
export async function updateInvoiceJobPayment(
  jobId: string,
  input: { payment_status: ClientPaymentStatus; deposit_pct?: number },
  admin: AdminContext
): Promise<ClientPaymentBreakdown & { job_id: string; invoice_id: string }> {
  if (!UUID.test(jobId)) throw new AppError("NOT_FOUND", "Job not found.");
  if (!(CLIENT_PAYMENT_STATUSES as readonly string[]).includes(input.payment_status)) {
    throw new AppError("VALIDATION_ERROR", "Invalid payment status.", 400);
  }

  const db = serviceClient();
  const nowIso = new Date().toISOString();

  const { data: job, error } = await db
    .from("invoice_jobs")
    .select("*, invoice:invoices(id, total_naira, data)")
    .eq("id", jobId)
    .maybeSingle();

  if (error || !job) throw new AppError("NOT_FOUND", "Job not found.");

  const invData = ((job.invoice?.data ?? {}) as Record<string, unknown>) || {};
  const totalNaira = Number(job.invoice_total_naira ?? job.invoice?.total_naira ?? 0);
  const breakdown = computeClientPaymentBreakdown({
    totalNaira,
    rawDepositPct: input.deposit_pct ?? invData.dep ?? job.deposit_pct,
    paymentStatus: input.payment_status,
    jobStatus: job.status,
  });

  const depositPaidAt =
    breakdown.paymentStatus === "DEPOSIT_PAID" || breakdown.paymentStatus === "FULLY_PAID"
      ? (job.deposit_paid_at as string | null) ?? nowIso
      : null;
  const fullyPaidAt =
    breakdown.paymentStatus === "FULLY_PAID"
      ? (job.fully_paid_at as string | null) ?? nowIso
      : null;

  const jobPatch: Record<string, unknown> = {
    client_payment_status: breakdown.paymentStatus,
    deposit_pct: breakdown.depositPct,
    amount_paid_naira: breakdown.amountPaidNaira,
    balance_due_naira: breakdown.balanceDueNaira,
    deposit_paid_at: depositPaidAt,
    fully_paid_at: fullyPaidAt,
    updated_by: admin.adminId,
    updated_at: nowIso,
  };

  const { error: updErr } = await db.from("invoice_jobs").update(jobPatch).eq("id", jobId);
  if (updErr && !isMissingPaymentColumnError(updErr)) {
    throw new AppError("INTERNAL_ERROR", "Could not update payment status.");
  }

  await patchInvoiceJsonData(
    job.invoice_id as string,
    {
      clientPaymentStatus: breakdown.paymentStatus,
      ...(input.deposit_pct ? { dep: input.deposit_pct } : {}),
    },
    admin
  );

  await db.from("audit_logs").insert({
    actor_auth_user_id: admin.authUserId,
    action: "invoice_job.payment_updated",
    entity_type: "invoice_job",
    entity_id: jobId,
    after_data: {
      client_payment_status: breakdown.paymentStatus,
      deposit_pct: breakdown.depositPct,
      amount_paid_naira: breakdown.amountPaidNaira,
      balance_due_naira: breakdown.balanceDueNaira,
    },
  });

  invalidateAdminCache();
  return {
    job_id: jobId,
    invoice_id: job.invoice_id as string,
    ...breakdown,
  };
}

/**
 * Updates client payment state directly by `invoiceId` (used for 1-click "Mark 100% Paid"
 * from `/admin/invoices`), syncing a job row first if the invoice had not been synced yet.
 */
export async function updateInvoicePaymentByInvoiceId(
  invoiceId: string,
  input: { payment_status: ClientPaymentStatus; deposit_pct?: number },
  admin: AdminContext
): Promise<ClientPaymentBreakdown & { job_id: string | null; invoice_id: string }> {
  if (!UUID.test(invoiceId)) throw new AppError("NOT_FOUND", "Invoice not found.");
  const db = serviceClient();

  const { data: existingJob } = await db
    .from("invoice_jobs")
    .select("id")
    .eq("invoice_id", invoiceId)
    .maybeSingle();

  if (existingJob?.id) {
    return updateInvoiceJobPayment(existingJob.id as string, input, admin);
  }

  const { data: inv, error: invErr } = await db
    .from("invoices")
    .select("id, invoice_number, total_naira, data")
    .eq("id", invoiceId)
    .maybeSingle();

  if (invErr || !inv) throw new AppError("NOT_FOUND", "Invoice not found.");
  const rawData = ((inv.data ?? {}) as Record<string, unknown>) || {};

  const synced = await syncJobFromInvoice(
    {
      id: inv.id as string,
      invoice_number: inv.invoice_number as string,
      total_naira: Number(inv.total_naira || 0),
    },
    {
      ...rawData,
      clientPaymentStatus: input.payment_status,
      ...(input.deposit_pct ? { dep: input.deposit_pct } : {}),
    },
    admin
  );

  if (synced.jobId) {
    return updateInvoiceJobPayment(synced.jobId, input, admin);
  }

  const breakdown = computeClientPaymentBreakdown({
    totalNaira: Number(inv.total_naira || 0),
    rawDepositPct: input.deposit_pct ?? rawData.dep,
    paymentStatus: input.payment_status,
    jobStatus: typeof rawData.jobStatus === "string" ? rawData.jobStatus : "ACTIVE",
  });

  await patchInvoiceJsonData(
    invoiceId,
    {
      clientPaymentStatus: breakdown.paymentStatus,
      ...(input.deposit_pct ? { dep: input.deposit_pct } : {}),
    },
    admin
  );
  invalidateAdminCache();
  return {
    job_id: null,
    invoice_id: invoiceId,
    ...breakdown,
  };
}

/**
 * Updates actual supplies cost spent on a non-regular cleaning order (Deep,
 * Move-in/Move-out, Post-Fumigation, Custom) and recalculates the job's 70%
 * cleaner pool, unpaid visit earnings, and Cleanse profit margin.
 * Paid & locked earnings rows are never altered retroactively.
 */
export async function updateInvoiceJobSupplies(
  jobId: string,
  input: { actual_supplies_naira: number; supplies_notes?: string },
  admin: AdminContext
) {
  if (!UUID.test(jobId)) throw new AppError("NOT_FOUND", "Job not found.");
  const db = serviceClient();
  const nowIso = new Date().toISOString();

  const { data: job, error: jobErr } = await db
    .from("invoice_jobs")
    .select("*")
    .eq("id", jobId)
    .maybeSingle();

  if (jobErr || !job) throw new AppError("NOT_FOUND", "Job not found.");

  const isFixed =
    typeof job.supplies_is_fixed === "boolean"
      ? job.supplies_is_fixed
      : isRegularCleaningService(job.service_name);

  if (isFixed) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Regular Cleaning supplies are fixed by bedroom tier (₦800 for 1–2BR, ₦1,500 for 3–5BR)."
    );
  }

  const sessionsCount = Math.max(1, Number(job.sessions_count || 1));
  const actualTotal = Math.max(0, Math.round(Number(input.actual_supplies_naira || 0)));
  const suppliesPerVisit = Math.round(actualTotal / sessionsCount);
  const cleanNotes = input.supplies_notes?.trim() || null;

  const usesCustomPay = Boolean(job.uses_custom_pay);
  const econ = computeInvoiceJobEconomics({
    totalNaira: Number(job.invoice_total_naira || 0),
    sessionsCount,
    bedrooms: Number(job.property_bedrooms || 1),
    materialsBy: String(job.materials_by ?? "cleanse"),
    cleanerCount: 1,
    serviceName: String(job.service_name ?? ""),
    suppliesOverridePerVisitNaira: suppliesPerVisit,
    customCleanerPoolPerCleanNaira: usesCustomPay
      ? Number(job.cleaner_pool_per_clean_naira || 0)
      : null,
  });

  // Update invoice_jobs (gracefully degrade if migration 0019 hasn't been executed yet).
  const fullUpdate: Record<string, unknown> = {
    supplies_is_fixed: false,
    supplies_actual_total_naira: actualTotal,
    supplies_finalized_at: nowIso,
    supplies_notes: cleanNotes,
    supplies_per_visit_naira: suppliesPerVisit,
    cleaner_pool_per_clean_naira: econ.cleanerPoolPerCleanNaira,
    updated_by: admin.adminId,
    updated_at: nowIso,
  };

  let { error: updErr } = await db.from("invoice_jobs").update(fullUpdate).eq("id", jobId);
  let migrationRequiredForMetadata = false;

  if (updErr && isMissingVariableSuppliesColumnError(updErr)) {
    migrationRequiredForMetadata = true;
    const fallbackRes = await db
      .from("invoice_jobs")
      .update({
        supplies_per_visit_naira: suppliesPerVisit,
        cleaner_pool_per_clean_naira: econ.cleanerPoolPerCleanNaira,
        updated_by: admin.adminId,
        updated_at: nowIso,
      })
      .eq("id", jobId);
    updErr = fallbackRes.error;
  }

  if (updErr) {
    throw new AppError("INTERNAL_ERROR", "Could not update supplies cost.");
  }

  // Recalculate all UNPAID cleaner_visit_earnings for SERVED visits on this job.
  const { data: visitsRaw } = await db
    .from("invoice_job_visits")
    .select("id, visit_date, status")
    .eq("job_id", jobId);

  const visits = (visitsRaw ?? []) as Array<{ id: string; visit_date: string; status: string }>;
  const servedVisitIds = visits.filter((v) => v.status === "SERVED").map((v) => v.id);

  let unpaidRecalculated = 0;
  let paidEarningsNaira = 0;
  let unpaidEarningsNaira = 0;
  let hasLockedPaid = false;

  if (servedVisitIds.length > 0) {
    const { data: earnsRaw } = await db
      .from("cleaner_visit_earnings")
      .select("id, invoice_visit_id, cleaner_id, amount_naira, share_bps, payout_id")
      .in("invoice_visit_id", servedVisitIds)
      .order("created_at", { ascending: true });

    const byVisit = new Map<string, Array<Record<string, any>>>();
    for (const row of (earnsRaw ?? []) as Array<Record<string, any>>) {
      const list = byVisit.get(row.invoice_visit_id) ?? [];
      list.push(row);
      byVisit.set(row.invoice_visit_id, list);
    }

    for (const [, vRows] of byVisit.entries()) {
      const anyPaid = vRows.some((r) => Boolean(r.payout_id));
      if (anyPaid) {
        hasLockedPaid = true;
        for (const r of vRows) {
          const amt = Number(r.amount_naira || 0);
          if (r.payout_id) paidEarningsNaira += amt;
          else unpaidEarningsNaira += amt;
        }
        continue;
      }

      if (usesCustomPay) {
        // Custom worker pay is fixed per worker; only update supplies_deducted_naira.
        for (const r of vRows) {
          const amt = Number(r.amount_naira || 0);
          unpaidEarningsNaira += amt;
          const { error: eUpdErr } = await db
            .from("cleaner_visit_earnings")
            .update({
              supplies_deducted_naira: suppliesPerVisit,
              updated_at: nowIso,
            })
            .eq("id", r.id)
            .is("payout_id", null);
          if (!eUpdErr) unpaidRecalculated += 1;
        }
        continue;
      }

      // All rows for this visit are unpaid: recalculate with the new 70% pool.
      const splits = splitCleanerPool(econ.cleanerPoolPerCleanNaira, vRows.length);
      for (let i = 0; i < vRows.length; i++) {
        const r = vRows[i];
        if (!r) continue;
        const nextAmt = splits[i]?.amountNaira ?? econ.cleanerPoolPerCleanNaira;
        const nextBps = splits[i]?.shareBps ?? 10000;
        const { error: eUpdErr } = await db
          .from("cleaner_visit_earnings")
          .update({
            supplies_deducted_naira: suppliesPerVisit,
            net_pool_naira: econ.cleanerPoolPerCleanNaira,
            share_bps: nextBps,
            amount_naira: nextAmt,
            updated_at: nowIso,
          })
          .eq("id", r.id)
          .is("payout_id", null);
        if (!eUpdErr) {
          unpaidRecalculated += 1;
          unpaidEarningsNaira += nextAmt;
        }
      }
    }
  }

  const payment = computeClientPaymentBreakdown({
    totalNaira: Number(job.invoice_total_naira || 0),
    rawDepositPct: job.deposit_pct,
    paymentStatus: extractStoredPaymentStatus(job, {}),
    jobStatus: String(job.status ?? "ACTIVE"),
    servedVisitsCount: servedVisitIds.length,
  });

  const margin = computeOrderMargin({
    invoiceTotalNaira: Number(job.invoice_total_naira || 0),
    pricePerCleanNaira: Number(job.price_per_clean_naira || 0),
    sessionsCount,
    suppliesIsFixed: false,
    suppliesPerVisitNaira: suppliesPerVisit,
    suppliesActualTotalNaira: actualTotal,
    cleanerPoolPerCleanNaira: econ.cleanerPoolPerCleanNaira,
    servedVisitsCount: servedVisitIds.length,
    paidEarningsNaira,
    unpaidEarningsNaira,
    transportSupportNaira: Number(job.transport_support_naira || 0),
    jobStatus: String(job.status ?? "ACTIVE"),
    amountPaidNaira: payment.amountPaidNaira,
    balanceDueNaira: payment.balanceDueNaira,
    waivedBalanceNaira: payment.waivedBalanceNaira,
  });

  await db.from("audit_logs").insert({
    actor_auth_user_id: admin.authUserId,
    action: "invoice_job.supplies_updated",
    entity_type: "invoice_job",
    entity_id: jobId,
    after_data: {
      actual_supplies_naira: actualTotal,
      supplies_per_visit_naira: suppliesPerVisit,
      cleaner_pool_per_clean_naira: econ.cleanerPoolPerCleanNaira,
      unpaid_earnings_recalculated: unpaidRecalculated,
      locked_paid_preserved: hasLockedPaid,
      supplies_notes: cleanNotes,
    },
  });

  invalidateAdminCache();
  return {
    job_id: jobId,
    actual_supplies_naira: actualTotal,
    supplies_per_visit_naira: suppliesPerVisit,
    cleaner_pool_per_clean_naira: econ.cleanerPoolPerCleanNaira,
    unpaid_earnings_recalculated: unpaidRecalculated,
    locked_paid_preserved: hasLockedPaid,
    migration_pending: migrationRequiredForMetadata,
    margin,
  };
}

/**
 * Operator marks an individual visit as SERVED (accruing 70% cleaner earnings ledger rows
 * split across the attending cleaners) or reverses an UNPAID visit back to SCHEDULED/CANCELLED.
 */
export async function markInvoiceVisitStatus(
  jobId: string,
  visitId: string,
  input: {
    action: "SERVED" | "UNSERVED" | "CANCELLED" | "SCHEDULED";
    cleaner_ids?: string[];
    cleaner_pays?: Record<string, number>;
    notes?: string;
  },
  admin: AdminContext
) {
  if (!UUID.test(jobId) || !UUID.test(visitId)) {
    throw new AppError("NOT_FOUND", "Job or visit not found.");
  }
  const db = serviceClient();
  const nowIso = new Date().toISOString();

  const [jobRes, visitRes, existingEarnRes] = await Promise.all([
    db.from("invoice_jobs").select("*").eq("id", jobId).maybeSingle(),
    db.from("invoice_job_visits").select("*").eq("id", visitId).eq("job_id", jobId).maybeSingle(),
    db.from("cleaner_visit_earnings").select("id, payout_id").eq("invoice_visit_id", visitId),
  ]);

  const job = jobRes.data;
  const visit = visitRes.data;
  if (!job || !visit) throw new AppError("NOT_FOUND", "Visit not found.");

  const existingEarnings = (existingEarnRes.data ?? []) as Array<{ id: string; payout_id: string | null }>;
  if (existingEarnings.some((e) => Boolean(e.payout_id))) {
    throw new AppError(
      "FORBIDDEN",
      "This visit has already been included in a confirmed monthly payout and cannot be altered."
    );
  }

  if (input.action === "SERVED") {
    const isRegular =
      typeof job.supplies_is_fixed === "boolean"
        ? job.supplies_is_fixed
        : isRegularCleaningService(job.service_name);

    const { data: assigned } = await db
      .from("invoice_job_cleaners")
      .select("cleaner_id, custom_pay_naira")
      .eq("job_id", jobId)
      .order("slot_order", { ascending: true });

    let attending = uniqueCleanUuids(input.cleaner_ids, isRegular ? 2 : 20);
    if (attending.length === 0) {
      attending = (assigned ?? []).map((r: { cleaner_id: string }) => r.cleaner_id);
    } else {
      await validateCleanerIds(attending);
    }

    if (attending.length === 0) {
      throw new AppError(
        "VALIDATION_ERROR",
        "Assign at least one Cleanse Pro (or select who served) before marking this visit Served."
      );
    }

    const customPayMap = new Map<string, number>();
    if (!isRegular) {
      for (const row of (assigned ?? []) as Array<{ cleaner_id: string; custom_pay_naira?: number | null }>) {
        if (row.custom_pay_naira != null) {
          customPayMap.set(row.cleaner_id, Number(row.custom_pay_naira));
        }
      }
      if (input.cleaner_pays) {
        for (const [cid, amt] of Object.entries(input.cleaner_pays)) {
          if (UUID.test(cid) && Number.isFinite(Number(amt))) {
            customPayMap.set(cid, Math.max(0, Math.round(Number(amt))));
          }
        }
      }
    }

    const rowsToInsert = await creditServedVisitEarnings(
      db,
      {
        invoice_number: String(job.invoice_number),
        service_name: String(job.service_name),
        property_bedrooms: Number(job.property_bedrooms || 1),
        invoice_total_naira: Number(job.invoice_total_naira || 0),
        sessions_count: Number(job.sessions_count || 1),
        materials_by: String(job.materials_by ?? "cleanse"),
        supplies_per_visit_naira: Number(job.supplies_per_visit_naira || 0),
        uses_custom_pay: Boolean(job.uses_custom_pay) || customPayMap.size > 0,
      },
      visitId,
      String(visit.visit_date),
      attending,
      customPayMap.size > 0 ? customPayMap : null
    );

    await db
      .from("invoice_job_visits")
      .update({
        status: "SERVED",
        served_at: nowIso,
        served_by_admin_id: admin.adminId,
        notes: input.notes?.trim() || visit.notes,
        updated_at: nowIso,
      })
      .eq("id", visitId);

    invalidateAdminCache();
    return { visit_id: visitId, status: "SERVED" as VisitStatus, earnings: rowsToInsert };
  }

  // UNSERVED -> SCHEDULED, or explicit SCHEDULED / CANCELLED
  const target: VisitStatus = input.action === "CANCELLED" ? "CANCELLED" : "SCHEDULED";
  await db
    .from("cleaner_visit_earnings")
    .delete()
    .eq("invoice_visit_id", visitId)
    .is("payout_id", null);

  await db
    .from("invoice_job_visits")
    .update({
      status: target,
      served_at: null,
      served_by_admin_id: null,
      notes: input.notes?.trim() ?? visit.notes,
      updated_at: nowIso,
    })
    .eq("id", visitId);

  invalidateAdminCache();
  return { visit_id: visitId, status: target };
}

/**
 * Toggles and updates optional Cleanse-covered Transport Support on a job.
 * Transport support reduces Cleanse Net Profit ONLY (the 70% cleaner pool stays
 * full and nothing is added to the Cleaner Payouts Desk).
 */
export async function updateInvoiceJobTransport(
  jobId: string,
  input: {
    transport_support_enabled: boolean;
    transport_support_naira: number;
    transport_support_note?: string | null;
  },
  admin: AdminContext
) {
  if (!UUID.test(jobId)) throw new AppError("NOT_FOUND", "Job not found.");
  const db = serviceClient();

  const { data: job, error: findErr } = await db
    .from("invoice_jobs")
    .select("id")
    .eq("id", jobId)
    .maybeSingle();

  if (findErr || !job) throw new AppError("NOT_FOUND", "Job not found.");

  const enabled = Boolean(input.transport_support_enabled);
  const amount = enabled ? Math.max(0, Math.round(Number(input.transport_support_naira || 0))) : 0;
  const note = input.transport_support_note ? input.transport_support_note.trim() : null;

  const { error: updErr } = await db
    .from("invoice_jobs")
    .update({
      transport_support_enabled: enabled,
      transport_support_naira: amount,
      transport_support_note: note,
      updated_by: admin.adminId,
      updated_at: new Date().toISOString(),
    })
    .eq("id", jobId);

  if (updErr) {
    if (isMissingVariableSuppliesColumnError(updErr)) {
      throw new AppError(
        "INTERNAL_ERROR",
        "Run migration 0026_pooled_supplies_and_transport.sql in Supabase first.",
        503
      );
    }
    throw new AppError("INTERNAL_ERROR", "Could not update transport support.");
  }

  await db.from("audit_logs").insert({
    actor_auth_user_id: admin.authUserId,
    action: "invoice_job.transport_updated",
    entity_type: "invoice_job",
    entity_id: jobId,
    after_data: {
      transport_support_enabled: enabled,
      transport_support_naira: amount,
      transport_support_note: note,
    },
  });

  invalidateAdminCache();
  return {
    job_id: jobId,
    transport_support_enabled: enabled,
    transport_support_naira: amount,
    transport_support_note: note,
  };
}

export interface CleanerProVisit {
  visit_id: string;
  job_id: string;
  invoice_number: string;
  visit_date: string;
  slot: CanonicalSlot;
  service_name: string;
  property_bedrooms: number;
  client_name: string | null;
  client_address: string | null;
  client_area: string | null;
  address_unlocked: boolean;
  unlock_label: string;
  materials_by: string;
  equipment_by: string;
  your_cut_naira: number;
  co_cleaner_name: string | null;
}

export interface CleanerProJobSummary {
  job_id: string;
  invoice_number: string;
  status: JobStatus;
  service_name: string;
  property_bedrooms: number;
  billing: string;
  frequency: string | null;
  client_name: string | null;
  client_address: string | null;
  client_area: string | null;
  address_unlocked: boolean;
  your_cut_per_clean_naira: number;
  co_cleaner_name: string | null;
  upcoming_visits: Array<{ visit_id: string; visit_date: string; slot: CanonicalSlot }>;
}

/**
 * View-only schedule for Cleanse Pro (/pro/home).
 * Strictly NEVER includes client_phone, internal total_naira, or supplies deductions.
 */
export async function listCleanerProSchedule(cleanerId: string): Promise<{
  schemaReady: boolean;
  nextVisit: CleanerProVisit | null;
  upcomingVisits: CleanerProVisit[];
  assignedJobs: CleanerProJobSummary[];
}> {
  const db = serviceClient();
  const todayIso = lagosTodayIso();

  const { data: myLinks, error } = await db
    .from("invoice_job_cleaners")
    .select("job_id, slot_order")
    .eq("cleaner_id", cleanerId);

  if (error) {
    if (isMissingJobSchemaError(error)) {
      return { schemaReady: false, nextVisit: null, upcomingVisits: [], assignedJobs: [] };
    }
    return { schemaReady: true, nextVisit: null, upcomingVisits: [], assignedJobs: [] };
  }

  const links = (myLinks ?? []) as Array<{ job_id: string; slot_order: number }>;
  if (links.length === 0) {
    return { schemaReady: true, nextVisit: null, upcomingVisits: [], assignedJobs: [] };
  }

  const jobIds = links.map((l) => l.job_id);
  const slotByJob = new Map(links.map((l) => [l.job_id, l.slot_order]));

  const [jobsRes, allCleanersRes, visitsRes] = await Promise.all([
    db
      .from("invoice_jobs")
      .select(
        "id, invoice_number, status, client_name, client_address, client_area, service_name, property_bedrooms, billing, frequency, materials_by, equipment_by, cleaner_pool_per_clean_naira"
      )
      .in("id", jobIds)
      .eq("status", "ACTIVE"),
    db
      .from("invoice_job_cleaners")
      .select("job_id, cleaner_id, slot_order, cleaner:cleaners(full_name)")
      .in("job_id", jobIds)
      .order("slot_order", { ascending: true }),
    db
      .from("invoice_job_visits")
      .select("id, job_id, visit_date, slot, status")
      .in("job_id", jobIds)
      .eq("status", "SCHEDULED")
      .gte("visit_date", todayIso)
      .order("visit_date", { ascending: true })
      .order("slot", { ascending: true }),
  ]);

  const activeJobs = (jobsRes.data ?? []) as Array<Record<string, any>>;
  const activeJobMap = new Map(activeJobs.map((j) => [j.id as string, j]));

  const teamByJob = new Map<string, Array<{ cleaner_id: string; full_name: string }>>();
  for (const row of (allCleanersRes.data ?? []) as Array<Record<string, any>>) {
    const arr = teamByJob.get(row.job_id) ?? [];
    arr.push({ cleaner_id: row.cleaner_id, full_name: row.cleaner?.full_name ?? "Cleanse Pro" });
    teamByJob.set(row.job_id, arr);
  }

  const upcomingVisits: CleanerProVisit[] = [];
  const visitsByJob = new Map<string, Array<{ visit_id: string; visit_date: string; slot: CanonicalSlot }>>();
  const unlockedByJob = new Set<string>();

  for (const v of (visitsRes.data ?? []) as Array<Record<string, any>>) {
    const job = activeJobMap.get(v.job_id);
    if (!job) continue;
    const team = teamByJob.get(v.job_id) ?? [];
    const splits = splitCleanerPool(Number(job.cleaner_pool_per_clean_naira || 0), team.length);
    const myIdx = team.findIndex((t) => t.cleaner_id === cleanerId);
    const myShare =
      myIdx >= 0
        ? splits[myIdx]?.amountNaira ?? 0
        : splits[(slotByJob.get(v.job_id) ?? 1) - 1]?.amountNaira ?? 0;
    const partner = team.find((t) => t.cleaner_id !== cleanerId);
    const gate = isAddressUnlockedForSlot(v.visit_date, v.slot);
    if (gate.unlocked) unlockedByJob.add(v.job_id);

    const item: CleanerProVisit = {
      visit_id: v.id,
      job_id: v.job_id,
      invoice_number: job.invoice_number,
      visit_date: v.visit_date,
      slot: v.slot as CanonicalSlot,
      service_name: job.service_name,
      property_bedrooms: Number(job.property_bedrooms || 1),
      client_name: job.client_name ?? null,
      client_address: gate.unlocked ? (job.client_address ?? null) : null,
      client_area: job.client_area ?? null,
      address_unlocked: gate.unlocked,
      unlock_label: gate.unlockTimeLabel,
      materials_by: job.materials_by,
      equipment_by: job.equipment_by,
      your_cut_naira: myShare,
      co_cleaner_name: partner?.full_name ?? null,
    };
    upcomingVisits.push(item);

    const list = visitsByJob.get(v.job_id) ?? [];
    list.push({ visit_id: v.id, visit_date: v.visit_date, slot: v.slot as CanonicalSlot });
    visitsByJob.set(v.job_id, list);
  }

  const assignedJobs: CleanerProJobSummary[] = activeJobs.map((job) => {
    const team = teamByJob.get(job.id) ?? [];
    const splits = splitCleanerPool(Number(job.cleaner_pool_per_clean_naira || 0), team.length);
    const myIdx = team.findIndex((t) => t.cleaner_id === cleanerId);
    const myShare = myIdx >= 0 ? splits[myIdx]?.amountNaira ?? 0 : splits[0]?.amountNaira ?? 0;
    const partner = team.find((t) => t.cleaner_id !== cleanerId);
    const addressUnlocked = unlockedByJob.has(job.id);

    return {
      job_id: job.id,
      invoice_number: job.invoice_number,
      status: job.status as JobStatus,
      service_name: job.service_name,
      property_bedrooms: Number(job.property_bedrooms || 1),
      billing: job.billing,
      frequency: job.frequency ?? null,
      client_name: job.client_name ?? null,
      client_address: addressUnlocked ? (job.client_address ?? null) : null,
      client_area: job.client_area ?? null,
      address_unlocked: addressUnlocked,
      your_cut_per_clean_naira: myShare,
      co_cleaner_name: partner?.full_name ?? null,
      upcoming_visits: visitsByJob.get(job.id) ?? [],
    };
  });

  return {
    schemaReady: true,
    nextVisit: upcomingVisits[0] ?? null,
    upcomingVisits,
    assignedJobs,
  };
}
