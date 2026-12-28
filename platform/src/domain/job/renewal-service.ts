/**
 * RenewalService — handles 1-click and automatic monthly renewals for recurring
 * routine cleaning plans (`billing === "monthly"`). Creating the next sequential
 * `CLN-XXX` invoice automatically provisions its Job, scheduled visits, supplies,
 * 70% cleaner pool, and Cleanse net profit via `createInvoice` -> `syncJobFromInvoice`.
 */
import "server-only";
import { serviceClient } from "@/db/service-client";
import { AppError } from "@/http/errors";
import { invalidateAdminCache } from "@/lib/admin-cache";
import type { AdminContext } from "@/auth/admin";
import { createInvoice, getInvoice } from "@/domain/invoice/invoice-service";
import { computeNextMonthlyPeriod, lagosTodayIso } from "@/domain/invoice/schedule";
import { isMissingJobSchemaError } from "./invoice-job-service";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isMissingRenewalColumnError(
  err: { code?: string; message?: string } | null | undefined
): boolean {
  if (!err) return false;
  return (
    err.code === "42703" ||
    /auto_renew|renewed_from_job_id|renewed_to_job_id|renewed_at/i.test(err.message ?? "")
  );
}

export async function renewInvoiceJobForNextMonth(
  jobId: string,
  options: { status?: "ACTIVE" | "PENDING" },
  admin: AdminContext
): Promise<{
  source_job_id: string;
  new_invoice_id: string;
  new_invoice_number: string;
  new_job_id: string | null;
  start_date: string;
  end_date: string;
  status: "ACTIVE" | "PENDING";
}> {
  if (!UUID.test(jobId)) throw new AppError("NOT_FOUND", "Job not found.");
  const db = serviceClient();
  const todayIso = lagosTodayIso();

  const { data: sourceJob, error: jobErr } = await db
    .from("invoice_jobs")
    .select("*")
    .eq("id", jobId)
    .maybeSingle();

  if (jobErr) {
    if (isMissingJobSchemaError(jobErr)) {
      throw new AppError("INTERNAL_ERROR", "Run migration 0015_jobs_and_payouts.sql first.");
    }
    throw new AppError("INTERNAL_ERROR", "Could not load job for renewal.");
  }
  if (!sourceJob) throw new AppError("NOT_FOUND", "Job not found.");

  if (sourceJob.billing !== "monthly") {
    throw new AppError(
      "VALIDATION_ERROR",
      "Only recurring monthly routine cleaning plans can be renewed.",
      400
    );
  }
  if (sourceJob.renewed_to_job_id) {
    throw new AppError(
      "VALIDATION_ERROR",
      "This monthly plan has already been renewed for the next month.",
      409
    );
  }

  const [sourceInvoice, cleanersRes] = await Promise.all([
    getInvoice(sourceJob.invoice_id as string),
    db
      .from("invoice_job_cleaners")
      .select("cleaner_id, slot_order")
      .eq("job_id", jobId)
      .order("slot_order", { ascending: true }),
  ]);

  const rawData = ((sourceInvoice as Record<string, any>).data ?? {}) as Record<string, any>;
  const nextPeriod = computeNextMonthlyPeriod({
    startDate: (sourceJob.contract_start as string | null) ?? rawData.startDate,
    endDate: (sourceJob.contract_end as string | null) ?? rawData.endDate,
    svc: sourceJob.service_name ?? rawData.svc,
    freq: sourceJob.frequency ?? rawData.freq,
    sessions: sourceJob.sessions_count ?? rawData.sessions,
    visitDays: rawData.visitDays ?? sourceJob.serving_days,
    visitSlot: rawData.visitSlot ?? sourceJob.serving_slot,
    fallbackTodayIso: todayIso,
  });

  const assignedIds = (cleanersRes.data ?? []).map((r: { cleaner_id: string }) => r.cleaner_id);
  const nextStatus: "ACTIVE" | "PENDING" = options.status === "ACTIVE" ? "ACTIVE" : "PENDING";
  const depNum = Number(rawData.dep);
  const depPct = Number.isFinite(depNum) && depNum > 0 ? Math.min(100, Math.round(depNum)) : 50;
  const nextClientPaymentStatus =
    nextStatus === "PENDING" ? "UNPAID" : depPct < 100 ? "DEPOSIT_PAID" : "FULLY_PAID";

  const nextInvoiceData = {
    ...rawData,
    client: String(rawData.client ?? sourceJob.client_name ?? ""),
    phone: String(rawData.phone ?? sourceJob.client_phone ?? ""),
    addr: String(rawData.addr ?? sourceJob.client_address ?? ""),
    area: String(rawData.area ?? sourceJob.client_area ?? "Ibadan"),
    date: todayIso,
    startDate: nextPeriod.startDate,
    endDate: nextPeriod.endDate,
    scheduledVisits: nextPeriod.scheduledVisits,
    visitsCustom: false,
    reserveCalendar: rawData.reserveCalendar !== false,
    cleanerIds: assignedIds.length > 0 ? assignedIds : Array.isArray(rawData.cleanerIds) ? rawData.cleanerIds : [],
    jobStatus: nextStatus,
    clientPaymentStatus: nextClientPaymentStatus,
  };

  // Creates the next sequential CLN-XXX invoice & automatically computes Revenue,
  // Fixed Supplies (1x/2x), 70% Cleaner Pool, and Net Profit via syncJobFromInvoice.
  const created = await createInvoice(nextInvoiceData as any, admin);
  const nowIso = new Date().toISOString();

  if (created.job_id) {
    // Link parent <-> child and carry over auto_renew setting
    const childPatch: Record<string, unknown> = {
      renewed_from_job_id: jobId,
      auto_renew: Boolean(sourceJob.auto_renew),
      updated_at: nowIso,
    };
    const { error: childErr } = await db
      .from("invoice_jobs")
      .update(childPatch)
      .eq("id", created.job_id);

    if (childErr && !isMissingRenewalColumnError(childErr)) {
      console.warn("renewal.childLinkWarn", childErr.message);
    }

    const parentPatch: Record<string, unknown> = {
      renewed_to_job_id: created.job_id,
      renewed_at: nowIso,
      updated_by: admin.adminId,
      updated_at: nowIso,
      ...(sourceJob.status === "ACTIVE" &&
      sourceJob.contract_end &&
      String(sourceJob.contract_end) <= todayIso
        ? { status: "ENDED", ended_at: nowIso }
        : {}),
    };
    const { error: parentErr } = await db
      .from("invoice_jobs")
      .update(parentPatch)
      .eq("id", jobId);

    if (parentErr && isMissingRenewalColumnError(parentErr)) {
      // Migration 0024 not yet run — still succeeded creating the new invoice & job.
    }
  }

  await db.from("audit_logs").insert({
    actor_auth_user_id: admin.authUserId,
    action: "invoice_job.renewed",
    entity_type: "invoice_job",
    entity_id: jobId,
    after_data: {
      new_invoice_id: created.id,
      new_invoice_number: created.invoice_number,
      new_job_id: created.job_id,
      start_date: nextPeriod.startDate,
      end_date: nextPeriod.endDate,
      status: nextStatus,
    },
  });

  invalidateAdminCache();
  return {
    source_job_id: jobId,
    new_invoice_id: created.id,
    new_invoice_number: created.invoice_number,
    new_job_id: created.job_id,
    start_date: nextPeriod.startDate,
    end_date: nextPeriod.endDate,
    status: nextStatus,
  };
}

