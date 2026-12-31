"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  computeInvoiceJobEconomics,
  computeOrderMargin,
  JOB_STATUSES,
  splitCleanerPool,
  type ClientPaymentStatus,
  type JobStatus,
} from "@/domain/job/pricing";
import { humanCleanerStatus, humanJobStatus, humanVisitStatus } from "../../format";

interface AssignedCleaner {
  cleaner_id: string;
  slot_order: number;
  cleaner_code: string;
  full_name: string;
  is_external?: boolean;
  custom_pay_naira?: number | null;
  per_clean_share_naira: number;
}

interface SelectableCleaner {
  id: string;
  cleaner_code: string;
  full_name: string;
  account_status: string;
  is_external?: boolean;
}

interface VisitRow {
  id: string;
  visit_date: string;
  slot: string;
  status: string;
  served_at: string | null;
  locked_paid: boolean;
  earnings: Array<{
    id: string;
    cleaner_id: string;
    cleaner_name: string;
    is_external?: boolean;
    amount_naira: number;
    payout_id: string | null;
  }>;
}

interface Props {
  jobId: string;
  status: JobStatus;
  billing: string;
  autoRenew: boolean;
  renewedFromJobId: string | null;
  renewedToJobId: string | null;
  serviceName: string;
  sessionsCount: number;
  invoiceTotalNaira: number;
  clientPaymentStatus: ClientPaymentStatus;
  depositPct: number;
  amountPaidNaira: number;
  balanceDueNaira: number;
  waivedBalanceNaira: number;
  propertyBedrooms: number;
  suppliesIsFixed: boolean;
  suppliesActualTotalNaira: number | null;
  suppliesPerVisitNaira: number;
  suppliesNotes: string | null;
  transportSupportEnabled: boolean;
  transportSupportNaira: number;
  transportSupportNote: string | null;
  cleanerPoolPerClean: number;
  assignedCleaners: AssignedCleaner[];
  selectableCleaners: SelectableCleaner[];
  visits: VisitRow[];
}

function naira(n: number): string {
  return `₦${Math.round(n || 0).toLocaleString("en-NG")}`;
}

