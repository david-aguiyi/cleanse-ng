import Link from "next/link";
import { redirect } from "next/navigation";
import { getAdminContext } from "@/auth/admin";
import { getAdminNavCounts } from "@/domain/admin/overview-service";
import { listInvoices } from "@/domain/invoice/invoice-service";
import { listInvoiceJobs, type AdminJobListItem } from "@/domain/job/invoice-job-service";
import {
  classifyVisitTimelineGroup,
  compareActiveTimelineItems,
  computeClientPaymentBreakdown,
  type ClientPaymentBreakdown,
  type TimelineGroupKey,
} from "@/domain/job/pricing";
import {
  expandInvoiceVisits,
  lagosTodayIso,
  summariseInvoiceSchedule,
} from "@/domain/invoice/schedule";
import { humanJobStatus, lagos, nairaAmount, shortDate } from "../format";
import AdminShell from "../_components/AdminShell";
import StatusBadge from "../_components/StatusBadge";
import InvoicePaymentButton from "./InvoicePaymentButton";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FILTER_TABS = [
  { id: "timeline", label: "Active Serving Timeline" },
  { id: "balance_due", label: "50% Balance Due" },
  { id: "pending", label: "Awaiting Deposit" },
  { id: "ended", label: "Completed" },
  { id: "all", label: "All Invoices" },
] as const;

type FilterId = (typeof FILTER_TABS)[number]["id"];

const TIMELINE_GROUPS: Array<{
  key: TimelineGroupKey;
  title: string;
  subtitle: string;
  badgeTone: "green" | "purple" | "amber" | "neutral";
}> = [
  {
    key: "TODAY",
    title: "Serving Today",
    subtitle: "Clients on today's schedule (morning 8am – 12pm first, then 1pm – 5pm)",
    badgeTone: "green",
  },
  {
    key: "TOMORROW",
    title: "Serving Tomorrow",
    subtitle: "Coming up next on tomorrow's schedule",
    badgeTone: "purple",
  },
  {
    key: "THIS_WEEK",
    title: "This Week (Next 7 Days)",
    subtitle: "Active plans with a scheduled clean later this week",
    badgeTone: "purple",
  },
  {
    key: "UPCOMING",
    title: "Upcoming Scheduled",
    subtitle: "Active plans scheduled beyond the next 7 days",
    badgeTone: "neutral",
  },
  {
    key: "NEEDS_SCHEDULE",
    title: "Active — Needs Next Date / Wrap-Up",
    subtitle: "Active invoices with no future visit date left on the calendar",
    badgeTone: "amber",
  },
];

function deriveLifecycleBucket(
  jobStatus: string | null,
  start?: string,
  end?: string,
  today?: string
): "active" | "pending" | "ended" {
  if (jobStatus === "PENDING") return "pending";
  if (jobStatus === "ENDED" || jobStatus === "TERMINATED") return "ended";
  if (jobStatus === "ACTIVE" || jobStatus === "PAUSED") return "active";
  if (end && today && end < today) return "ended";
  if (start && today && start >= today) return "active";
  return "active";
}

