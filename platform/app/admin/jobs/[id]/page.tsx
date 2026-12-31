import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { getAdminContext } from "@/auth/admin";
import { getAdminNavCounts } from "@/domain/admin/overview-service";
import { getInvoiceJob } from "@/domain/job/invoice-job-service";
import { AppError } from "@/http/errors";
import AdminShell from "../../_components/AdminShell";
import StatusBadge from "../../_components/StatusBadge";
import { humanJobStatus, nairaAmount, shortDate } from "../../format";
import ManageInvoiceJob from "./ManageInvoiceJob";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function AdminJobDetailPage({ params }: { params: { id: string } }) {
  const admin = await getAdminContext();
  if (!admin) redirect(`/admin/login?next=/admin/jobs/${params.id}`);

  let data;
  let navCounts;
  try {
    [data, navCounts] = await Promise.all([
      getInvoiceJob(params.id),
      getAdminNavCounts(),
    ]);
  } catch (err) {
    if (err instanceof AppError && err.code === "NOT_FOUND") notFound();
    throw err;
  }

  const { job, cleaners, visits, selectable_cleaners } = data;
  const servedCount = visits.filter((v) => v.status === "SERVED").length;
  const nextScheduledVisit = visits.find((v) => v.status === "SCHEDULED");

  let bannerTone: "red" | "amber" | "green" | "purple" = "purple";
  let bannerTitle = "Plan Status";
  let bannerDesc = "Review assigned Cleanse Pros and mark each visit Served on cleaning day.";

  if (job.status === "PENDING") {
    bannerTone = "amber";
    bannerTitle = "Next Action: Confirm Payment & Activate Plan";
    bannerDesc =
      "This quote/invoice is currently Awaiting Payment. Change status to Active below once the client transfers.";
  } else if (job.status === "ACTIVE" && cleaners.length === 0) {
    bannerTone = "red";
    bannerTitle = "Next Action: Assign 1–2 Cleanse Pros";
    bannerDesc =
      "No Cleanse Pro is assigned yet. Select up to 2 onboarded Pros below so the job shows up on their /pro portal.";
  } else if (job.suggested_end) {
    bannerTone = "amber";
    bannerTitle = "Next Action: Contract Dates Finished";
    bannerDesc = `End date was ${shortDate(job.contract_end)}. Mark this job Completed below or edit/renew the invoice.`;
  } else if (job.status === "ACTIVE" && nextScheduledVisit) {
    bannerTone = "green";
    bannerTitle = `Active Plan · ${cleaners.length} Pro${cleaners.length > 1 ? "s" : ""} Assigned`;
    bannerDesc = `Next scheduled clean: ${shortDate(nextScheduledVisit.visit_date)} (${nextScheduledVisit.slot}). Mark Served after completion.`;
  } else {
    bannerTone = "purple";
    bannerTitle = `${humanJobStatus(job.status).label} · ${servedCount} of ${visits.length} visits served`;
    bannerDesc = "You can adjust status, team, or review completed earnings below.";
  }

  return (
    <AdminShell
      who={`${admin.fullName} · ${admin.role}`}
      active="jobs"
      navCounts={navCounts}
      breadcrumbs={[
        { label: "Jobs & Visits", href: "/admin/jobs" },
        { label: `${job.invoice_number} · ${job.client_name || "Client Job"}` },
      ]}
      title={`${job.invoice_number} · ${job.client_name || "Client Job"}`}
      subtitle={`${job.service_name} · ${job.property_bedrooms} Bedrooms · ${
        job.billing === "monthly"
          ? `${job.sessions_count} sessions/mo (${job.frequency ?? "Monthly"})`
          : "One-off visit"
      }`}
      actions={
        <>
          <StatusBadge status={humanJobStatus(job.status)} />
          <Link className="ops-quick-btn" href="/admin/payouts">
            Payouts Desk
          </Link>
          <Link className="ops-quick-btn is-primary" href={`/admin/invoices/${job.invoice_id}`}>
            Edit Invoice / PDF →
          </Link>
        </>
      }
    >
      <div className={`ops-action-banner tone-${bannerTone}`}>
        <div>
          <div className="ops-action-title">{bannerTitle}</div>
          <div className="ops-action-desc">{bannerDesc}</div>
        </div>
        <div className="ops-action-ctas">
          <Link className="ops-quick-btn" href={`/admin/invoices/${job.invoice_id}`}>
            Open Linked Invoice →
          </Link>
        </div>
      </div>

      <div className="detail-grid" style={{ marginBottom: 20 }}>
        <div className="card">
          <h3>Client &amp; Contract Details (Operator Only)</h3>
          <div className="kv">
            <span className="k">Client</span>
            <span>{job.client_name || "—"}</span>
          </div>
          <div className="kv">
            <span className="k">Client Phone</span>
            <strong>{job.client_phone || "Not entered on invoice"}</strong>
          </div>
          <div className="kv">
            <span className="k">Address</span>
            <span style={{ textAlign: "right" }}>
              {[job.client_address, job.client_area].filter(Boolean).join(" · ") || "—"}
            </span>
          </div>
          <div className="kv">
            <span className="k">Contract Dates</span>
            <span>
              {shortDate(job.contract_start)}
              {job.contract_end && job.contract_end !== job.contract_start
                ? ` → ${shortDate(job.contract_end)}`
                : ""}
            </span>
          </div>
          <div className="kv">
            <span className="k">Materials / Equipment</span>
            <span>
              Materials: {job.materials_by === "client" ? "Client" : "Cleanse.ng"} · Equipment:{" "}
              {job.equipment_by === "cleanse" ? "Cleanse.ng" : "Client"}
            </span>
          </div>
          {job.status_reason && (
            <div className="kv">
              <span className="k">Status Note</span>
              <span style={{ textAlign: "right" }}>{job.status_reason}</span>
            </div>
          )}
        </div>

        <div className="card">
          <h3>Economics, Supplies &amp; Margin</h3>
          <div className="kv">
            <span className="k">Contract Invoice Total ({job.sessions_count} cleans)</span>
            <strong>{nairaAmount(job.invoice_total_naira)}</strong>
          </div>
          <div className="kv">
            <span className="k">Paid Monies Collected</span>
            <span>
              {job.client_payment_status === "FULLY_PAID" ? (
                <span className="ops-status tone-green">100% Paid ({nairaAmount(job.amount_paid_naira)})</span>
              ) : job.client_payment_status === "DEPOSIT_PAID" ? (
                <span className="ops-status tone-amber">
                  {job.deposit_pct}% Paid ({nairaAmount(job.amount_paid_naira)})
                </span>
              ) : (
                <span className="ops-status tone-red">Unpaid (₦0 collected)</span>
              )}
            </span>
          </div>
          <div className="kv">
            <span className="k">To Be Balanced</span>
            <span>
              {job.status === "TERMINATED" ? (
                <span className="muted" style={{ fontWeight: 600 }}>
                  ₦0
                  {job.waived_balance_naira > 0
                    ? ` · ${nairaAmount(job.waived_balance_naira)} unserved waived on termination`
                    : " (Terminated)"}
                </span>
              ) : job.balance_due_naira > 0 ? (
                <strong style={{ color: "#92400E" }}>{nairaAmount(job.balance_due_naira)}</strong>
              ) : (
                <span style={{ color: "#065f46", fontWeight: 600 }}>₦0 (Cleared)</span>
              )}
            </span>
          </div>
          <div className="kv">
            <span className="k">Price per clean</span>
            <strong>{nairaAmount(job.price_per_clean_naira)}</strong>
          </div>
          <div className="kv">
            <span className="k">Supplies Deduction</span>
            <span style={{ color: "var(--mid-gray)", fontWeight: 600 }}>
              ₦0 (Pooled in Supplies Ledger)
            </span>
          </div>
          <div className="kv">
            <span className="k">{job.uses_custom_pay ? "Worker Pay (Custom)" : "70% Cleaner Cut"}</span>
            <strong style={{ color: "var(--primary-purple)" }}>
              {nairaAmount(job.cleaner_pool_per_clean_naira)} / clean
            </strong>
          </div>
          <div className="kv">
            <span className="k">Cleaner Cut (on Paid / Served)</span>
            <strong>{nairaAmount(job.margin.cleanerPayoutNaira)}</strong>
          </div>
          <div className="kv">
            <span className="k">Transport Support (Optional)</span>
            <span
              style={{
                color: job.transport_support_naira > 0 ? "#92400e" : "var(--mid-gray)",
                fontWeight: 600,
              }}
            >
              {job.transport_support_naira > 0
                ? `-${nairaAmount(job.transport_support_naira)} (Cleanse covers)`
                : "None (₦0)"}
            </span>
          </div>
          <div className="kv">
            <span className="k">Cleanse Contribution (on Paid)</span>
            <strong style={{ color: job.margin.netProfitNaira >= 0 ? "#065f46" : "#991b1b" }}>
              {nairaAmount(job.margin.netProfitNaira)} ({job.margin.profitMarginPct}%)
            </strong>
          </div>
          <div className="kv">
            <span className="k">Visits Served So Far</span>
            <strong>
              {servedCount} of {visits.length} scheduled
            </strong>
          </div>
        </div>
      </div>

      <ManageInvoiceJob
        jobId={job.id}
        status={job.status}
        billing={String(job.billing || "monthly")}
        autoRenew={Boolean(job.auto_renew)}
        renewedFromJobId={(job.renewed_from_job_id as string | null) ?? null}
        renewedToJobId={(job.renewed_to_job_id as string | null) ?? null}
        serviceName={String(job.service_name || "")}
        sessionsCount={Math.max(1, Number(job.sessions_count || 1))}
        invoiceTotalNaira={Number(job.invoice_total_naira || 0)}
        clientPaymentStatus={job.client_payment_status}
        depositPct={Number(job.deposit_pct || 50)}
        amountPaidNaira={Number(job.amount_paid_naira || 0)}
        balanceDueNaira={Number(job.balance_due_naira || 0)}
        waivedBalanceNaira={Number(job.waived_balance_naira || 0)}
        propertyBedrooms={Math.max(1, Number(job.property_bedrooms || 1))}
        suppliesIsFixed={Boolean(job.supplies_is_fixed)}
        suppliesActualTotalNaira={job.supplies_actual_total_naira ?? null}
        suppliesPerVisitNaira={Number(job.supplies_per_visit_naira || 0)}
        suppliesNotes={job.supplies_notes ?? null}
        transportSupportEnabled={Boolean(job.transport_support_enabled)}
        transportSupportNaira={Number(job.transport_support_naira || 0)}
        transportSupportNote={(job.transport_support_note as string | null) ?? null}
        cleanerPoolPerClean={Number(job.cleaner_pool_per_clean_naira || 0)}
        assignedCleaners={cleaners}
        selectableCleaners={selectable_cleaners}
        visits={visits}
      />
    </AdminShell>
  );
}
