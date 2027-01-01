"use client";

import Link from "next/link";
import { Fragment, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { OrderFinancialRow, SuppliesExpenseRow } from "@/domain/admin/overview-service";
import StatusBadge from "./_components/StatusBadge";
import { humanJobStatus, nairaAmount, shortDate } from "./format";

type PeriodScope = "all" | "month";
type ServiceScope = "all" | "ROUTINE" | "DEEP_POST_CONSTRUCTION";
type BalanceFilter = "all" | "to_be_balanced" | "terminated";

interface Props {
  orders: OrderFinancialRow[];
  suppliesLedger: {
    schemaReady: boolean;
    items: SuppliesExpenseRow[];
    totalAllTimeNaira: number;
    totalThisMonthNaira: number;
  };
  currentMonthKey: string;
  currentMonthLabel: string;
  todayIso: string;
}

function marginToneClass(pct: number): string {
  if (pct >= 24) return "";
  if (pct >= 15) return "is-mid";
  return "is-low";
}

function marginBadgeTone(pct: number): "green" | "amber" | "red" {
  if (pct >= 24) return "green";
  if (pct >= 15) return "amber";
  return "red";
}

export default function OrderFinancialsPanel({
  orders,
  suppliesLedger,
  currentMonthKey,
  currentMonthLabel,
  todayIso,
}: Props) {
  const router = useRouter();
  const [period, setPeriod] = useState<PeriodScope>("all");
  const [serviceScope, setServiceScope] = useState<ServiceScope>("all");
  const [balanceFilter, setBalanceFilter] = useState<BalanceFilter>("all");

  // Add purchase form state
  const [newItem, setNewItem] = useState("");
  const [newAmount, setNewAmount] = useState("");
  const [newDate, setNewDate] = useState(todayIso);
  const [newNotes, setNewNotes] = useState("");

  // Edit existing purchase state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editItem, setEditItem] = useState("");
  const [editAmount, setEditAmount] = useState("");
  const [editDate, setEditDate] = useState("");
  const [editNotes, setEditNotes] = useState("");

  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const periodOrders = useMemo(
    () => (period === "month" ? orders.filter((o) => o.monthKey === currentMonthKey) : orders),
    [orders, period, currentMonthKey]
  );

  const categoryOrders = useMemo(
    () =>
      serviceScope === "all"
        ? periodOrders
        : periodOrders.filter((o) => o.serviceCategory === serviceScope),
    [periodOrders, serviceScope]
  );

  const serviceSplit = useMemo(() => {
    const calc = (rows: OrderFinancialRow[]) => {
      let paid = 0;
      let toBeBalanced = 0;
      let cleanerPay = 0;
      let transport = 0;
      for (const o of rows) {
        paid += o.revenueNaira;
        toBeBalanced += o.balanceDueNaira;
        cleanerPay += o.cleanerPayoutNaira;
        transport += o.transportSupportNaira;
      }
      const contribution = paid - cleanerPay - transport;
      const marginPct = paid > 0 ? Math.round((contribution / paid) * 1000) / 10 : 0;
      return { count: rows.length, paid, toBeBalanced, cleanerPay, transport, contribution, marginPct };
    };
    return {
      routine: calc(periodOrders.filter((o) => o.serviceCategory === "ROUTINE")),
      deep: calc(periodOrders.filter((o) => o.serviceCategory === "DEEP_POST_CONSTRUCTION")),
    };
  }, [periodOrders]);

  const periodSupplies = useMemo(
    () =>
      period === "month"
        ? suppliesLedger.items.filter((s) => s.month_key === currentMonthKey)
        : suppliesLedger.items,
    [suppliesLedger.items, period, currentMonthKey]
  );

  const summary = useMemo(() => {
    let revenue = 0;
    let invoicedTotal = 0;
    let toBeBalanced = 0;
    let toBeBalancedCount = 0;
    let terminatedCount = 0;
    let cleanerPay = 0;
    let transport = 0;
    for (const o of categoryOrders) {
      revenue += o.revenueNaira;
      invoicedTotal += o.invoiceTotalNaira;
      toBeBalanced += o.balanceDueNaira;
      if (o.balanceDueNaira > 0) toBeBalancedCount += 1;
      if (o.status === "TERMINATED") terminatedCount += 1;
      cleanerPay += o.cleanerPayoutNaira;
      transport += o.transportSupportNaira;
    }
    const pooledSupplies = periodSupplies.reduce((sum, s) => sum + s.amount_naira, 0);
    const supplies = serviceScope === "all" ? pooledSupplies : 0;
    const contributionBeforeSupplies = revenue - cleanerPay - transport;
    const netProfit = contributionBeforeSupplies - supplies;
    const marginPct = revenue > 0 ? Math.round((netProfit / revenue) * 1000) / 10 : 0;
    const suppliesPct = revenue > 0 ? Math.round((supplies / revenue) * 1000) / 10 : 0;
    return {
      revenue,
      invoicedTotal,
      toBeBalanced,
      toBeBalancedCount,
      terminatedCount,
      cleanerPay,
      transport,
      supplies,
      pooledSupplies,
      suppliesPct,
      contributionBeforeSupplies,
      netProfit,
      marginPct,
    };
  }, [categoryOrders, periodSupplies, serviceScope]);

  const filteredOrders = useMemo(() => {
    if (balanceFilter === "to_be_balanced") {
      return categoryOrders.filter((o) => o.balanceDueNaira > 0);
    }
    if (balanceFilter === "terminated") {
      return categoryOrders.filter((o) => o.status === "TERMINATED");
    }
    return categoryOrders;
  }, [categoryOrders, balanceFilter]);

  async function handleAddSupply(e: React.FormEvent) {
    e.preventDefault();
    const parsedAmt = Math.round(Number(newAmount));
    if (!newItem.trim() || newItem.trim().length < 2) {
      setFeedback({ kind: "err", text: "Enter what supplies you bought (e.g. Hypo, Harpic, mop heads)." });
      return;
    }
    if (!Number.isFinite(parsedAmt) || parsedAmt < 0) {
      setFeedback({ kind: "err", text: "Enter a valid non-negative Naira amount." });
      return;
    }

    setBusy("add");
    setFeedback(null);
    try {
      const res = await fetch("/api/v1/admin/supplies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          item_description: newItem.trim(),
          amount_naira: parsedAmt,
          spent_on: newDate || todayIso,
          notes: newNotes.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!json.ok) {
        setFeedback({ kind: "err", text: json.error?.message ?? "Could not add supplies purchase." });
        return;
      }
      setNewItem("");
      setNewAmount("");
      setNewNotes("");
      setNewDate(todayIso);
      setFeedback({
        kind: "ok",
        text: `Added ${nairaAmount(parsedAmt)} for "${json.data.item_description}". Profit margins recalculated.`,
      });
      router.refresh();
    } catch {
      setFeedback({ kind: "err", text: "Network error while saving supplies purchase." });
    } finally {
      setBusy(null);
    }
  }

  function startEdit(row: SuppliesExpenseRow) {
    setFeedback(null);
    setEditingId(row.id);
    setEditItem(row.item_description);
    setEditAmount(String(row.amount_naira));
    setEditDate(row.spent_on);
    setEditNotes(row.notes ?? "");
  }

  async function saveEdit(id: string) {
    const parsedAmt = Math.round(Number(editAmount));
    if (!editItem.trim() || editItem.trim().length < 2) {
      setFeedback({ kind: "err", text: "Item description is required." });
      return;
    }
    if (!Number.isFinite(parsedAmt) || parsedAmt < 0) {
      setFeedback({ kind: "err", text: "Enter a valid Naira amount." });
      return;
    }
    setBusy(`edit:${id}`);
    setFeedback(null);
    try {
      const res = await fetch(`/api/v1/admin/supplies/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          item_description: editItem.trim(),
          amount_naira: parsedAmt,
          spent_on: editDate || todayIso,
          notes: editNotes.trim() || null,
        }),
      });
      const json = await res.json();
      if (!json.ok) {
        setFeedback({ kind: "err", text: json.error?.message ?? "Could not update entry." });
        return;
      }
      setEditingId(null);
      setFeedback({ kind: "ok", text: `Updated supplies entry to ${nairaAmount(parsedAmt)}.` });
      router.refresh();
    } catch {
      setFeedback({ kind: "err", text: "Network error while updating supplies entry." });
    } finally {
      setBusy(null);
    }
  }

  async function removeEntry(id: string, label: string) {
    setBusy(`del:${id}`);
    setFeedback(null);
    try {
      const res = await fetch(`/api/v1/admin/supplies/${id}`, { method: "DELETE" });
      const json = await res.json();
      if (!json.ok) {
        setFeedback({ kind: "err", text: json.error?.message ?? "Could not delete entry." });
        return;
      }
      setFeedback({ kind: "ok", text: `Removed "${label}" and recalculated overall profit.` });
      router.refresh();
    } catch {
      setFeedback({ kind: "err", text: "Network error while removing entry." });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="ops-band">
      {/* Shared Period Selector Bar */}
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <div>
          <div className="ops-section-eyebrow">Order Economics</div>
          <h2 className="ops-section-title" style={{ fontSize: 20 }}>
            Pooled Supplies Spend &amp; Profit Margins
          </h2>
        </div>

        <div className="ops-segment" role="group" aria-label="Financial period filter">
          <button
            type="button"
            className={`ops-segment-btn ${period === "all" ? "is-active" : ""}`}
            onClick={() => setPeriod("all")}
          >
            All Time ({orders.length} orders)
          </button>
          <button
            type="button"
            className={`ops-segment-btn ${period === "month" ? "is-active" : ""}`}
            onClick={() => setPeriod("month")}
          >
            {currentMonthLabel}
          </button>
        </div>
      </div>

      {!suppliesLedger.schemaReady && (
        <div className="notice error" style={{ margin: 0 }}>
          Run migration <code>0026_pooled_supplies_and_transport.sql</code> in Supabase SQL Editor to enable saving
          supplies purchases and optional transport support.
        </div>
      )}

      {feedback && (
        <div className={`notice ${feedback.kind === "err" ? "error" : "info"}`} style={{ margin: 0 }}>
          {feedback.text}
        </div>
      )}

      {/* SECTION 1: SHARED / POOLED SUPPLIES SPEND LEDGER */}
      <section className="ops-fin-card" id="supplies-tracker">
        <div className="ops-fin-head">
          <div>
            <div className="ops-section-eyebrow">Section 1 · Pooled Supplies Ledger</div>
            <h3 className="ops-section-title">Supplies Purchases (Calculated Altogether)</h3>
            <p className="muted" style={{ margin: "3px 0 0", fontSize: 13 }}>
              Log every supplies purchase here as you buy. Individual jobs calculate the full <strong>70% cleaner pool</strong>{" "}
              with zero supplies deducted — total supplies spend is subtracted from Cleanse&apos;s overall Net Profit automatically.
            </p>
          </div>
        </div>

        <div className="ops-fin-strip">
          <div className="ops-fin-stat">
            <span className="ops-fin-stat-label">
              {period === "month" ? `Supplies (${currentMonthLabel})` : "Total Supplies Spent"}
            </span>
            <span className="ops-fin-stat-val">{nairaAmount(summary.supplies)}</span>
            <span className="ops-fin-stat-sub">
              {periodSupplies.length} {periodSupplies.length === 1 ? "purchase" : "purchases"} logged
            </span>
          </div>
          <div className="ops-fin-stat">
            <span className="ops-fin-stat-label">Supplies % of Revenue</span>
            <span className="ops-fin-stat-val">{summary.suppliesPct}%</span>
            <span className="ops-fin-stat-sub">Of {nairaAmount(summary.revenue)} revenue</span>
          </div>
          <div className="ops-fin-stat">
            <span className="ops-fin-stat-label">This Month ({currentMonthLabel})</span>
            <span className="ops-fin-stat-val">{nairaAmount(suppliesLedger.totalThisMonthNaira)}</span>
            <span className="ops-fin-stat-sub">All-time: {nairaAmount(suppliesLedger.totalAllTimeNaira)}</span>
          </div>
          <div className="ops-fin-stat is-accent">
            <span className="ops-fin-stat-label">Net Profit (After Supplies)</span>
            <span className="ops-fin-stat-val">{nairaAmount(summary.netProfit)}</span>
            <span className="ops-fin-stat-sub">
              <strong>{summary.marginPct}%</strong> overall margin
            </span>
          </div>
        </div>

        {/* Quick Add Purchase Form */}
        <form
          onSubmit={handleAddSupply}
          style={{
            background: "#FAF9FC",
            border: "1px solid #E5DDF5",
            borderRadius: 12,
            padding: 16,
            marginBottom: 16,
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
            gap: 10,
            alignItems: "end",
          }}
        >
          <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
            <span style={{ fontWeight: 700, color: "#1A0D33" }}>What did you buy? *</span>
            <input
              type="text"
              value={newItem}
              onChange={(e) => setNewItem(e.target.value)}
              placeholder="e.g. Hypo, Harpic, degreaser, mop heads"
              required
              style={{
                padding: "9px 10px",
                borderRadius: 8,
                border: "1px solid var(--border)",
                background: "#FFFFFF",
                fontSize: 13,
              }}
            />
          </label>

          <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
            <span style={{ fontWeight: 700, color: "#1A0D33" }}>Amount Spent (₦) *</span>
            <input
              type="number"
              min={0}
              step={100}
              value={newAmount}
              onChange={(e) => setNewAmount(e.target.value)}
              placeholder="e.g. 12500"
              required
              style={{
                padding: "9px 10px",
                borderRadius: 8,
                border: "1px solid var(--border)",
                background: "#FFFFFF",
                fontSize: 13,
              }}
            />
          </label>

          <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
            <span style={{ fontWeight: 700, color: "#1A0D33" }}>Date Purchased</span>
            <input
              type="date"
              value={newDate}
              onChange={(e) => setNewDate(e.target.value)}
              style={{
                padding: "9px 10px",
                borderRadius: 8,
                border: "1px solid var(--border)",
                background: "#FFFFFF",
                fontSize: 13,
              }}
            />
          </label>

          <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
            <span style={{ fontWeight: 700, color: "#1A0D33" }}>Note / Vendor (optional)</span>
            <input
              type="text"
              value={newNotes}
              onChange={(e) => setNewNotes(e.target.value)}
              placeholder="e.g. Bulk pack from Bodija market"
              style={{
                padding: "9px 10px",
                borderRadius: 8,
                border: "1px solid var(--border)",
                background: "#FFFFFF",
                fontSize: 13,
              }}
            />
          </label>

          <button
            type="submit"
            className="btn-primary"
            disabled={busy !== null || !suppliesLedger.schemaReady}
            style={{ padding: "10px 16px", fontSize: 13, borderRadius: 9, whiteSpace: "nowrap" }}
          >
            {busy === "add" ? "Adding…" : "+ Add Supplies Spend"}
          </button>
        </form>

        <div className="ops-fin-table-wrap">
          <table className="ops-fin-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Item / Purchase Description</th>
                <th>Notes</th>
                <th className="ops-num">Amount</th>
                <th style={{ textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {periodSupplies.length === 0 && (
                <tr>
                  <td colSpan={5} style={{ textAlign: "center", padding: 24, color: "var(--mid-gray)" }}>
                    No supplies purchases logged yet in this period. Use the form above to add your first supplies spend.
                  </td>
                </tr>
              )}
              {periodSupplies.map((item) => {
                const isEditing = editingId === item.id;
                return (
                  <Fragment key={item.id}>
                    <tr>
                      <td style={{ whiteSpace: "nowrap", fontSize: 13 }}>{shortDate(item.spent_on)}</td>
                      <td style={{ fontWeight: 600, color: "#1A0D33" }}>{item.item_description}</td>
                      <td className="muted" style={{ fontSize: 12.5 }}>{item.notes || "—"}</td>
                      <td
                        className="ops-num"
                        style={{ fontFamily: "var(--font-header)", fontWeight: 600, color: "#991b1b" }}
                      >
                        -{nairaAmount(item.amount_naira)}
                      </td>
                      <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                        <div style={{ display: "inline-flex", gap: 6 }}>
                          <button
                            type="button"
                            className="ops-quick-btn"
                            disabled={busy !== null}
                            onClick={() => (isEditing ? setEditingId(null) : startEdit(item))}
                            style={{ fontSize: 12, padding: "5px 10px" }}
                          >
                            {isEditing ? "Close" : "Edit"}
                          </button>
                          <button
                            type="button"
                            className="ops-quick-btn"
                            disabled={busy !== null}
                            onClick={() => removeEntry(item.id, item.item_description)}
                            style={{ fontSize: 12, padding: "5px 10px", color: "#991b1b" }}
                          >
                            {busy === `del:${item.id}` ? "…" : "Delete"}
                          </button>
                        </div>
                      </td>
                    </tr>
                    {isEditing && (
                      <tr>
                        <td colSpan={5} style={{ padding: "10px 14px", background: "#FAF9FC" }}>
                          <div
                            style={{
                              display: "grid",
                              gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                              gap: 8,
                              alignItems: "end",
                            }}
                          >
                            <input
                              type="text"
                              value={editItem}
                              onChange={(e) => setEditItem(e.target.value)}
                              placeholder="Item description"
                              style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid var(--border)", fontSize: 13 }}
                            />
                            <input
                              type="number"
                              min={0}
                              step={100}
                              value={editAmount}
                              onChange={(e) => setEditAmount(e.target.value)}
                              placeholder="Amount (₦)"
                              style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid var(--border)", fontSize: 13 }}
                            />
                            <input
                              type="date"
                              value={editDate}
                              onChange={(e) => setEditDate(e.target.value)}
                              style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid var(--border)", fontSize: 13 }}
                            />
                            <input
                              type="text"
                              value={editNotes}
                              onChange={(e) => setEditNotes(e.target.value)}
                              placeholder="Notes (optional)"
                              style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid var(--border)", fontSize: 13 }}
                            />
                            <button
                              type="button"
                              className="btn-primary"
                              disabled={busy !== null}
                              onClick={() => saveEdit(item.id)}
                              style={{ padding: "8px 14px", fontSize: 12.5, borderRadius: 8 }}
                            >
                              {busy === `edit:${item.id}` ? "Saving…" : "Save"}
                            </button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
            {periodSupplies.length > 0 && (
              <tfoot>
                <tr>
                  <td colSpan={3}>Total Pooled Supplies Spend ({periodSupplies.length} entries)</td>
                  <td className="ops-num" style={{ color: "#991b1b" }}>-{nairaAmount(summary.supplies)}</td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>

      {/* SECTION 2: PROFIT MARGIN BY ORDER & OVERALL NET PROFIT */}
      <section className="ops-fin-card" id="profit-margin">
        <div className="ops-fin-head" style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
          <div>
            <div className="ops-section-eyebrow">Section 2 · Profitability</div>
            <h3 className="ops-section-title">Profit Margin per Order &amp; Net Profit</h3>
            <p className="muted" style={{ margin: "3px 0 0", fontSize: 13 }}>
              Routine Cleaning money (recurring 70% pool) is separated from Deep &amp; Post-Construction money
              (one-off/custom worker pay). Counts <strong>Paid Monies</strong> collected minus Cleaner Cut &amp;
              Transport.
            </p>
          </div>
          <div className="ops-segment" role="group" aria-label="Service category filter">
            <button
              type="button"
              className={`ops-segment-btn ${serviceScope === "all" ? "is-active" : ""}`}
              onClick={() => setServiceScope("all")}
            >
              All ({periodOrders.length})
            </button>
            <button
              type="button"
              className={`ops-segment-btn ${serviceScope === "ROUTINE" ? "is-active" : ""}`}
              onClick={() => setServiceScope("ROUTINE")}
            >
              Routine ({serviceSplit.routine.count})
            </button>
            <button
              type="button"
              className={`ops-segment-btn ${serviceScope === "DEEP_POST_CONSTRUCTION" ? "is-active" : ""}`}
              onClick={() => setServiceScope("DEEP_POST_CONSTRUCTION")}
            >
              Deep &amp; Post-Con ({serviceSplit.deep.count})
            </button>
          </div>
        </div>

        {/* Routine vs Deep & Post-Construction Money Split */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
            gap: 12,
            marginBottom: 14,
          }}
        >
          <button
            type="button"
            onClick={() => setServiceScope((prev) => (prev === "ROUTINE" ? "all" : "ROUTINE"))}
            style={{
              textAlign: "left",
              cursor: "pointer",
              padding: "14px 16px",
              borderRadius: 12,
              border: serviceScope === "ROUTINE" ? "2px solid #3A1D6D" : "1px solid var(--border)",
              background: serviceScope === "ROUTINE" ? "#F5F0FF" : "#FAF9FC",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 11.5, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.04em", color: "#3A1D6D" }}>
                Routine Cleaning Money
              </span>
              <span className="pill neutral">{serviceSplit.routine.count} orders</span>
            </div>
            <div style={{ fontFamily: "var(--font-header)", fontSize: 22, fontWeight: 800, color: "#1A0D33", marginTop: 4 }}>
              {nairaAmount(serviceSplit.routine.paid)}
              <span className="muted" style={{ fontSize: 12.5, fontWeight: 600, marginLeft: 6 }}>paid</span>
            </div>
            <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>
              Cleaners: -{nairaAmount(serviceSplit.routine.cleanerPay)} · Contribution:{" "}
              <strong style={{ color: "#065f46" }}>
                {nairaAmount(serviceSplit.routine.contribution)} ({serviceSplit.routine.marginPct}%)
              </strong>
              {serviceSplit.routine.toBeBalanced > 0 && (
                <> · To balance: <strong style={{ color: "#92400E" }}>{nairaAmount(serviceSplit.routine.toBeBalanced)}</strong></>
              )}
            </div>
          </button>

          <button
            type="button"
            onClick={() =>
              setServiceScope((prev) => (prev === "DEEP_POST_CONSTRUCTION" ? "all" : "DEEP_POST_CONSTRUCTION"))
            }
            style={{
              textAlign: "left",
              cursor: "pointer",
              padding: "14px 16px",
              borderRadius: 12,
              border: serviceScope === "DEEP_POST_CONSTRUCTION" ? "2px solid #92400E" : "1px solid #FDE68A",
              background: serviceScope === "DEEP_POST_CONSTRUCTION" ? "#FEF3C7" : "#FFFBEB",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 11.5, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.04em", color: "#92400E" }}>
                Deep &amp; Post-Construction Money
              </span>
              <span className="pill neutral">{serviceSplit.deep.count} orders</span>
            </div>
            <div style={{ fontFamily: "var(--font-header)", fontSize: 22, fontWeight: 800, color: "#1A0D33", marginTop: 4 }}>
              {nairaAmount(serviceSplit.deep.paid)}
              <span className="muted" style={{ fontSize: 12.5, fontWeight: 600, marginLeft: 6 }}>paid</span>
            </div>
            <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>
              Workers: -{nairaAmount(serviceSplit.deep.cleanerPay)} · Contribution:{" "}
              <strong style={{ color: "#065f46" }}>
                {nairaAmount(serviceSplit.deep.contribution)} ({serviceSplit.deep.marginPct}%)
              </strong>
              {serviceSplit.deep.toBeBalanced > 0 && (
                <> · To balance: <strong style={{ color: "#92400E" }}>{nairaAmount(serviceSplit.deep.toBeBalanced)}</strong></>
              )}
            </div>
          </button>
        </div>

        <div className="ops-fin-strip">
          <div className="ops-fin-stat">
            <span className="ops-fin-stat-label">
              {serviceScope === "ROUTINE"
                ? "Routine Paid Monies"
                : serviceScope === "DEEP_POST_CONSTRUCTION"
                  ? "Deep/Post-Con Paid Monies"
                  : "Paid Monies (Collected)"}
            </span>
            <span className="ops-fin-stat-val">{nairaAmount(summary.revenue)}</span>
            <span className="ops-fin-stat-sub">
              of {nairaAmount(summary.invoicedTotal)} invoiced ({categoryOrders.length} orders)
            </span>
          </div>
          <button
            type="button"
            id="to-be-balanced"
            onClick={() =>
              setBalanceFilter((prev) => (prev === "to_be_balanced" ? "all" : "to_be_balanced"))
            }
            className="ops-fin-stat"
            style={{
              textAlign: "left",
              cursor: "pointer",
              background: summary.toBeBalanced > 0 ? "#FEF3C7" : undefined,
              borderColor: balanceFilter === "to_be_balanced" ? "#92400E" : summary.toBeBalanced > 0 ? "#FDE68A" : undefined,
            }}
          >
            <span className="ops-fin-stat-label" style={{ color: summary.toBeBalanced > 0 ? "#92400E" : undefined }}>
              To Be Balanced
            </span>
            <span className="ops-fin-stat-val" style={{ color: summary.toBeBalanced > 0 ? "#92400E" : undefined }}>
              {nairaAmount(summary.toBeBalanced)}
            </span>
            <span className="ops-fin-stat-sub" style={{ color: summary.toBeBalanced > 0 ? "#92400E" : undefined }}>
              {summary.toBeBalancedCount} {summary.toBeBalancedCount === 1 ? "order" : "orders"} awaiting balance ·{" "}
              {balanceFilter === "to_be_balanced" ? "Showing filtered (click to reset)" : "Click to filter"}
            </span>
          </button>
          <div className="ops-fin-stat">
            <span className="ops-fin-stat-label">
              {serviceScope === "all" ? "Cleaner + Transport + Supplies" : "Cleaner + Transport"}
            </span>
            <span className="ops-fin-stat-val">
              {nairaAmount(summary.cleanerPay + summary.transport + summary.supplies)}
            </span>
            <span className="ops-fin-stat-sub">
              Cleaners {nairaAmount(summary.cleanerPay)} · Transport {nairaAmount(summary.transport)}
              {serviceScope === "all"
                ? ` · Supplies ${nairaAmount(summary.supplies)}`
                : ` · Shared supplies (${nairaAmount(summary.pooledSupplies)}) under All`}
            </span>
          </div>
          <div className="ops-fin-stat is-accent">
            <span className="ops-fin-stat-label">
              {serviceScope === "all" ? "Cleanse Net Profit (on Paid)" : "Category Contribution (Before Supplies)"}
            </span>
            <span className="ops-fin-stat-val">{nairaAmount(summary.netProfit)}</span>
            <span className="ops-fin-stat-sub">
              <strong>{summary.marginPct}%</strong> margin on paid monies
            </span>
          </div>
        </div>

        <div className="ops-chips" role="tablist" aria-label="Order balance filter" style={{ marginBottom: 14 }}>
          <button
            type="button"
            role="tab"
            aria-selected={balanceFilter === "all"}
            className={`ops-chip ${balanceFilter === "all" ? "is-active" : ""}`}
            onClick={() => setBalanceFilter("all")}
          >
            All ({categoryOrders.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={balanceFilter === "to_be_balanced"}
            className={`ops-chip ${balanceFilter === "to_be_balanced" ? "is-active" : ""}`}
            onClick={() => setBalanceFilter("to_be_balanced")}
          >
            To Be Balanced ({summary.toBeBalancedCount})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={balanceFilter === "terminated"}
            className={`ops-chip ${balanceFilter === "terminated" ? "is-active" : ""}`}
            onClick={() => setBalanceFilter("terminated")}
          >
            Terminated ({summary.terminatedCount})
          </button>
        </div>

        <div className="ops-fin-table-wrap">
          <table className="ops-fin-table">
            <thead>
              <tr>
                <th>Order &amp; Client</th>
                <th>Status &amp; Served</th>
                <th className="ops-num">Paid Monies</th>
                <th className="ops-num">To Be Balanced</th>
                <th className="ops-num">Cleaner Pay</th>
                <th className="ops-num">Transport</th>
                <th className="ops-num">Order Share</th>
                <th className="ops-num">Margin</th>
              </tr>
            </thead>
            <tbody>
              {filteredOrders.length === 0 && (
                <tr>
                  <td colSpan={8} style={{ textAlign: "center", padding: 28, color: "var(--mid-gray)" }}>
                    No orders match this filter in the selected period.
                  </td>
                </tr>
              )}
              {filteredOrders.map((row) => {
                const clampedWidth = Math.max(0, Math.min(100, row.profitMarginPct));
                return (
                  <tr key={row.jobId}>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <Link
                          href={`/admin/jobs/${row.jobId}`}
                          prefetch={true}
                          style={{
                            fontFamily: "var(--font-header)",
                            fontWeight: 600,
                            color: "var(--primary-purple)",
                            textDecoration: "none",
                          }}
                        >
                          {row.invoiceNumber}
                        </Link>
                        <span
                          style={{
                            fontSize: 10.5,
                            fontWeight: 700,
                            padding: "1px 6px",
                            borderRadius: 999,
                            background: row.serviceCategory === "ROUTINE" ? "#F3EEFF" : "#FEF3C7",
                            color: row.serviceCategory === "ROUTINE" ? "#3A1D6D" : "#92400E",
                          }}
                        >
                          {row.serviceCategory === "ROUTINE" ? "Routine" : "Deep / Post-Con"}
                        </span>
                      </div>
                      <div style={{ fontWeight: 700, fontSize: 13.5, color: "var(--deep-purple)" }}>
                        {row.clientName}
                      </div>
                      <div className="muted" style={{ fontSize: 12 }}>
                        {row.serviceName} · {row.propertyBedrooms}BR
                      </div>
                    </td>
                    <td>
                      <StatusBadge status={humanJobStatus(row.status)} />
                      <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                        {row.visitsServed} / {row.sessionsCount} served
                      </div>
                    </td>
                    <td className="ops-num" style={{ fontWeight: 600, color: "var(--deep-purple)" }}>
                      <div>{nairaAmount(row.revenueNaira)}</div>
                      {row.revenueNaira < row.invoiceTotalNaira && (
                        <div className="muted" style={{ fontSize: 11 }}>
                          of {nairaAmount(row.invoiceTotalNaira)}
                        </div>
                      )}
                    </td>
                    <td className="ops-num">
                      {row.status === "TERMINATED" ? (
                        <div>
                          <span style={{ fontWeight: 600, color: "var(--mid-gray)" }}>₦0</span>
                          {row.waivedBalanceNaira > 0 && (
                            <div className="muted" style={{ fontSize: 11 }}>
                              Waived {nairaAmount(row.waivedBalanceNaira)}
                            </div>
                          )}
                        </div>
                      ) : row.balanceDueNaira > 0 ? (
                        <div>
                          <span
                            style={{
                              fontWeight: 700,
                              color: "#92400E",
                              background: "#FEF3C7",
                              padding: "2px 7px",
                              borderRadius: 6,
                              display: "inline-block",
                            }}
                          >
                            {nairaAmount(row.balanceDueNaira)}
                          </span>
                        </div>
                      ) : (
                        <span style={{ color: "#065f46", fontWeight: 600, fontSize: 12 }}>Cleared (100%)</span>
                      )}
                    </td>
                    <td className="ops-num">
                      <div>-{nairaAmount(row.cleanerPayoutNaira)}</div>
                      {row.hasLockedPayoutOverride && (
                        <div className="muted" style={{ fontSize: 11 }}>
                          Paid locked
                        </div>
                      )}
                    </td>
                    <td className="ops-num">
                      {row.transportSupportNaira > 0 ? (
                        <div>
                          <span style={{ color: "#92400e", fontWeight: 600 }}>
                            -{nairaAmount(row.transportSupportNaira)}
                          </span>
                          {row.transportSupportNote && (
                            <div className="muted" style={{ fontSize: 11 }}>
                              {row.transportSupportNote}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="muted" style={{ fontSize: 12 }}>—</span>
                      )}
                    </td>
                    <td className="ops-num">
                      <div
                        style={{
                          fontFamily: "var(--font-header)",
                          fontWeight: 600,
                          color: row.netProfitNaira >= 0 ? "#065f46" : "#991b1b",
                        }}
                      >
                        {nairaAmount(row.netProfitNaira)}
                      </div>
                      {row.sessionsCount > 1 && row.visitsServed < row.sessionsCount && (
                        <div className="muted" style={{ fontSize: 11 }}>
                          Realized: {nairaAmount(row.realizedProfitNaira)}
                        </div>
                      )}
                    </td>
                    <td className="ops-num">
                      <div className="ops-margin-cell">
                        <StatusBadge
                          status={{
                            label: `${row.profitMarginPct}%`,
                            tone: marginBadgeTone(row.profitMarginPct),
                          }}
                        />
                        <div className="ops-margin-bar" aria-hidden="true">
                          <div
                            className={`ops-margin-fill ${marginToneClass(row.profitMarginPct)}`}
                            style={{ width: `${clampedWidth}%` }}
                          />
                        </div>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            {categoryOrders.length > 0 && (
              <tfoot>
                <tr>
                  <td colSpan={2}>
                    {serviceScope === "all"
                      ? "Subtotal (before shared supplies)"
                      : serviceScope === "ROUTINE"
                        ? "Routine Cleaning Total (before shared supplies)"
                        : "Deep & Post-Construction Total (before shared supplies)"}
                  </td>
                  <td className="ops-num">{nairaAmount(summary.revenue)}</td>
                  <td className="ops-num" style={{ color: summary.toBeBalanced > 0 ? "#92400E" : undefined }}>
                    {nairaAmount(summary.toBeBalanced)}
                  </td>
                  <td className="ops-num">-{nairaAmount(summary.cleanerPay)}</td>
                  <td className="ops-num">-{nairaAmount(summary.transport)}</td>
                  <td className="ops-num">{nairaAmount(summary.contributionBeforeSupplies)}</td>
                  <td className="ops-num">
                    {summary.revenue > 0
                      ? `${Math.round((summary.contributionBeforeSupplies / summary.revenue) * 1000) / 10}%`
                      : "0%"}
                  </td>
                </tr>
                {serviceScope === "all" && (
                  <>
                    <tr>
                      <td colSpan={6}>Less: Pooled Supplies Spend ({periodSupplies.length} purchases)</td>
                      <td className="ops-num" style={{ color: "#991b1b" }}>-{nairaAmount(summary.supplies)}</td>
                      <td className="ops-num">-{summary.suppliesPct}%</td>
                    </tr>
                    <tr>
                      <td colSpan={6}>Final Cleanse Net Profit (on Paid Monies)</td>
                      <td
                        className="ops-num"
                        style={{ color: summary.netProfit >= 0 ? "#065f46" : "#991b1b", fontSize: 15 }}
                      >
                        {nairaAmount(summary.netProfit)}
                      </td>
                      <td className="ops-num" style={{ fontSize: 15 }}>{summary.marginPct}%</td>
                    </tr>
                  </>
                )}
              </tfoot>
            )}
          </table>
        </div>
      </section>
    </div>
  );
}