function formatWeekdayShortDate(iso: string | null | undefined, todayIso: string): string {
  if (!iso) return "No date set";
  if (iso === todayIso) return "Today";
  const dt = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return shortDate(iso);
  return new Intl.DateTimeFormat("en-NG", {
    timeZone: "Africa/Lagos",
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(dt);
}

interface EnrichedInvoiceItem {
  inv: Record<string, any>;
  data: Record<string, any>;
  job: AdminJobListItem | null;
  rawJobStatus: string;
  bucket: "active" | "pending" | "ended";
  payment: ClientPaymentBreakdown;
  nextVisit: { visit_date: string; slot: string } | null;
  timelineGroup: TimelineGroupKey;
  serviceName: string;
  bedrooms: number;
  billing: string;
  visitsServed: number;
  visitsTotal: number;
}

function renderTimelineCard(item: EnrichedInvoiceItem, today: string) {
  const { inv, data, job, rawJobStatus, payment, nextVisit } = item;
  const cleaners = job?.cleaners ?? [];
  const clientLabel = inv.client_name || data.client || inv.client_address || "Unnamed client";
  const locationLabel = [data.addr || inv.client_address, data.area].filter(Boolean).join(" · ");
  const isToday = nextVisit?.visit_date === today;

  return (
    <div
      key={inv.id}
      className="card"
      style={{
        padding: "16px 18px",
        borderColor: isToday ? "#3A1D6D" : undefined,
        borderWidth: isToday ? 2 : 1,
      }}
    >
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          gap: 16,
          alignItems: "center",
        }}
      >
        {/* Column 1: Next visit + Client */}
        <div style={{ minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 6 }}>
            {nextVisit ? (
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  padding: "4px 10px",
                  borderRadius: 999,
                  fontSize: 12,
                  fontWeight: 700,
                  background: isToday ? "#1A0D33" : "#F3EFFB",
                  color: isToday ? "#7CFC00" : "#3A1D6D",
                }}
              >
                {formatWeekdayShortDate(nextVisit.visit_date, today)} · {nextVisit.slot}
              </span>
            ) : (
              <span className="ops-status tone-amber" style={{ fontSize: 11.5 }}>
                {job?.suggested_end ? "Contract dates finished" : "No upcoming visit date"}
              </span>
            )}
            <Link className="ref" href={`/admin/invoices/${inv.id}`} style={{ fontSize: 12.5 }}>
              {inv.invoice_number}
            </Link>
            {rawJobStatus === "PAUSED" && <StatusBadge status={humanJobStatus(rawJobStatus)} />}
          </div>

          <div
            style={{
              fontWeight: 800,
              fontSize: 16,
              color: "var(--deep-purple)",
              lineHeight: 1.25,
            }}
          >
            {clientLabel}
          </div>
          {locationLabel && (
            <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
              {locationLabel}
            </div>
          )}
        </div>

        {/* Column 2: Service, Progress & Active Servants */}
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 13.5, color: "#1A0D33" }}>
            {item.serviceName} · {item.bedrooms}BR
          </div>
          <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
            {item.billing === "monthly" ? "Routine plan" : "One-off"} ·{" "}
            <strong>
              {item.visitsServed} of {item.visitsTotal}
            </strong>{" "}
            {item.visitsTotal === 1 ? "visit" : "visits"} served
          </div>

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 8 }}>
            {cleaners.length === 0 ? (
              <span className="ops-status tone-red" style={{ fontSize: 11 }}>
                Needs Cleaner Assigned
              </span>
            ) : (
              cleaners.map((c) => (
                <span
                  key={c.cleaner_id}
                  className="pill neutral"
                  style={{
                    fontSize: 11.5,
                    background: c.is_external ? "#FEF3C7" : "#F3EFFB",
                    color: c.is_external ? "#92400E" : "#1A0D33",
                    fontWeight: 600,
                  }}
                >
                  {c.full_name}
                  {c.is_external ? " · Outside" : ""}
                </span>
              ))
            )}
          </div>
        </div>

        {/* Column 3: Payment Breakdown & Quick Actions */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "flex-end",
            gap: 8,
            textAlign: "right",
          }}
        >
          {payment.paymentStatus === "DEPOSIT_PAID" ? (
            <div>
              <span className="ops-status tone-amber" style={{ fontSize: 11.5 }}>
                {payment.depositPct}% Paid: {nairaAmount(payment.amountPaidNaira)}
              </span>
              <div
                style={{
                  fontSize: 13,
                  fontWeight: 800,
                  color: "#92400E",
                  marginTop: 4,
                }}
              >
                Request Balance: {nairaAmount(payment.balanceDueNaira)}
              </div>
              <div className="muted" style={{ fontSize: 11.5 }}>
                of {nairaAmount(payment.totalNaira)} total
              </div>
            </div>
          ) : payment.paymentStatus === "FULLY_PAID" ? (
            <div>
              <span className="ops-status tone-green" style={{ fontSize: 11.5 }}>
                100% Paid · {nairaAmount(payment.totalNaira)}
              </span>
            </div>
          ) : (
            <div>
              <span className="ops-status tone-red" style={{ fontSize: 11.5 }}>
                Unpaid · Request {nairaAmount(payment.totalNaira)}
              </span>
            </div>
          )}

          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
            {payment.paymentStatus === "DEPOSIT_PAID" && (
              <InvoicePaymentButton
                invoiceId={inv.id}
                targetStatus="FULLY_PAID"
                label="Mark 100% Paid"
                primary
              />
            )}
            {payment.paymentStatus === "UNPAID" && (
              <>
                <InvoicePaymentButton
                  invoiceId={inv.id}
                  targetStatus="DEPOSIT_PAID"
                  label="Mark 50% Paid"
                />
                <InvoicePaymentButton
                  invoiceId={inv.id}
                  targetStatus="FULLY_PAID"
                  label="Mark 100% Paid"
                />
              </>
            )}
            {job && (
              <Link
                href={`/admin/jobs/${job.id}`}
                className="ops-quick-btn"
                style={{ padding: "5px 11px", fontSize: 12 }}
              >
                Manage Job →
              </Link>
            )}
            <Link
              href={`/admin/invoices/${inv.id}`}
              className="ops-quick-btn"
              style={{ padding: "5px 11px", fontSize: 12 }}
            >
              Invoice / PDF
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