export async function toggleJobAutoRenew(
  jobId: string,
  autoRenew: boolean,
  admin: AdminContext
): Promise<{ id: string; auto_renew: boolean }> {
  if (!UUID.test(jobId)) throw new AppError("NOT_FOUND", "Job not found.");
  const db = serviceClient();

  const { data: job, error } = await db
    .from("invoice_jobs")
    .update({
      auto_renew: autoRenew,
      updated_by: admin.adminId,
      updated_at: new Date().toISOString(),
    })
    .eq("id", jobId)
    .eq("billing", "monthly")
    .select("id, auto_renew")
    .maybeSingle();

  if (error) {
    if (isMissingRenewalColumnError(error)) {
      throw new AppError(
        "INTERNAL_ERROR",
        "Run migration 0024_job_monthly_renewal.sql in Supabase SQL Editor first."
      );
    }
    throw new AppError("INTERNAL_ERROR", "Could not update auto-renew setting.");
  }
  if (!job) {
    throw new AppError("VALIDATION_ERROR", "Only monthly recurring jobs support auto-renew.", 400);
  }

  invalidateAdminCache();
  return { id: job.id as string, auto_renew: Boolean(job.auto_renew) };
}

/**
 * Finds any ACTIVE monthly job with `auto_renew = true`, `renewed_to_job_id is null`,
 * and `contract_end <= todayIso`, and automatically renews it for the next month
 * (defaulting the new invoice to `PENDING` / Awaiting Payment until transfer clears).
 */
export async function processDueAutoRenewals(actor?: AdminContext): Promise<{
  renewedCount: number;
  renewedInvoices: string[];
}> {
  const db = serviceClient();
  const todayIso = lagosTodayIso();

  const { data: dueJobs, error } = await db
    .from("invoice_jobs")
    .select("id, created_by, updated_by")
    .eq("status", "ACTIVE")
    .eq("billing", "monthly")
    .eq("auto_renew", true)
    .is("renewed_to_job_id", null)
    .lte("contract_end", todayIso)
    .limit(15);

  if (error || !dueJobs || dueJobs.length === 0) {
    return { renewedCount: 0, renewedInvoices: [] };
  }

  let systemAdmin: AdminContext | null = actor ?? null;
  if (!systemAdmin) {
    const { data: adminRow } = await db
      .from("admin_users")
      .select("id, auth_user_id, full_name, role")
      .eq("active", true)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (!adminRow) return { renewedCount: 0, renewedInvoices: [] };
    systemAdmin = {
      adminId: adminRow.id as string,
      authUserId: adminRow.auth_user_id as string,
      fullName: adminRow.full_name as string,
      role: adminRow.role as AdminContext["role"],
    };
  }

  const renewedInvoices: string[] = [];
  for (const job of dueJobs as Array<{ id: string }>) {
    try {
      const res = await renewInvoiceJobForNextMonth(
        job.id,
        { status: "PENDING" },
        systemAdmin
      );
      renewedInvoices.push(res.new_invoice_number);
    } catch (e) {
      console.warn("processDueAutoRenewals.skip", job.id, e instanceof Error ? e.message : e);
    }
  }

  return { renewedCount: renewedInvoices.length, renewedInvoices };
}