function formatVisitDate(iso: string): string {
  const dt = new Date(`${iso}T12:00:00Z`);
  if (isNaN(dt.getTime())) return iso;
  return new Intl.DateTimeFormat("en-NG", {
    timeZone: "Africa/Lagos",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(dt);
}

const VISIT_PILL: Record<string, string> = {
  SCHEDULED: "pay-pending",
  SERVED: "pay-success",
  PAUSED: "ful-unassigned",
  CANCELLED: "pay-failed",
};

export default function ManageInvoiceJob({
  jobId,
  status,
  billing,
  autoRenew,
  renewedFromJobId,
  renewedToJobId,
  serviceName,
  sessionsCount,
  invoiceTotalNaira,
  clientPaymentStatus,
  depositPct,
  amountPaidNaira,
  balanceDueNaira,
  waivedBalanceNaira,
  propertyBedrooms,
  suppliesIsFixed,
  suppliesActualTotalNaira,
  suppliesPerVisitNaira,
  suppliesNotes,
  transportSupportEnabled,
  transportSupportNaira,
  transportSupportNote,
  cleanerPoolPerClean,
  assignedCleaners,
  selectableCleaners,
  visits,
}: Props) {
  const router = useRouter();
  const proCleaners = selectableCleaners.filter((c) => !c.is_external);
  const savedExternalCleaners = selectableCleaners.filter((c) => Boolean(c.is_external));

  const [cleaner1, setCleaner1] = useState(assignedCleaners[0]?.cleaner_id ?? "");
  const [outsideName1, setOutsideName1] = useState("");
  const [cleaner2, setCleaner2] = useState(assignedCleaners[1]?.cleaner_id ?? "");
  const [outsideName2, setOutsideName2] = useState("");
  const [customTeam, setCustomTeam] = useState<
    Array<{ cleaner_id: string; outside_name: string; pay: string }>
  >(() =>
    assignedCleaners.length > 0
      ? assignedCleaners.map((c) => ({
          cleaner_id: c.cleaner_id,
          outside_name: "",
          pay: c.custom_pay_naira != null ? String(c.custom_pay_naira) : "",
        }))
      : [{ cleaner_id: "", outside_name: "", pay: "" }]
  );
  const [reason, setReason] = useState("");
  const [suppliesAmount, setSuppliesAmount] = useState(
    String(
      suppliesActualTotalNaira != null
        ? suppliesActualTotalNaira
        : suppliesPerVisitNaira * Math.max(1, sessionsCount)
    )
  );
  const [suppliesNoteInput, setSuppliesNoteInput] = useState(suppliesNotes ?? "");
  const [transportEnabled, setTransportEnabled] = useState(Boolean(transportSupportEnabled));
  const [transportAmount, setTransportAmount] = useState(String(transportSupportNaira || 0));
  const [transportNoteInput, setTransportNoteInput] = useState(transportSupportNote ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  const [autoRenewEnabled, setAutoRenewEnabled] = useState(autoRenew);
  const [renewStatus, setRenewStatus] = useState<"PENDING" | "ACTIVE">("PENDING");
  const [renewNotice, setRenewNotice] = useState<string | null>(null);
  const [renewError, setRenewError] = useState<string | null>(null);

  async function toggleAutoRenew(nextValue: boolean) {
    setBusy("auto-renew");
    setRenewError(null);
    setRenewNotice(null);
    try {
      const res = await fetch(`/api/v1/admin/jobs/${jobId}/auto-renew`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ auto_renew: nextValue }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setRenewError(json.error || "Failed to update auto-renew");
        return;
      }
      setAutoRenewEnabled(Boolean(json.data?.auto_renew));
      setRenewNotice(
        json.data?.auto_renew
          ? "Auto-renew enabled. Next month's invoice will generate automatically when this cycle ends."
          : "Auto-renew turned off."
      );
      router.refresh();
    } catch {
      setRenewError("Network error while updating auto-renew");
    } finally {
      setBusy(null);
    }
  }

  async function handleRenewNextMonth() {
    setBusy("renew");
    setRenewError(null);
    setRenewNotice(null);
    try {
      const res = await fetch(`/api/v1/admin/jobs/${jobId}/renew`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: renewStatus }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        setRenewError(json.error || "Failed to renew monthly plan");
        return;
      }
      const nextJobId = json.data?.new_job_id;
      const nextInv = json.data?.new_invoice_number || "Next invoice";
      setRenewNotice(`Renewed as ${nextInv}. Opening new cycle…`);
      if (nextJobId) {
        router.push(`/admin/jobs/${nextJobId}`);
      } else {
        router.refresh();
      }
    } catch {
      setRenewError("Network error while renewing monthly plan");
    } finally {
      setBusy(null);
    }
  }
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Per-visit attendance checkmarks (default all currently assigned cleaners checked)
  const [attendance, setAttendance] = useState<Record<string, string[]>>(() => {
    const map: Record<string, string[]> = {};
    const ids = assignedCleaners.map((c) => c.cleaner_id);
    for (const v of visits) {
      map[v.id] = ids;
    }
    return map;
  });

  const activeCustomRows = customTeam.filter(
    (m) =>
      (m.cleaner_id && m.cleaner_id !== "__outside_new__") ||
      (m.cleaner_id === "__outside_new__" && m.outside_name.trim().length > 0)
  );

  const regularSlots = [
    { id: cleaner1, outside: outsideName1 },
    { id: cleaner2, outside: outsideName2 },
  ].filter(
    (s) =>
      (s.id && s.id !== "__outside_new__") ||
      (s.id === "__outside_new__" && s.outside.trim().length > 0)
  );

  const selectedIds = suppliesIsFixed
    ? [cleaner1, cleaner2]
        .filter((x) => Boolean(x) && x !== "__outside_new__")
        .filter((x, i, a) => a.indexOf(x) === i)
    : customTeam
        .map((m) => (m.cleaner_id === "__outside_new__" ? "" : m.cleaner_id))
        .filter((x, i, a) => Boolean(x) && a.indexOf(x) === i);
  const previewSplits = splitCleanerPool(
    cleanerPoolPerClean,
    suppliesIsFixed ? regularSlots.length : activeCustomRows.length
  );

  async function updatePaymentStatus(nextPayStatus: ClientPaymentStatus) {
    if (nextPayStatus === clientPaymentStatus) return;
    setBusy(`pay:${nextPayStatus}`);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/admin/jobs/${jobId}/payment`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payment_status: nextPayStatus }),
      });
      const json = await res.json();
      if (!res.ok || !json.ok) {
        throw new Error(json.error?.message ?? "Could not update client payment status.");
      }
      const d = json.data;
      setNotice(
        d.paymentStatus === "FULLY_PAID"
          ? `Marked 100% Fully Paid (${naira(d.amountPaidNaira)} received · ₦0 remaining).`
          : d.paymentStatus === "DEPOSIT_PAID"
            ? `Marked ${d.depositPct}% Deposit Paid (${naira(d.amountPaidNaira)} received · ${naira(d.balanceDueNaira)} balance left to request).`
            : `Marked Unpaid (0% received · ${naira(d.balanceDueNaira)} to request).`
      );
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update payment status.");
    } finally {
      setBusy(null);
    }
  }

  async function saveCleaners() {
    if (suppliesIsFixed) {
      if (cleaner1 === "__outside_new__" && outsideName1.trim().length < 2) {
        setError("Enter at least 2 characters for Primary Outside Cleaner name.");
        return;
      }
      if (cleaner2 === "__outside_new__" && outsideName2.trim().length < 2) {
        setError("Enter at least 2 characters for Second Outside Cleaner name.");
        return;
      }
    } else {
      for (let i = 0; i < customTeam.length; i += 1) {
        const m = customTeam[i];
        if (m && m.cleaner_id === "__outside_new__" && m.outside_name.trim().length < 2) {
          setError(`Enter at least 2 characters for Outside Cleaner name on row ${i + 1}.`);
          return;
        }
      }
    }

    setBusy("cleaners");
    setError(null);
    setNotice(null);
    try {
      const payload = suppliesIsFixed
        ? {
            cleaner_ids: selectedIds,
            team: regularSlots.map((s) => ({
              cleaner_id: s.id === "__outside_new__" ? null : s.id,
              outside_name: s.id === "__outside_new__" ? s.outside.trim() : null,
              custom_pay_naira: null,
            })),
          }
        : {
            cleaner_ids: selectedIds,
            team: customTeam
              .filter(
                (m) =>
                  (m.cleaner_id && m.cleaner_id !== "__outside_new__") ||
                  (m.cleaner_id === "__outside_new__" && m.outside_name.trim().length >= 2)
              )
              .map((m) => ({
                cleaner_id: m.cleaner_id === "__outside_new__" ? null : m.cleaner_id,
                outside_name: m.cleaner_id === "__outside_new__" ? m.outside_name.trim() : null,
                custom_pay_naira:
                  m.pay.trim() === "" ? null : Math.max(0, Math.round(Number(m.pay) || 0)),
              })),
          };
      const res = await fetch(`/api/v1/admin/jobs/${jobId}/cleaners`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not save team.");
      const returnedIds: string[] = Array.isArray(json.data?.cleaner_ids)
        ? json.data.cleaner_ids
        : selectedIds;
      setNotice("Assigned team & pay updated (outside cleaner names remain operator-only, never on customer PDF).");
      if (suppliesIsFixed) {
        setCleaner1(returnedIds[0] ?? "");
        setOutsideName1("");
        setCleaner2(returnedIds[1] ?? "");
        setOutsideName2("");
      }
      setAttendance((prev) => {
        const next = { ...prev };
        for (const v of visits) if (v.status !== "SERVED") next[v.id] = returnedIds;
        return next;
      });
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update team.");
    } finally {
      setBusy(null);
    }
  }

  async function transitionStatus(nextStatus: JobStatus) {
    if (nextStatus === status) return;
    if (nextStatus === "TERMINATED") {
      const paidPctDisplay = Math.round(
        (amountPaidNaira / Math.max(1, invoiceTotalNaira)) * 100
      );
      const confirmMsg =
        balanceDueNaira > 0
          ? `Terminate this cleaning plan early?\n\nClient paid ${naira(amountPaidNaira)} (${paidPctDisplay}%). Marking Terminated keeps ${naira(amountPaidNaira)} in Paid Monies, deducts only served visits' cleaner pay, cancels remaining unserved visits, and closes the remaining ${naira(balanceDueNaira)} balance to ₦0.`
          : "Terminate this routine cleaning plan early?\n\nAll remaining future unserved visits will be cancelled and removed from cleaner /pro schedules & the calendar, while past Served visits & cleaner earnings stay preserved.";
      if (!window.confirm(confirmMsg)) {
        return;
      }
    }
    if (nextStatus === "PAUSED") {
      if (
        !window.confirm(
          "Pause this routine cleaning plan?\n\nUpcoming unserved visits will be paused and freed from the booking calendar while past Served visits & earnings stay intact."
        )
      ) {
        return;
      }
    }
    if (nextStatus === "ENDED") {
      if (
        !window.confirm(
          "Mark this routine cleaning plan as Completed?\n\nDue or past visits (up to today) will be marked Served and credited to the assigned Cleanse Pro(s) in the Payouts Desk, while any future visits after today will be closed and freed from the calendar."
        )
      ) {
        return;
      }
    }

    setBusy(`status:${nextStatus}`);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/admin/jobs/${jobId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus, reason: reason.trim() || undefined }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not update plan status.");
      setReason("");
      setNotice(`Plan status changed to ${humanJobStatus(nextStatus).label}.`);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update status.");
    } finally {
      setBusy(null);
    }
  }

  async function updateVisit(visitId: string, action: "SERVED" | "UNSERVED" | "CANCELLED" | "SCHEDULED") {
    if (action === "CANCELLED") {
      if (!window.confirm("Cancel this scheduled visit and free its calendar slot?")) return;
    }
    if (action === "UNSERVED") {
      if (!window.confirm("Unmark this visit as Served? This will also remove its unpaid 70% earning entry.")) return;
    }
    setBusy(`visit:${visitId}`);
    setError(null);
    setNotice(null);
    try {
      const body: Record<string, unknown> = { action };
      if (action === "SERVED") {
        body.cleaner_ids = attendance[visitId] ?? selectedIds;
      }
      const res = await fetch(`/api/v1/admin/jobs/${jobId}/visits/${visitId}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not update visit.");
      setNotice(
        action === "SERVED"
          ? "Visit marked Served — 70% earnings added to Cleanse Pro balance."
          : `Visit updated to ${humanVisitStatus(json.data.status).label}.`
      );
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update visit.");
    } finally {
      setBusy(null);
    }
  }

  async function saveSuppliesCost() {
    const parsed = Math.round(Number(suppliesAmount));
    if (!Number.isFinite(parsed) || parsed < 0) {
      setError("Enter a valid non-negative naira amount for supplies.");
      return;
    }
    setBusy("supplies");
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/admin/jobs/${jobId}/supplies`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actual_supplies_naira: parsed,
          supplies_notes: suppliesNoteInput.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not update supplies cost.");
      const d = json.data;
      const suffix = d.locked_paid_preserved
        ? " Paid cleaner receipts were kept locked; profit reflects actual payout."
        : d.unpaid_earnings_recalculated > 0
          ? ` Recalculated ${d.unpaid_earnings_recalculated} unpaid payout ${
              d.unpaid_earnings_recalculated === 1 ? "entry" : "entries"
            }.`
          : "";
      setNotice(
        `Supplies finalized at ${naira(parsed)} · Cleaner cut: ${naira(
          d.cleaner_pool_per_clean_naira
        )}/clean · Net profit: ${naira(d.margin.netProfitNaira)} (${d.margin.profitMarginPct}%).${suffix}`
      );
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update supplies cost.");
    } finally {
      setBusy(null);
    }
  }

  async function saveTransportSupport() {
    const parsed = Math.max(0, Math.round(Number(transportAmount) || 0));
    if (transportEnabled && (!Number.isFinite(parsed) || parsed < 0)) {
      setError("Enter a valid non-negative naira amount for transport support.");
      return;
    }
    setBusy("transport");
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/admin/jobs/${jobId}/transport`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          transport_support_enabled: transportEnabled,
          transport_support_naira: transportEnabled ? parsed : 0,
          transport_support_note: transportNoteInput.trim() || null,
        }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not save transport support.");
      setNotice(
        transportEnabled
          ? `Transport support saved (${naira(parsed)}). Deducted from Cleanse profit only — 70% cleaner pool stays full.`
          : "Transport support turned off."
      );
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save transport support.");
    } finally {
      setBusy(null);
    }
  }

  function toggleAttending(visitId: string, cid: string) {
    const maxWorkers = suppliesIsFixed ? 2 : 20;
    setAttendance((prev) => {
      const cur = prev[visitId] ?? [];
      const has = cur.includes(cid);
      const next = has ? cur.filter((x) => x !== cid) : [...cur, cid].slice(0, maxWorkers);
      return { ...prev, [visitId]: next };
    });
  }

  return (
    <div style={{ display: "grid", gap: 20 }}>
      {error && <div className="notice error">{error}</div>}
      {notice && <div className="notice info">{notice}</div>}

      <div className="card">
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            gap: 12,
            flexWrap: "wrap",
            marginBottom: 12,
          }}
        >
          <div>
            <div className="ops-section-eyebrow">Client Payment Tracking</div>
            <h3 style={{ margin: "2px 0 4px" }}>Deposit Paid &amp; Remaining Balance to Request</h3>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              Track whether the client has paid 0%, {depositPct}% deposit, or 100% in full so partial payments
              appear under <strong>50% Balance Due</strong> until the final balance is collected.
            </p>
          </div>
          <div>
            {clientPaymentStatus === "FULLY_PAID" ? (
              <span className="ops-status tone-green">100% Paid in Full</span>
            ) : clientPaymentStatus === "DEPOSIT_PAID" ? (
              <span className="ops-status tone-amber">
                {depositPct}% Paid · Balance Left: {naira(balanceDueNaira)}
              </span>
            ) : (
              <span className="ops-status tone-red">Unpaid (0%)</span>
            )}
          </div>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
            gap: 10,
            padding: "12px 14px",
            borderRadius: 10,
            background: "#F8F6FC",
            border: "1px solid var(--border)",
            marginBottom: 12,
          }}
        >
          <div>
            <div className="muted" style={{ fontSize: 11.5 }}>
              Invoice Total
            </div>
            <div style={{ fontWeight: 800, fontSize: 16, color: "#1A0D33" }}>
              {naira(invoiceTotalNaira)}
            </div>
          </div>
          <div>
            <div className="muted" style={{ fontSize: 11.5 }}>
              Paid Monies
            </div>
            <div style={{ fontWeight: 800, fontSize: 16, color: "#065f46" }}>
              {naira(amountPaidNaira)}
            </div>
          </div>
          <div>
            <div className="muted" style={{ fontSize: 11.5 }}>
              {status === "TERMINATED" ? "To Be Balanced (Terminated)" : "To Be Balanced"}
            </div>
            <div
              style={{
                fontWeight: 800,
                fontSize: 16,
                color: balanceDueNaira > 0 ? "#92400E" : "var(--mid-gray)",
              }}
            >
              {status === "TERMINATED" && waivedBalanceNaira > 0
                ? `₦0 (Waived ${naira(waivedBalanceNaira)})`
                : naira(balanceDueNaira)}
            </div>
          </div>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            disabled={busy !== null || clientPaymentStatus === "UNPAID"}
            onClick={() => updatePaymentStatus("UNPAID")}
            className={clientPaymentStatus === "UNPAID" ? "btn-primary" : "btn-ghost"}
            style={{ padding: "8px 14px", fontSize: 13 }}
          >
            {busy === "pay:UNPAID"
              ? "Updating…"
              : clientPaymentStatus === "UNPAID"
                ? "Unpaid · 0% (Current)"
                : "Mark Unpaid (0%)"}
          </button>
          <button
            type="button"
            disabled={busy !== null || clientPaymentStatus === "DEPOSIT_PAID"}
            onClick={() => updatePaymentStatus("DEPOSIT_PAID")}
            className={clientPaymentStatus === "DEPOSIT_PAID" ? "btn-primary" : "btn-ghost"}
            style={{ padding: "8px 14px", fontSize: 13 }}
          >
            {busy === "pay:DEPOSIT_PAID"
              ? "Updating…"
              : clientPaymentStatus === "DEPOSIT_PAID"
                ? `${depositPct}% Deposit Paid (Current)`
                : `Mark ${depositPct < 100 ? depositPct : 50}% Deposit Paid`}
          </button>
          <button
            type="button"
            disabled={busy !== null || clientPaymentStatus === "FULLY_PAID"}
            onClick={() => updatePaymentStatus("FULLY_PAID")}
            className={clientPaymentStatus === "FULLY_PAID" ? "btn-primary" : "btn-ghost"}
            style={{ padding: "8px 14px", fontSize: 13 }}
          >
            {busy === "pay:FULLY_PAID"
              ? "Updating…"
              : clientPaymentStatus === "FULLY_PAID"
                ? "100% Fully Paid (Current)"
                : "Mark 100% Fully Paid"}
          </button>
        </div>
      </div>

      <div className="detail-grid" style={{ marginTop: 0 }}>
        <div className="card">
          <h3>Routine Cleaning Plan Status</h3>
          <p className="muted" style={{ fontSize: 13, marginBottom: 12 }}>
            Only <strong>Active</strong> jobs reserve calendar slots and show on Cleanse Pro schedules.{" "}
            <strong>Paused</strong> and <strong>Terminated</strong> free unserved slots; marking{" "}
            <strong>Completed</strong> counts due/past visits (up to today) as <strong>Served</strong> and
            credits assigned workers while closing future dates.
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
            {JOB_STATUSES.map((st) => {
              const label = humanJobStatus(st).label;
              return (
                <button
                  key={st}
                  type="button"
                  disabled={busy !== null || st === status}
                  onClick={() => transitionStatus(st)}
                  className={st === status ? "btn-primary" : "btn-ghost"}
                  style={{ padding: "8px 14px", fontSize: 13 }}
                >
                  {busy === `status:${st}` ? "Updating…" : st === status ? `${label} (Current)` : `Mark ${label}`}
                </button>
              );
            })}
          </div>
          <label style={{ display: "grid", gap: 4, fontSize: 12.5 }}>
            <span className="muted">
              Optional reason (type here <em>before</em> clicking Pause, Completed, or Terminate above)
            </span>
            <input
              type="text"
              placeholder="e.g. Client travelling for 2 weeks / ended early"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              style={{
                width: "100%",
                padding: "9px 12px",
                borderRadius: 8,
                border: "1px solid var(--border)",
                fontSize: 13.5,
              }}
            />
          </label>
        </div>

        <div className="card">
          {suppliesIsFixed ? (
            <>
              <h3>Assigned Workers (up to 2)</h3>
              <p className="muted" style={{ fontSize: 13, marginBottom: 12 }}>
                Routine cleans use the fixed 70% pool ({naira(cleanerPoolPerClean)}/clean), split 35% each for 2 workers.
                Assign onboarded Cleanse Pros or Outside Cleaners (outside names stay operator-only, never on customer PDF).
              </p>
              <div style={{ display: "grid", gap: 10 }}>
                <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
                  <span>Primary Worker (Cleanse Pro or Outside Cleaner)</span>
                  <select
                    value={cleaner1}
                    onChange={(e) => {
                      const v = e.target.value;
                      setCleaner1(v);
                      if (v !== "__outside_new__") setOutsideName1("");
                      if (v && v !== "__outside_new__" && v === cleaner2) setCleaner2("");
                    }}
                    style={{ padding: "9px 10px", borderRadius: 8, border: "1px solid var(--border)" }}
                  >
                    <option value="">Unassigned</option>
                    <optgroup label="Cleanse Pros">
                      {proCleaners.map((c) => (
                        <option key={c.id} value={c.id} disabled={c.id === cleaner2}>
                          {c.full_name} · {c.cleaner_code} ({humanCleanerStatus(c.account_status).label})
                        </option>
                      ))}
                    </optgroup>
                    {savedExternalCleaners.length > 0 && (
                      <optgroup label="Saved Outside Cleaners">
                        {savedExternalCleaners.map((c) => (
                          <option key={c.id} value={c.id} disabled={c.id === cleaner2}>
                            {c.full_name} · Outside ({c.cleaner_code})
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <optgroup label="New Outside Cleaner">
                      <option value="__outside_new__">+ Type Outside Cleaner Name…</option>
                    </optgroup>
                  </select>
                  {cleaner1 === "__outside_new__" && (
                    <input
                      type="text"
                      value={outsideName1}
                      onChange={(e) => setOutsideName1(e.target.value)}
                      placeholder="Primary outside cleaner full name (never printed on PDF)"
                      style={{
                        marginTop: 4,
                        padding: "8px 10px",
                        borderRadius: 8,
                        border: "1px solid #F59E0B",
                        background: "#FFFBEB",
                        fontSize: 13,
                      }}
                    />
                  )}
                </label>
                <label style={{ display: "grid", gap: 4, fontSize: 13 }}>
                  <span>Second Worker (optional)</span>
                  <select
                    value={cleaner2}
                    onChange={(e) => {
                      const v = e.target.value;
                      setCleaner2(v);
                      if (v !== "__outside_new__") setOutsideName2("");
                    }}
                    style={{ padding: "9px 10px", borderRadius: 8, border: "1px solid var(--border)" }}
                  >
                    <option value="">None (single cleaner)</option>
                    <optgroup label="Cleanse Pros">
                      {proCleaners.map((c) => (
                        <option key={c.id} value={c.id} disabled={c.id === cleaner1}>
                          {c.full_name} · {c.cleaner_code} ({humanCleanerStatus(c.account_status).label})
                        </option>
                      ))}
                    </optgroup>
                    {savedExternalCleaners.length > 0 && (
                      <optgroup label="Saved Outside Cleaners">
                        {savedExternalCleaners.map((c) => (
                          <option key={c.id} value={c.id} disabled={c.id === cleaner1}>
                            {c.full_name} · Outside ({c.cleaner_code})
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <optgroup label="New Outside Cleaner">
                      <option value="__outside_new__">+ Type Outside Cleaner Name…</option>
                    </optgroup>
                  </select>
                  {cleaner2 === "__outside_new__" && (
                    <input
                      type="text"
                      value={outsideName2}
                      onChange={(e) => setOutsideName2(e.target.value)}
                      placeholder="Second outside cleaner full name (never printed on PDF)"
                      style={{
                        marginTop: 4,
                        padding: "8px 10px",
                        borderRadius: 8,
                        border: "1px solid #F59E0B",
                        background: "#FFFBEB",
                        fontSize: 13,
                      }}
                    />
                  )}
                </label>
                <div className="muted" style={{ fontSize: 12.5 }}>
                  {regularSlots.length === 0 && "No workers selected yet."}
                  {regularSlots.length === 1 && `Split: 100% of 70% pool = ${naira(previewSplits[0]?.amountNaira ?? 0)} / clean`}
                  {regularSlots.length === 2 &&
                    `Split: ${naira(previewSplits[0]?.amountNaira ?? 0)} + ${naira(
                      previewSplits[1]?.amountNaira ?? 0
                    )} per clean`}
                </div>
                {(cleaner1 !== (assignedCleaners.find((c) => c.slot_order === 1)?.cleaner_id ?? "") ||
                  cleaner2 !== (assignedCleaners.find((c) => c.slot_order === 2)?.cleaner_id ?? "") ||
                  outsideName1.trim().length > 0 ||
                  outsideName2.trim().length > 0) && (
                  <div className="notice info" style={{ margin: 0, padding: "6px 10px", fontSize: 12 }}>
                    Unsaved team change — click <strong>Save Assigned Team</strong> below to apply.
                  </div>
                )}
                <button
                  type="button"
                  className="btn-primary"
                  disabled={busy !== null}
                  onClick={saveCleaners}
                  style={{ padding: "10px 16px" }}
                >
                  {busy === "cleaners" ? "Saving team…" : "Save Assigned Team"}
                </button>
              </div>
            </>
          ) : (
            <>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 8,
                  flexWrap: "wrap",
                  marginBottom: 6,
                }}
              >
                <h3 style={{ margin: 0 }}>Team &amp; Outside Cleaners</h3>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="ops-quick-btn"
                    onClick={() =>
                      setCustomTeam((prev) => [...prev, { cleaner_id: "", outside_name: "", pay: "" }])
                    }
                  >
                    + Cleanse Pro
                  </button>
                  <button
                    type="button"
                    className="ops-quick-btn"
                    onClick={() =>
                      setCustomTeam((prev) => [
                        ...prev,
                        { cleaner_id: "__outside_new__", outside_name: "", pay: "" },
                      ])
                    }
                  >
                    + Outside Cleaner
                  </button>
                </div>
              </div>
              <p className="muted" style={{ fontSize: 13, marginBottom: 12 }}>
                {serviceName} allows Cleanse Pros and Outside Cleaners with custom ₦ pay per worker. Worker names
                never appear on the customer invoice PDF, and outside workers flow into Payouts when Served.
              </p>
              <div style={{ display: "grid", gap: 8 }}>
                {customTeam.map((member, idx) => {
                  const chosenElsewhere = new Set(
                    customTeam
                      .filter((_, i) => i !== idx)
                      .map((m) => m.cleaner_id)
                      .filter((id) => Boolean(id) && id !== "__outside_new__")
                  );
                  const isNewOutside = member.cleaner_id === "__outside_new__";
                  return (
                    <div
                      key={idx}
                      style={{
                        display: "grid",
                        gap: 6,
                        padding: isNewOutside ? "8px 10px" : 0,
                        borderRadius: 8,
                        background: isNewOutside ? "#FFFBEB" : "transparent",
                        border: isNewOutside ? "1px solid #FDE68A" : "none",
                      }}
                    >
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "minmax(0,1.4fr) minmax(0,0.9fr) auto",
                          gap: 8,
                          alignItems: "center",
                        }}
                      >
                        <select
                          value={member.cleaner_id}
                          onChange={(e) => {
                            const v = e.target.value;
                            setCustomTeam((prev) =>
                              prev.map((m, i) =>
                                i === idx
                                  ? {
                                      ...m,
                                      cleaner_id: v,
                                      outside_name: v === "__outside_new__" ? m.outside_name : "",
                                    }
                                  : m
                              )
                            );
                          }}
                          style={{ padding: "9px 10px", borderRadius: 8, border: "1px solid var(--border)" }}
                        >
                          <option value="">Select worker {idx + 1}</option>
                          <optgroup label="Cleanse Pros">
                            {proCleaners.map((c) => (
                              <option key={c.id} value={c.id} disabled={chosenElsewhere.has(c.id)}>
                                {c.full_name} · {c.cleaner_code} ({humanCleanerStatus(c.account_status).label})
                              </option>
                            ))}
                          </optgroup>
                          {savedExternalCleaners.length > 0 && (
                            <optgroup label="Saved Outside Cleaners">
                              {savedExternalCleaners.map((c) => (
                                <option key={c.id} value={c.id} disabled={chosenElsewhere.has(c.id)}>
                                  {c.full_name} · {c.cleaner_code} (Outside)
                                </option>
                              ))}
                            </optgroup>
                          )}
                          <optgroup label="New Outside Worker">
                            <option value="__outside_new__">+ Type Outside Cleaner Name…</option>
                          </optgroup>
                        </select>
                        <input
                          type="number"
                          min={0}
                          step={100}
                          value={member.pay}
                          onChange={(e) => {
                            const v = e.target.value;
                            setCustomTeam((prev) => prev.map((m, i) => (i === idx ? { ...m, pay: v } : m)));
                          }}
                          placeholder="Pay (₦)"
                          style={{ padding: "9px 10px", borderRadius: 8, border: "1px solid var(--border)" }}
                        />
                        <button
                          type="button"
                          className="ops-quick-btn"
                          disabled={customTeam.length <= 1}
                          onClick={() => setCustomTeam((prev) => prev.filter((_, i) => i !== idx))}
                          style={{ padding: "8px 11px" }}
                          title="Remove worker"
                        >
                          ×
                        </button>
                      </div>
                      {isNewOutside && (
                        <input
                          type="text"
                          value={member.outside_name}
                          onChange={(e) => {
                            const v = e.target.value;
                            setCustomTeam((prev) =>
                              prev.map((m, i) => (i === idx ? { ...m, outside_name: v } : m))
                            );
                          }}
                          placeholder="Outside cleaner full name (operator-only, never printed on PDF)"
                          style={{
                            padding: "8px 10px",
                            borderRadius: 8,
                            border: "1px solid #F59E0B",
                            background: "#FFFFFF",
                            fontSize: 13,
                          }}
                        />
                      )}
                    </div>
                  );
                })}
                <div className="muted" style={{ fontSize: 12.5 }}>
                  {(() => {
                    const hasCustom = activeCustomRows.some((m) => m.pay.trim() !== "");
                    if (activeCustomRows.length === 0) return "No workers selected yet.";
                    if (hasCustom) {
                      const total = activeCustomRows.reduce(
                        (s, m) => s + Math.max(0, Math.round(Number(m.pay) || 0)),
                        0
                      );
                      return `Total custom worker pay: ${naira(total)} across ${activeCustomRows.length} worker${
                        activeCustomRows.length === 1 ? "" : "s"
                      }`;
                    }
                    return `70% fallback pool: ${naira(cleanerPoolPerClean)} split across ${
                      activeCustomRows.length
                    } worker${activeCustomRows.length === 1 ? "" : "s"}`;
                  })()}
                </div>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={busy !== null}
                  onClick={saveCleaners}
                  style={{ padding: "10px 16px" }}
                >
                  {busy === "cleaners" ? "Saving team & pay…" : "Save Team & Pay"}
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {(() => {
        const previewTransport = transportEnabled ? Math.max(0, Math.round(Number(transportAmount) || 0)) : 0;
        const paidTotal = visits.reduce(
          (sum, v) => sum + v.earnings.filter((e) => Boolean(e.payout_id)).reduce((s, e) => s + e.amount_naira, 0),
          0
        );
        const unpaidTotal = visits.reduce(
          (sum, v) => sum + v.earnings.filter((e) => !e.payout_id).reduce((s, e) => s + e.amount_naira, 0),
          0
        );
        const servedCount = visits.filter((v) => v.status === "SERVED").length;
        const previewOrderMargin = computeOrderMargin({
          invoiceTotalNaira,
          pricePerCleanNaira: Math.round(invoiceTotalNaira / Math.max(1, sessionsCount)),
          sessionsCount,
          suppliesIsFixed,
          suppliesPerVisitNaira,
          suppliesActualTotalNaira,
          cleanerPoolPerCleanNaira: cleanerPoolPerClean,
          servedVisitsCount: servedCount,
          paidEarningsNaira: paidTotal,
          unpaidEarningsNaira: unpaidTotal,
          transportSupportNaira: previewTransport,
          jobStatus: status,
          amountPaidNaira,
          balanceDueNaira,
          waivedBalanceNaira,
        });

        return (
          <div className="card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 8 }}>
              <div>
                <div className="ops-section-eyebrow">Optional Cleanse Expense</div>
                <h3 style={{ margin: 0 }}>Transport Support</h3>
              </div>
              <label
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "7px 14px",
                  borderRadius: 999,
                  border: transportEnabled ? "1px solid #3A1D6D" : "1px solid var(--border)",
                  background: transportEnabled ? "#1A0D33" : "#F8F6FC",
                  color: transportEnabled ? "#7CFC00" : "#1A0D33",
                  fontWeight: 600,
                  fontSize: 12.5,
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={transportEnabled}
                  onChange={(e) => setTransportEnabled(e.target.checked)}
                  style={{ accentColor: "#7CFC00" }}
                />
                {transportEnabled ? "Transport Support: ON" : "Transport Support: OFF"}
              </label>
            </div>
            <p className="muted" style={{ fontSize: 13, marginBottom: 12 }}>
              Cleanse covers this separately — deducted from Cleanse&apos;s profit margin only. Your cleaner&apos;s full
              70% pool stays untouched, and it is <strong>not</strong> added to the Payouts Desk.
            </p>
            <div className="ops-inline-supply-box">
              <div className="ops-inline-supply-grid">
                <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
                  <span style={{ fontWeight: 700, color: "var(--deep-purple)" }}>Custom Transport Amount (₦)</span>
                  <input
                    type="number"
                    min={0}
                    step={100}
                    disabled={!transportEnabled}
                    value={transportAmount}
                    onChange={(e) => setTransportAmount(e.target.value)}
                    placeholder="e.g. 2000"
                  />
                </label>
                <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
                  <span style={{ fontWeight: 700, color: "var(--deep-purple)" }}>Note (optional)</span>
                  <input
                    type="text"
                    disabled={!transportEnabled}
                    value={transportNoteInput}
                    onChange={(e) => setTransportNoteInput(e.target.value)}
                    placeholder="e.g. Akobo to Oluyole return fare"
                  />
                </label>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={busy !== null}
                  onClick={saveTransportSupport}
                  style={{ padding: "9px 16px", fontSize: 13, borderRadius: 9 }}
                >
                  {busy === "transport" ? "Saving…" : "Save Transport Support"}
                </button>
              </div>
              <div className="ops-inline-preview">
                <span>
                  Paid Monies: <strong>{naira(previewOrderMargin.revenueNaira)}</strong>
                </span>
                <span>
                  Cleaner Cut (on Paid / Served):{" "}
                  <strong>{naira(previewOrderMargin.cleanerPayoutNaira)}</strong>
                </span>
                <span>
                  Transport Support: <strong>-{naira(previewTransport)}</strong>
                </span>
                <span>
                  Order Contribution (on Paid, before shared supplies):{" "}
                  <strong style={{ color: previewOrderMargin.netProfitNaira >= 0 ? "#065f46" : "#991b1b" }}>
                    {naira(previewOrderMargin.netProfitNaira)} ({previewOrderMargin.profitMarginPct}%)
                  </strong>
                </span>
              </div>
            </div>
          </div>
        );
      })()}

      <div className="card">
        <h3>Scheduled Visits &amp; Payout Log</h3>
        <p className="muted" style={{ fontSize: 13, marginBottom: 14 }}>
          Mark each completed day as <strong>Served</strong> to credit the attending worker(s) in the
          Payouts desk. Uncheck an absent co-worker before marking Served so only attending staff receive
          the cut. Settled (Paid) visits lock automatically to prevent double payments.
        </p>

        <div className="board">
          <table>
            <thead>
              <tr>
                <th>Date &amp; Slot</th>
                <th>Status</th>
                <th>Serving Team &amp; Earnings</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {visits.length === 0 && (
                <tr>
                  <td colSpan={4} style={{ textAlign: "center", padding: 28, color: "var(--mid-gray)" }}>
                    No scheduled visit dates on this job. Open the Invoice Maker to add dates.
                  </td>
                </tr>
              )}
              {visits.map((v) => {
                const attending = attendance[v.id] ?? [];
                return (
                  <tr key={v.id}>
                    <td>
                      <strong>{formatVisitDate(v.visit_date)}</strong>
                      <div className="muted" style={{ fontSize: 12.5 }}>
                        {v.slot}
                      </div>
                    </td>
                    <td>
                      <span className={`pill ${VISIT_PILL[v.status] ?? "neutral"}`}>
                        {humanVisitStatus(v.status).label}
                      </span>
                      {v.locked_paid && (
                        <div style={{ marginTop: 4 }}>
                          <span className="pill pay-success" style={{ fontSize: 10 }}>
                            Paid &amp; Locked
                          </span>
                        </div>
                      )}
                    </td>
                    <td>
                      {v.status === "SERVED" ? (
                        <div style={{ display: "grid", gap: 4 }}>
                          {v.earnings.map((e) => (
                            <div key={e.id} style={{ fontSize: 13 }}>
                              <strong>{e.cleaner_name}</strong>
                              {e.is_external && (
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
                              )}
                              : {naira(e.amount_naira)}{" "}
                              <span className="muted" style={{ fontSize: 11.5 }}>
                                ({e.payout_id ? "Settled" : "Unpaid / Owed"})
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : assignedCleaners.length === 0 ? (
                        <span className="muted" style={{ fontSize: 12.5 }}>
                          Assign team above first
                        </span>
                      ) : (
                        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                          {assignedCleaners.map((c) => (
                            <label
                              key={c.cleaner_id}
                              style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 13 }}
                            >
                              <input
                                type="checkbox"
                                checked={attending.includes(c.cleaner_id)}
                                onChange={() => toggleAttending(v.id, c.cleaner_id)}
                              />
                              <span>
                                {c.full_name}
                                {c.is_external ? " (Outside)" : ""}
                              </span>
                            </label>
                          ))}
                        </div>
                      )}
                    </td>
                    <td>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        {v.status === "SCHEDULED" && (
                          <>
                            <button
                              type="button"
                              className="btn-primary"
                              disabled={busy !== null || attending.length === 0}
                              onClick={() => updateVisit(v.id, "SERVED")}
                              style={{ padding: "6px 12px", fontSize: 12.5 }}
                            >
                              {busy === `visit:${v.id}` ? "Saving…" : "Mark Served"}
                            </button>
                            <button
                              type="button"
                              className="btn-ghost"
                              disabled={busy !== null}
                              onClick={() => updateVisit(v.id, "CANCELLED")}
                              style={{ padding: "6px 10px", fontSize: 12 }}
                            >
                              Cancel
                            </button>
                          </>
                        )}
                        {v.status === "SERVED" && !v.locked_paid && (
                          <button
                            type="button"
                            className="btn-ghost"
                            disabled={busy !== null}
                            onClick={() => updateVisit(v.id, "UNSERVED")}
                            style={{ padding: "6px 10px", fontSize: 12 }}
                          >
                            Unmark
                          </button>
                        )}
                        {(v.status === "CANCELLED" || v.status === "PAUSED") && status === "ACTIVE" && (
                          <button
                            type="button"
                            className="btn-ghost"
                            disabled={busy !== null}
                            onClick={() => updateVisit(v.id, "SCHEDULED")}
                            style={{ padding: "6px 10px", fontSize: 12 }}
                          >
                            Restore Scheduled
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {billing === "monthly" && (
        <div
          className="card"
          style={{
            padding: 20,
            borderColor: "#E5DDF5",
            background: "#FFFFFF",
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "flex-start",
              gap: 16,
              flexWrap: "wrap",
            }}
          >
            <div>
              <div
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  letterSpacing: "0.08em",
                  textTransform: "uppercase",
                  color: "#3A1D6D",
                }}
              >
                Recurring Routine Cleaning
              </div>
              <h3 style={{ margin: "4px 0 4px", fontSize: 17, color: "#1A0D33" }}>
                Monthly Renewal
              </h3>
              <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                Generates the next sequential invoice, shifts dates by 1 month, keeps assigned Cleanse Pros, and adds Revenue, Supplies, 70% Pool, and Net Profit to the dashboard.
              </p>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => toggleAutoRenew(!autoRenewEnabled)}
                style={{
                  padding: "8px 14px",
                  borderRadius: 999,
                  border: autoRenewEnabled ? "1px solid #3A1D6D" : "1px solid var(--border)",
                  background: autoRenewEnabled ? "#1A0D33" : "#F8F6FC",
                  color: autoRenewEnabled ? "#7CFC00" : "#1A0D33",
                  fontWeight: 600,
                  fontSize: 12.5,
                  cursor: busy !== null ? "not-allowed" : "pointer",
                }}
              >
                {busy === "auto-renew"
                  ? "Updating…"
                  : autoRenewEnabled
                    ? "● Auto-Renew: ON"
                    : "○ Auto-Renew: OFF"}
              </button>
            </div>
          </div>

          <div
            style={{
              marginTop: 14,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              flexWrap: "wrap",
              paddingTop: 14,
              borderTop: "1px solid var(--border)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              {renewedFromJobId && (
                <a
                  href={`/admin/jobs/${renewedFromJobId}`}
                  className="ops-quick-btn"
                  style={{ fontSize: 12.5 }}
                >
                  ← Previous Month Cycle
                </a>
              )}
              {renewedToJobId ? (
                <a
                  href={`/admin/jobs/${renewedToJobId}`}
                  className="btn-primary"
                  style={{ fontSize: 12.5, padding: "8px 14px", textDecoration: "none" }}
                >
                  View Renewed Next Month →
                </a>
              ) : (
                <>
                  <label style={{ fontSize: 12.5, color: "#1A0D33", fontWeight: 600 }}>
                    New cycle status:
                  </label>
                  <select
                    value={renewStatus}
                    onChange={(e) => setRenewStatus(e.target.value as "PENDING" | "ACTIVE")}
                    disabled={busy !== null}
                    style={{
                      padding: "8px 10px",
                      borderRadius: 8,
                      border: "1px solid var(--border)",
                      fontSize: 13,
                      background: "#FFFFFF",
                    }}
                  >
                    <option value="PENDING">Awaiting Payment (PENDING)</option>
                    <option value="ACTIVE">Active — Paid (ACTIVE)</option>
                  </select>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={busy !== null}
                    onClick={handleRenewNextMonth}
                    style={{ padding: "9px 16px", fontSize: 13 }}
                  >
                    {busy === "renew" ? "Renewing…" : "Renew for Next Month →"}
                  </button>
                </>
              )}
            </div>

            {renewNotice && (
              <div style={{ fontSize: 12.5, color: "#15803d", fontWeight: 600 }}>{renewNotice}</div>
            )}
            {renewError && (
              <div style={{ fontSize: 12.5, color: "#b91c1c", fontWeight: 600 }}>{renewError}</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

