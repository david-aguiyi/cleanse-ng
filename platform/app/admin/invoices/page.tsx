import Link from "next/link";
import { redirect } from "next/navigation";
import { getAdminContext } from "@/auth/admin";
import { getAdminNavCounts } from "@/domain/admin/overview-service";
import { listInvoiceJobs } from "@/domain/job/invoice-job-service";
import { getServiceCategory, JOB_STATUSES } from "@/domain/job/pricing";
import AdminShell from "../_components/AdminShell";
import StatusBadge from "../_components/StatusBadge";
import { humanJobStatus, nairaAmount, shortDate } from "../format";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const JOB_FILTER_TABS: Array<{ id: string; label: string }> = [
  { id: "ALL", label: "All Invoices" },
  { id: "ACTIVE", label: "Active" },
  { id: "BALANCE_DUE", label: "50% Balance Due" },
  { id: "NEEDS_PRO", label: "Needs Pro" },
  { id: "PENDING", label: "Awaiting Payment" },
  { id: "PAUSED", label: "Paused" },
  { id: "ENDED", label: "Completed" },
  { id: "TERMINATED", label: "Terminated" },
];

const SERVICE_TABS: Array<{ id: "ALL" | "ROUTINE" | "DEEP"; label: string }> = [
  { id: "ALL", label: "All Services" },
  { id: "ROUTINE", label: "Routine Cleaning" },
  { id: "DEEP", label: "Deep & Post-Construction" },
];