export default async function AdminInvoices({
  searchParams,
}: {
  searchParams: { q?: string; filter?: string };
}) {
  const admin = await getAdminContext();
  if (!admin) redirect("/admin/login?next=/admin/invoices");

  const filter = (FILTER_TABS.some((t) => t.id === searchParams.filter)
    ? searchParams.filter
    : "timeline") as FilterId;

  const [invoices, jobsResult, navCounts] = await Promise.all([
    listInvoices(searchParams.q),
    listInvoiceJobs(),
    getAdminNavCounts(),
  ]);
  const today = lagosTodayIso();

  const jobMap = new Map<string, AdminJobListItem>();
  for (const j of jobsResult.jobs) {
    jobMap.set(j.invoice_id, j);
  }

  const enriched: EnrichedInvoiceItem[] = invoices.map((inv: Record<string, any>) => {
    const data = (inv.data || {}) as Record<string, any>;
    const job = jobMap.get(inv.id) ?? null;
    const rawJobStatus =
      job?.status ?? (typeof data.jobStatus === "string" ? data.jobStatus : "ACTIVE");
    const bucket = deriveLifecycleBucket(rawJobStatus, data.startDate, data.endDate, today);

    const payment: ClientPaymentBreakdown = job
      ? {
          paymentStatus: job.client_payment_status,
          depositPct: job.deposit_pct,
          totalNaira: job.invoice_total_naira,
          amountPaidNaira: job.amount_paid_naira,
          balanceDueNaira: job.balance_due_naira,
          paidPct:
            job.client_payment_status === "FULLY_PAID"
              ? 100
              : job.client_payment_status === "UNPAID"
                ? 0
                : job.deposit_pct,
        }
      : computeClientPaymentBreakdown({
          totalNaira: Number(inv.total_naira || 0),
          rawDepositPct: data.dep,
          paymentStatus: data.clientPaymentStatus,
          jobStatus: rawJobStatus,
        });

    let nextVisit: { visit_date: string; slot: string } | null = job?.next_visit ?? null;
    const expanded = job ? [] : expandInvoiceVisits(data, { includeUnreserved: true });
    if (!job && expanded.length > 0) {
      const upcoming = expanded.find((v) => v.date >= today);
      if (upcoming) nextVisit = { visit_date: upcoming.date, slot: upcoming.slot };
    }

    const serviceName =
      job?.service_name ??
      (data.svc === "Custom"
        ? String(data.svcCustom || "Custom Cleaning")
        : String(data.svc || "Cleaning Service"));

    return {
      inv,
      data,
      job,
      rawJobStatus,
      bucket,
      payment,
      nextVisit,
      timelineGroup: classifyVisitTimelineGroup(nextVisit?.visit_date, today),
      serviceName,
      bedrooms: job?.property_bedrooms ?? Math.max(1, Number(data.beds || 1)),
      billing: job?.billing ?? String(data.billing || "monthly"),
      visitsServed: job?.visits_served ?? 0,
      visitsTotal:
        job?.visits_total ??
        (expanded.length > 0 ? expanded.length : Math.max(1, Number(data.sessions || 1))),
    };
  });

  const activeItems = enriched
    .filter((e) => e.bucket === "active")
    .sort((a, b) =>
      compareActiveTimelineItems(
        {
          nextVisitDate: a.nextVisit?.visit_date,
          nextVisitSlot: a.nextVisit?.slot,
          clientName: a.inv.client_name || a.data.client,
          invoiceNumber: a.inv.invoice_number,
        },
        {
          nextVisitDate: b.nextVisit?.visit_date,
          nextVisitSlot: b.nextVisit?.slot,
          clientName: b.inv.client_name || b.data.client,
          invoiceNumber: b.inv.invoice_number,
        },
        today
      )
    );

  const balanceDueItems = enriched
    .filter(
      (e) =>
        e.payment.paymentStatus === "DEPOSIT_PAID" &&
        e.payment.balanceDueNaira > 0 &&
        e.rawJobStatus !== "TERMINATED"
    )
    .sort((a, b) =>
      compareActiveTimelineItems(
        {
          nextVisitDate: a.nextVisit?.visit_date,
          nextVisitSlot: a.nextVisit?.slot,
          clientName: a.inv.client_name || a.data.client,
          invoiceNumber: a.inv.invoice_number,
        },
        {
          nextVisitDate: b.nextVisit?.visit_date,
          nextVisitSlot: b.nextVisit?.slot,
          clientName: b.inv.client_name || b.data.client,
          invoiceNumber: b.inv.invoice_number,
        },
        today
      )
    );

  const counts: Record<FilterId, number> = {
    timeline: activeItems.length,
    balance_due: balanceDueItems.length,
    pending: enriched.filter((e) => e.bucket === "pending").length,
    ended: enriched.filter((e) => e.bucket === "ended").length,
    all: enriched.length,
  };

  const todayAndTomorrowCount = activeItems.filter(
    (e) => e.timelineGroup === "TODAY" || e.timelineGroup === "TOMORROW"
  ).length;
  const totalBalanceToRequest = balanceDueItems.reduce(
    (sum, e) => sum + e.payment.balanceDueNaira,
    0
  );
  const totalDepositCollectedOnPartial = balanceDueItems.reduce(
    (sum, e) => sum + e.payment.amountPaidNaira,
    0
  );

  const tableItems =
    filter === "pending"
      ? enriched.filter((e) => e.bucket === "pending")
      : filter === "ended"
        ? enriched.filter((e) => e.bucket === "ended")
        : enriched;

  return (
    <AdminShell
      who={`${admin.fullName} · ${admin.role}`}
      active="invoices"
      navCounts={navCounts}
      breadcrumbs={[{ label: "Invoices" }]}
      title="Serving Timeline &amp; Invoices"
      subtitle="See who you are serving right now in chronological order, track 50% deposits & remaining balances to request, and open customer PDFs."
      actions={
        <Link className="btn-primary" href="/admin/invoices/new" style={{ padding: "10px 18px" }}>
          + New Invoice
        </Link>
      }
    >
      <div className="ops-kpi-grid">
        <Link href="/admin/invoices" className="ops-kpi-card">
          <span className="ops-kpi-label">Active Serving Plans</span>
          <span className="ops-kpi-value">{counts.timeline}</span>
          <span className="ops-kpi-sub">Ordered by who comes next</span>
        </Link>

        <Link href="/admin/invoices" className="ops-kpi-card">
          <span className="ops-kpi-label">Serving Today &amp; Tomorrow</span>
          <span className="ops-kpi-value">{todayAndTomorrowCount}</span>
          <span className="ops-kpi-sub">Immediate upcoming cleans</span>
        </Link>

        <Link
          href="/admin/invoices?filter=balance_due"
          className={`ops-kpi-card ${counts.balance_due > 0 ? "is-warn" : ""}`}
        >
          <span className="ops-kpi-label">50% Balance to Request</span>
          <span className="ops-kpi-value">{nairaAmount(totalBalanceToRequest)}</span>
          <span className="ops-kpi-sub">
            {counts.balance_due > 0
              ? `${counts.balance_due} partial-payment ${counts.balance_due === 1 ? "client" : "clients"}`
              : "No 50% balances pending"}
          </span>
        </Link>

        <Link href="/admin/invoices?filter=pending" className="ops-kpi-card">
          <span className="ops-kpi-label">Awaiting Deposit</span>
          <span className="ops-kpi-value">{counts.pending}</span>
          <span className="ops-kpi-sub">Quotes not yet activated</span>
        </Link>
      </div>

      <div className="ops-chips">
        {FILTER_TABS.map((tab) => {
          const href =
            tab.id === "timeline"
              ? searchParams.q
                ? `/admin/invoices?q=${encodeURIComponent(searchParams.q)}`
                : "/admin/invoices"
              : `/admin/invoices?filter=${tab.id}${searchParams.q ? `&q=${encodeURIComponent(searchParams.q)}` : ""}`;
          return (
            <Link
              key={tab.id}
              href={href}
              prefetch={true}
              className={`ops-chip ${filter === tab.id ? "is-active" : ""}`}
            >
              <span>{tab.label}</span>
              <span className="ops-chip-count">{counts[tab.id]}</span>
            </Link>
          );
        })}
      </div>

      <form className="filters" method="get">
        {filter !== "timeline" && <input type="hidden" name="filter" value={filter} />}
        <input
          name="q"
          placeholder="Search invoice #, client, or address…"
          defaultValue={searchParams.q ?? ""}
        />
        <button type="submit" className="btn-ghost">
          Search
        </button>
        {searchParams.q && (
          <Link
            href={filter !== "timeline" ? `/admin/invoices?filter=${filter}` : "/admin/invoices"}
            className="btn-ghost"
            style={{ fontSize: 13 }}
          >
            Clear
          </Link>
        )}
      </form>

      {filter === "timeline" && (
        <div style={{ display: "grid", gap: 22 }}>
          {activeItems.length === 0 ? (
            <div className="card" style={{ padding: 32, textAlign: "center", color: "var(--mid-gray)" }}>
              {searchParams.q
                ? "No active serving plans match your search."
                : "No active plans right now. Click + New Invoice to schedule a clean or check All Invoices."}
            </div>
          ) : (
            TIMELINE_GROUPS.map((grp) => {
              const groupRows = activeItems.filter((item) => item.timelineGroup === grp.key);
              if (groupRows.length === 0) return null;
              return (
                <section key={grp.key} style={{ display: "grid", gap: 10 }}>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 10,
                      flexWrap: "wrap",
                    }}
                  >
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <h2 style={{ margin: 0, fontSize: 16, color: "#1A0D33" }}>{grp.title}</h2>
                        <span className={`ops-status tone-${grp.badgeTone}`}>
                          {groupRows.length} {groupRows.length === 1 ? "client" : "clients"}
                        </span>
                      </div>
                      <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                        {grp.subtitle}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: "grid", gap: 10 }}>
                    {groupRows.map((item) => renderTimelineCard(item, today))}
                  </div>
                </section>
              );
            })
          )}
        </div>
      )}

      {filter === "balance_due" && (
        <div style={{ display: "grid", gap: 14 }}>
          <div className="ops-action-banner tone-amber" style={{ marginBottom: 4 }}>
            <div>
              <div className="ops-action-title">
                50% Deposit Paid · {nairaAmount(totalBalanceToRequest)} Remaining to Request
              </div>
              <div className="ops-action-desc">
                {balanceDueItems.length === 0
                  ? "Every active and completed client has paid 100% — nothing left to request."
                  : `${nairaAmount(totalDepositCollectedOnPartial)} collected so far across ${balanceDueItems.length} ${
                      balanceDueItems.length === 1 ? "invoice" : "invoices"
                    }. Once a client transfers their second half, click Mark 100% Paid.`}
              </div>
            </div>
          </div>

          {balanceDueItems.length === 0 ? (
            <div className="card" style={{ padding: 32, textAlign: "center", color: "var(--mid-gray)" }}>
              No partial-payment balances awaiting final collection.
            </div>
          ) : (
            balanceDueItems.map((item) => renderTimelineCard(item, today))
          )}
        </div>
      )}

      {(filter === "pending" || filter === "ended" || filter === "all") && (
        <div className="board">
          <table>
            <thead>
              <tr>
                <th>Invoice &amp; Created</th>
                <th>Client</th>
                <th>Status &amp; Dates</th>
                <th>Serving Schedule &amp; Team</th>
                <th>Payment Tracking</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {tableItems.length === 0 && (
                <tr>
                  <td colSpan={6} style={{ textAlign: "center", padding: 36, color: "var(--mid-gray)" }}>
                    {searchParams.q || filter !== "all"
                      ? "No invoices match your filter."
                      : "No saved invoices yet. Click + New Invoice to create the first one."}
                  </td>
                </tr>
              )}
              {tableItems.map(({ inv, data, job, rawJobStatus, payment }) => {
                const start = data.startDate as string | undefined;
                const end = data.endDate as string | undefined;
                const isSingleDay = !end || start === end;
                const sched = summariseInvoiceSchedule(data);
                const jobStatusMeta = humanJobStatus(rawJobStatus);
                const cleaners = job?.cleaners ?? [];

                return (
                  <tr key={inv.id}>
                    <td>
                      <Link className="ref" href={`/admin/invoices/${inv.id}`}>
                        {inv.invoice_number}
                      </Link>
                      <div className="muted" style={{ fontSize: 12, marginTop: 3 }}>
                        {lagos(inv.created_at)}
                        {inv.creator?.full_name ? ` · ${inv.creator.full_name}` : ""}
                      </div>
                    </td>
                    <td>
                      <div style={{ fontWeight: 700, color: "var(--deep-purple)" }}>
                        {inv.client_name || inv.client_address || "—"}
                      </div>
                      {inv.client_name && inv.client_address && (
                        <div className="muted" style={{ fontSize: 12 }}>
                          {inv.client_address}
                        </div>
                      )}
                    </td>
                    <td>
                      <StatusBadge status={jobStatusMeta} />
                      {start && (
                        <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                          {shortDate(start)}
                          {!isSingleDay && ` – ${shortDate(end)}`}
                        </div>
                      )}
                    </td>
                    <td>
                      {sched.slotLabel ? (
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 13 }}>
                            {sched.daysLabel ? `${sched.daysLabel} · ` : ""}
                            {sched.slotLabel}
                          </div>
                          <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
                            {job
                              ? `${job.visits_served}/${job.visits_total} visits served`
                              : `${sched.visitCount} ${sched.visitCount === 1 ? "visit" : "visits"}`}
                          </div>
                        </div>
                      ) : (
                        <span className="muted" style={{ fontSize: 12 }}>No time slot set</span>
                      )}
                      {cleaners.length > 0 && (
                        <div className="muted" style={{ fontSize: 11.5, marginTop: 3 }}>
                          Team:{" "}
                          {cleaners
                            .map((c) => `${c.full_name}${c.is_external ? " (Outside)" : ""}`)
                            .join(", ")}
                        </div>
                      )}
                    </td>
                    <td>
                      <div>
                        <strong>{nairaAmount(payment.totalNaira)}</strong>
                      </div>
                      {payment.paymentStatus === "DEPOSIT_PAID" ? (
                        <div style={{ marginTop: 3 }}>
                          <span className="ops-status tone-amber" style={{ fontSize: 11 }}>
                            {payment.depositPct}% Paid ({nairaAmount(payment.amountPaidNaira)}) · Bal{" "}
                            {nairaAmount(payment.balanceDueNaira)}
                          </span>
                        </div>
                      ) : payment.paymentStatus === "FULLY_PAID" ? (
                        <div style={{ marginTop: 3 }}>
                          <span className="ops-status tone-green" style={{ fontSize: 11 }}>
                            100% Paid
                          </span>
                        </div>
                      ) : (
                        <div style={{ marginTop: 3 }}>
                          <span className="ops-status tone-red" style={{ fontSize: 11 }}>
                            Unpaid (0%)
                          </span>
                        </div>
                      )}
                    </td>
                    <td>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        {payment.paymentStatus === "DEPOSIT_PAID" && (
                          <InvoicePaymentButton
                            invoiceId={inv.id}
                            targetStatus="FULLY_PAID"
                            label="Mark 100% Paid"
                          />
                        )}
                        {job ? (
                          <Link
                            href={`/admin/jobs/${job.id}`}
                            className="ops-quick-btn"
                            style={{ padding: "5px 11px", fontSize: 12 }}
                          >
                            View Job →
                          </Link>
                        ) : (
                          <Link
                            href={`/admin/invoices/${inv.id}`}
                            className="ops-quick-btn"
                            style={{ padding: "5px 11px", fontSize: 12 }}
                          >
                            Open PDF →
                          </Link>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </AdminShell>
  );
}