export default async function AdminInvoices({
  searchParams,
}: {
  searchParams: { status?: string; q?: string; service?: string };
}) {
  const admin = await getAdminContext();
  if (!admin) redirect("/admin/login?next=/admin/invoices");

  const rawFilter = String(searchParams.status ?? "ALL").toUpperCase();
  const rawService = String(searchParams.service ?? "ALL").toUpperCase();
  const serviceFilter: "ALL" | "ROUTINE" | "DEEP" =
    rawService === "ROUTINE" ? "ROUTINE" : rawService === "DEEP" ? "DEEP" : "ALL";
  const isCustomNeedsPro = rawFilter === "NEEDS_PRO";
  const isCustomBalanceDue = rawFilter === "BALANCE_DUE";
  const dbStatusFilter =
    !isCustomNeedsPro &&
    !isCustomBalanceDue &&
    (JOB_STATUSES as readonly string[]).includes(rawFilter)
      ? rawFilter
      : isCustomNeedsPro
        ? "ACTIVE"
        : undefined;

  const search = searchParams.q || undefined;
  const [{ schemaReady, jobs }, navCounts] = await Promise.all([
    listInvoiceJobs({
      status: dbStatusFilter,
      search,
    }),
    getAdminNavCounts(),
  ]);

  const statusFiltered = isCustomNeedsPro
    ? jobs.filter((j) => j.status === "ACTIVE" && j.cleaners.length === 0)
    : isCustomBalanceDue
      ? jobs.filter(
          (j) =>
            j.client_payment_status === "DEPOSIT_PAID" &&
            j.balance_due_naira > 0 &&
            j.status !== "TERMINATED"
        )
      : jobs;

  const visibleJobs =
    serviceFilter === "ALL"
      ? statusFiltered
      : statusFiltered.filter((j) => {
          const cat = getServiceCategory(j.service_name);
          return serviceFilter === "ROUTINE" ? cat === "ROUTINE" : cat === "DEEP_POST_CONSTRUCTION";
        });

  const activeCount = visibleJobs.filter((j) => j.status === "ACTIVE").length;
  const needsProCount = visibleJobs.filter((j) => j.status === "ACTIVE" && j.cleaners.length === 0).length;
  const scheduledTotal = visibleJobs.reduce(
    (s, j) => s + (j.status === "ACTIVE" ? j.visits_scheduled : 0),
    0
  );
  const totalUnpaidEarned = visibleJobs.reduce((s, j) => s + j.unpaid_earned_naira, 0);

  return (
    <AdminShell
      who={`${admin.fullName} · ${admin.role}`}
      active="invoices"
      navCounts={navCounts}
      breadcrumbs={[{ label: "Invoices" }]}
      title="Invoices"
      subtitle="All saved invoices, 50% deposit & balance tracking, assigned teams, and job economics."
      actions={
        <Link className="btn-primary" href="/admin/invoices/new" style={{ padding: "10px 18px" }}>
          + New Invoice / Job
        </Link>
      }
    >
      {!schemaReady && (
        <div className="notice error" style={{ marginBottom: 16 }}>
          Job syncing is not enabled in this environment yet. Ask the technical owner to enable it.
        </div>
      )}

      <div className="ops-kpi-grid">
        <div className="ops-kpi-card">
          <span className="ops-kpi-label">Active Plans</span>
          <span className="ops-kpi-value">{activeCount}</span>
          <span className="ops-kpi-sub">{visibleJobs.length} jobs in view</span>
        </div>

        <Link
          href="/admin/invoices?status=NEEDS_PRO"
          className={`ops-kpi-card ${needsProCount > 0 ? "is-warn" : ""}`}
        >
          <span className="ops-kpi-label">Active Without Pro</span>
          <span className="ops-kpi-value">{needsProCount}</span>
          <span className="ops-kpi-sub">
            {needsProCount > 0 ? "Tap to assign Cleanse Pros" : "All active jobs assigned"}
          </span>
        </Link>

        <div className="ops-kpi-card">
          <span className="ops-kpi-label">Upcoming Scheduled Visits</span>
          <span className="ops-kpi-value">{scheduledTotal}</span>
          <span className="ops-kpi-sub">Across active plans in view</span>
        </div>

        <Link href="/admin/payouts" className="ops-kpi-card">
          <span className="ops-kpi-label">Unpaid 70% Pool (Listed)</span>
          <span className="ops-kpi-value">{nairaAmount(totalUnpaidEarned)}</span>
          <span className="ops-kpi-sub">Open Payouts Desk →</span>
        </Link>
      </div>

      <div className="ops-chips">
        {JOB_FILTER_TABS.map((tab) => {
          const isCurrent = rawFilter === tab.id;
          const params = new URLSearchParams();
          if (tab.id !== "ALL") params.set("status", tab.id);
          if (serviceFilter !== "ALL") params.set("service", serviceFilter);
          if (search) params.set("q", search);
          const qs = params.toString();
          const href = qs ? `/admin/invoices?${qs}` : "/admin/invoices";
          return (
            <Link key={tab.id} href={href} prefetch={true} className={`ops-chip ${isCurrent ? "is-active" : ""}`}>
              <span>{tab.label}</span>
            </Link>
          );
        })}
      </div>

      <div className="ops-chips" style={{ marginTop: 8 }}>
        {SERVICE_TABS.map((st) => {
          const isCurrent = serviceFilter === st.id;
          const params = new URLSearchParams();
          if (rawFilter !== "ALL") params.set("status", rawFilter);
          if (st.id !== "ALL") params.set("service", st.id);
          if (search) params.set("q", search);
          const qs = params.toString();
          const href = qs ? `/admin/invoices?${qs}` : "/admin/invoices";
          return (
            <Link key={st.id} href={href} prefetch={true} className={`ops-chip ${isCurrent ? "is-active" : ""}`}>
              <span>{st.label}</span>
            </Link>
          );
        })}
      </div>

      <form className="filters" method="get">
        {rawFilter !== "ALL" && <input type="hidden" name="status" value={rawFilter} />}
        {serviceFilter !== "ALL" && <input type="hidden" name="service" value={serviceFilter} />}
        <input
          type="search"
          name="q"
          defaultValue={search ?? ""}
          placeholder="Search invoice #, client, phone, address…"
        />
        <button type="submit" className="btn-ghost">
          Search
        </button>
        {search && (
          <Link
            href={(() => {
              const params = new URLSearchParams();
              if (rawFilter !== "ALL") params.set("status", rawFilter);
              if (serviceFilter !== "ALL") params.set("service", serviceFilter);
              const qs = params.toString();
              return qs ? `/admin/invoices?${qs}` : "/admin/invoices";
            })()}
            className="btn-ghost"
            style={{ fontSize: 13 }}
          >
            Clear
          </Link>
        )}
      </form>

      <div className="board">
        <table>
          <thead>
            <tr>
              <th>Job &amp; Service</th>
              <th>Client &amp; Location</th>
              <th>Status &amp; Period</th>
              <th>Assigned Team</th>
              <th>Schedule &amp; Progress</th>
              <th>Economics &amp; 70% Cut</th>
            </tr>
          </thead>
          <tbody>
            {visibleJobs.length === 0 && (
              <tr>
                <td colSpan={6} style={{ textAlign: "center", padding: 36, color: "var(--mid-gray)" }}>
                  {search || rawFilter !== "ALL"
                    ? "No jobs match that filter."
                    : "No jobs yet. Save an invoice to create your first job automatically."}
                </td>
              </tr>
            )}
            {visibleJobs.map((j) => (
              <tr key={j.id}>
                <td>
                  <Link className="ref" href={`/admin/invoices/${j.invoice_id}`}>
                    {j.invoice_number}
                  </Link>
                  <div style={{ marginTop: 3 }}><Link href={`/admin/jobs/${j.id}`} style={{ fontSize: 11.5, fontWeight: 600, color: "var(--primary-purple)" }}>Manage Job →</Link></div>
                  <div style={{ fontWeight: 700, fontSize: 13, marginTop: 3 }}>
                    {j.service_name}
                  </div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {j.property_bedrooms}BR · {j.billing === "monthly" ? `${j.sessions_count} sessions/mo` : "One-off"}
                  </div>
                </td>
                <td>
                  <div style={{ fontWeight: 700, color: "var(--deep-purple)" }}>
                    {j.client_name || "Unnamed client"}
                  </div>
                  {j.client_phone && (
                    <div style={{ fontSize: 12.5, color: "var(--primary-purple)", fontWeight: 600 }}>
                      {j.client_phone}
                    </div>
                  )}
                  <div className="muted" style={{ fontSize: 12 }}>
                    {[j.client_address, j.client_area].filter(Boolean).join(" · ") || "—"}
                  </div>
                </td>
                <td>
                  <StatusBadge status={humanJobStatus(j.status)} />
                  <div style={{ marginTop: 5 }}>
                    {j.client_payment_status === "DEPOSIT_PAID" ? (
                      <span className="ops-status tone-amber" style={{ fontSize: 11 }}>
                        {j.deposit_pct}% Paid · Bal {nairaAmount(j.balance_due_naira)}
                      </span>
                    ) : j.client_payment_status === "FULLY_PAID" ? (
                      <span className="ops-status tone-green" style={{ fontSize: 11 }}>
                        100% Paid
                      </span>
                    ) : (
                      <span className="ops-status tone-red" style={{ fontSize: 11 }}>
                        Unpaid (0%)
                      </span>
                    )}
                  </div>
                  {j.suggested_end && (
                    <div style={{ marginTop: 5 }}>
                      <span className="ops-status tone-amber" style={{ fontSize: 11 }}>
                        Dates ended — Mark Completed
                      </span>
                    </div>
                  )}
                  {j.contract_start && (
                    <div className="muted" style={{ fontSize: 11.5, marginTop: 4 }}>
                      {shortDate(j.contract_start)}
                      {j.contract_end && j.contract_end !== j.contract_start
                        ? ` – ${shortDate(j.contract_end)}`
                        : ""}
                    </div>
                  )}
                </td>
                <td>
                  {j.cleaners.length === 0 ? (
                    <span className="ops-status tone-red" style={{ fontSize: 11 }}>
                      Needs Pro
                    </span>
                  ) : (
                    <div style={{ display: "grid", gap: 4 }}>
                      {j.cleaners.map((c) => (
                        <div key={c.cleaner_id} style={{ fontSize: 13 }}>
                          <strong>{c.full_name}</strong>
                          {c.is_external && (
                            <span
                              style={{
                                marginLeft: 5,
                                padding: "1px 6px",
                                borderRadius: 999,
                                fontSize: 10.5,
                                fontWeight: 700,
                                background: "#FEF3C7",
                                color: "#92400E",
                              }}
                            >
                              Outside
                            </span>
                          )}{" "}
                          <span className="muted" style={{ fontSize: 11.5 }}>
                            ({nairaAmount(c.per_clean_share_naira)}/clean)
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </td>
                <td>
                  <div style={{ fontWeight: 700, fontSize: 13 }}>
                    {j.visits_served} / {j.visits_total} served
                  </div>
                  {j.next_visit ? (
                    <div style={{ fontSize: 12.5, color: "#065f46", fontWeight: 600, marginTop: 2 }}>
                      Next: {shortDate(j.next_visit.visit_date)} · {j.next_visit.slot}
                    </div>
                  ) : (
                    <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                      No upcoming visits
                    </div>
                  )}
                </td>
                <td>
                  <div style={{ fontSize: 13 }}>
                    <strong>{nairaAmount(j.price_per_clean_naira)}</strong> / clean
                  </div>
                  <div className="muted" style={{ fontSize: 11.5 }}>
                    Supplies: -{nairaAmount(j.supplies_per_visit_naira)} · Inv {nairaAmount(j.invoice_total_naira)}
                  </div>
                  <div style={{ fontSize: 12.5, fontWeight: 700, color: "var(--primary-purple)", marginTop: 2 }}>
                    Worker pool: {nairaAmount(j.cleaner_pool_per_clean_naira)}/clean
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </AdminShell>
  );
}
