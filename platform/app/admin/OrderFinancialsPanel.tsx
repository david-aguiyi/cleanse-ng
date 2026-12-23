"use client";

import Link from "next/link";
import { Fragment, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { OrderFinancialRow } from "@/domain/admin/overview-service";
import { computeInvoiceJobEconomics } from "@/domain/job/pricing";
import StatusBadge from "./_components/StatusBadge";
import { humanJobStatus, nairaAmount, shortDate } from "./format";

type PeriodScope = "all" | "month";
type SuppliesFilter = "all" | "pending" | "variable" | "fixed";

interface Props {
  orders: OrderFinancialRow[];
  currentMonthKey: string;
  currentMonthLabel: string;
}

function suppliesBadge(row: OrderFinancialRow): { label: string; tone: "neutral" | "amber" | "green" } {
  if (row.suppliesIsFixed) return { label: "Fixed tier", tone: "neutral" };
  if (row.suppliesStatus === "FINALIZED") return { label: "Actual saved", tone: "green" };
  return { label: "Pending actual", tone: "amber" };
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
  currentMonthKey,
  currentMonthLabel,
}: Props) {
  const router = useRouter();
  const [period, setPeriod] = useState<PeriodScope>("all");
  const [suppliesFilter, setSuppliesFilter] = useState<SuppliesFilter>("all");
  const [editingJobId, setEditingJobId] = useState<string | null>(null);
  const [amountInput, setAmountInput] = useState<string>("");
  const [notesInput, setNotesInput] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const periodOrders = useMemo(() => {
    if (period === "month") {
      return orders.filter((o) => o.monthKey === currentMonthKey);
    }
    return orders;
  }, [orders, period, currentMonthKey]);

  const suppliesSummary = useMemo(() => {
    let total = 0;
    let fixed = 0;
    let variable = 0;
    let pendingCount = 0;
    for (const o of periodOrders) {
      total += o.suppliesTotalNaira;
      if (o.suppliesIsFixed) fixed += o.suppliesTotalNaira;
      else {
        variable += o.suppliesTotalNaira;
        if (o.suppliesStatus === "PENDING") pendingCount += 1;
      }
    }
    return { total, fixed, variable, pendingCount };
  }, [periodOrders]);

  const marginSummary = useMemo(() => {
    let revenue = 0;
    let supplies = 0;
    let cleanerPay = 0;
    let profit = 0;
    for (const o of periodOrders) {
      revenue += o.revenueNaira;
      supplies += o.suppliesTotalNaira;
      cleanerPay += o.cleanerPayoutNaira;
      profit += o.netProfitNaira;
    }
    const marginPct = revenue > 0 ? Math.round((profit / revenue) * 1000) / 10 : 0;
    return { revenue, supplies, cleanerPay, profit, marginPct };
  }, [periodOrders]);

  const filteredSupplyOrders = useMemo(() => {
    switch (suppliesFilter) {
      case "pending":
        return periodOrders.filter((o) => !o.suppliesIsFixed && o.suppliesStatus === "PENDING");
      case "variable":
        return periodOrders.filter((o) => !o.suppliesIsFixed);
      case "fixed":
        return periodOrders.filter((o) => o.suppliesIsFixed);
      default:
        return periodOrders;
    }
  }, [periodOrders, suppliesFilter]);

  function openEditor(row: OrderFinancialRow) {
    setFeedback(null);
    setEditingJobId(row.jobId);
    const initial =
      row.suppliesActualTotalNaira != null ? row.suppliesActualTotalNaira : row.suppliesTotalNaira;
    setAmountInput(String(initial));
    setNotesInput(row.suppliesNotes ?? "");
  }

  function closeEditor() {
    setEditingJobId(null);
    setAmountInput("");
    setNotesInput("");
  }

  async function saveSupplies(row: OrderFinancialRow) {
    const parsed = Math.round(Number(amountInput));
    if (!Number.isFinite(parsed) || parsed < 0) {
      setFeedback({ kind: "err", text: "Enter a valid non-negative naira amount for supplies." });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/v1/admin/jobs/${row.jobId}/supplies`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actual_supplies_naira: parsed,
          supplies_notes: notesInput.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!json.ok) {
        setFeedback({ kind: "err", text: json.error?.message ?? "Could not update supplies cost." });
        return;
      }

      const d = json.data;
      const lockedMsg = d.locked_paid_preserved
        ? " Paid cleaner receipts were preserved; Cleanse profit reflects actual payout."
        : d.unpaid_earnings_recalculated > 0
          ? ` Recalculated ${d.unpaid_earnings_recalculated} unpaid payout ${
              d.unpaid_earnings_recalculated === 1 ? "entry" : "entries"
            }.`
          : "";

      setFeedback({
        kind: "ok",
        text: `Updated ${row.invoiceNumber} supplies to ${nairaAmount(parsed)} (Net profit: ${nairaAmount(
          d.margin.netProfitNaira
        )}, ${d.margin.profitMarginPct}% margin).${lockedMsg}`,
      });
      closeEditor();
      router.refresh();
    } catch {
      setFeedback({ kind: "err", text: "Network error while recalculating supplies." });
    } finally {
      setSaving(false);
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
            Supplies Spend &amp; Profit Margins
          </h2>
        </div>

        <div className="ops-segment" role="group" aria-label="Financial period filter">
          <button
            type="button"
            className={`ops-segment-btn ${period === "all" ? "is-active" : ""}`}
            onClick={() => setPeriod("all")}
          >
            All Orders ({orders.length})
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

      {feedback && (
        <div className={`notice ${feedback.kind === "err" ? "error" : "info"}`} style={{ margin: 0 }}>
          {feedback.text}
        </div>
      )}

      {/* SECTION 1: SUPPLIES BUDGET & SPEND TRACKER */}
      <section className="ops-fin-card" id="supplies-tracker">
        <div className="ops-fin-head">
          <div>
            <div className="ops-section-eyebrow">Section 1 · Supplies Spend</div>
            <h3 className="ops-section-title">Supplies Budget &amp; Actual Spend per Order</h3>
            <p className="muted" style={{ margin: "3px 0 0", fontSize: 13 }}>
              Regular cleaning uses fixed tiers (₦800 for 1–2BR · ₦1,500 for 3–5BR per visit). Deep, Move-in/Move-out,
              and Post-Fumigation start at ₦0 and can be updated &amp; recalculated once the service is done.
            </p>
          </div>
        </div>

        <div className="ops-fin-strip">
          <div className="ops-fin-stat">
            <span className="ops-fin-stat-label">Total Supplies Spend</span>
            <span className="ops-fin-stat-val">{nairaAmount(suppliesSummary.total)}</span>
            <span className="ops-fin-stat-sub">Across {periodOrders.length} confirmed orders</span>
          </div>
          <div className="ops-fin-stat">
            <span className="ops-fin-stat-label">Regular (Fixed Tiers)</span>
            <span className="ops-fin-stat-val">{nairaAmount(suppliesSummary.fixed)}</span>
            <span className="ops-fin-stat-sub">₦800 / ₦1,500 per clean</span>
          </div>
          <div className="ops-fin-stat">
            <span className="ops-fin-stat-label">Special Cleans (Variable)</span>
            <span className="ops-fin-stat-val">{nairaAmount(suppliesSummary.variable)}</span>
            <span className="ops-fin-stat-sub">Deep · Move-in · Fumigation</span>
          </div>
          <div className={`ops-fin-stat ${suppliesSummary.pendingCount > 0 ? "is-warn" : ""}`}>
            <span className="ops-fin-stat-label">Awaiting Actual Cost</span>
            <span className="ops-fin-stat-val">{suppliesSummary.pendingCount}</span>
            <span className="ops-fin-stat-sub">
              {suppliesSummary.pendingCount > 0
                ? "Non-regular orders needing update"
                : "All special orders finalized"}
            </span>
          </div>
        </div>

        <div className="ops-chips">
          {(
            [
              ["all", "All Orders", periodOrders.length],
              ["pending", "Needs Actual Cost", suppliesSummary.pendingCount],
              ["variable", "Variable (Special)", periodOrders.filter((o) => !o.suppliesIsFixed).length],
              ["fixed", "Fixed (Regular)", periodOrders.filter((o) => o.suppliesIsFixed).length],
            ] as const
          ).map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              onClick={() => setSuppliesFilter(key)}
              className={`ops-chip ${suppliesFilter === key ? "is-active" : ""}`}
            >
              <span>{label}</span>
              <span className="ops-chip-count">{count}</span>
            </button>
          ))}
        </div>

        <div className="ops-fin-table-wrap">
          <table className="ops-fin-table">
            <thead>
              <tr>
                <th>Order &amp; Client</th>
                <th>Service</th>
                <th>Order Status</th>
                <th>Supplies Rule</th>
                <th className="ops-num">Supplies Spend</th>
                <th style={{ textAlign: "right" }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredSupplyOrders.length === 0 && (
                <tr>
                  <td colSpan={6} style={{ textAlign: "center", padding: 28, color: "var(--mid-gray)" }}>
                    No orders match this filter.
                  </td>
                </tr>
              )}
              {filteredSupplyOrders.map((row) => {
                const sBadge = suppliesBadge(row);
                const isEditing = editingJobId === row.jobId;
                const previewVal = Math.max(0, Math.round(Number(amountInput) || 0));
                const previewPerVisit = Math.round(previewVal / Math.max(1, row.sessionsCount));
                const previewEcon = isEditing
                  ? computeInvoiceJobEconomics({
                      totalNaira: row.revenueNaira,
                      sessionsCount: row.sessionsCount,
                      bedrooms: row.propertyBedrooms,
                      serviceName: row.serviceName,
                      suppliesOverridePerVisitNaira: previewPerVisit,
                    })
                  : null;
                const previewProfit = previewEcon
                  ? row.paidEarningsNaira > 0
                    ? row.revenueNaira - previewVal - row.paidEarningsNaira
                    : row.revenueNaira - previewVal - previewEcon.planCleanerCutNaira
                  : 0;
                const previewMargin =
                  row.revenueNaira > 0 ? Math.round((previewProfit / row.revenueNaira) * 1000) / 10 : 0;

                return (
                  <Fragment key={row.jobId}>
                    <tr>
                      <td>
                        <Link
                          href={`/admin/jobs/${row.jobId}`} prefetch={true}
                          style={{ fontFamily: "var(--font-header)", fontWeight: 600, color: "var(--primary-purple)", textDecoration: "none" }}
                        >
                          {row.invoiceNumber}
                        </Link>
                        <div style={{ fontWeight: 700, fontSize: 13.5, color: "var(--deep-purple)" }}>
                          {row.clientName}
                        </div>
                        <div className="muted" style={{ fontSize: 12 }}>
                          {row.clientArea} · {shortDate(row.dateLabel)}
                        </div>
                      </td>
                      <td>
                        <div style={{ fontWeight: 600, color: "var(--charcoal)" }}>{row.serviceName}</div>
                        <div className="muted" style={{ fontSize: 12 }}>
                          {row.propertyBedrooms}BR · {row.sessionsCount}{" "}
                          {row.sessionsCount === 1 ? "visit" : "visits"}
                        </div>
                      </td>
                      <td>
                        <StatusBadge status={humanJobStatus(row.status)} />
                      </td>
                      <td>
                        <StatusBadge status={{ label: sBadge.label, tone: sBadge.tone }} />
                        {row.suppliesNotes && (
                          <div className="muted" style={{ fontSize: 11.5, marginTop: 4, maxWidth: 220 }}>
                            {row.suppliesNotes}
                          </div>
                        )}
                      </td>
                      <td className="ops-num">
                        <div style={{ fontFamily: "var(--font-header)", fontWeight: 600, color: "var(--deep-purple)" }}>
                          {nairaAmount(row.suppliesTotalNaira)}
                        </div>
                        {row.sessionsCount > 1 && (
                          <div className="muted" style={{ fontSize: 11.5 }}>
                            {row.suppliesIsFixed
                              ? `${Math.max(1, Math.ceil(row.sessionsCount / 4))}× kit (${nairaAmount(row.suppliesPerVisitNaira)}/visit)`
                              : `${nairaAmount(row.suppliesPerVisitNaira)} / visit`}
                          </div>
                        )}
                      </td>
                      <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                        {row.suppliesIsFixed ? (
                          <span className="muted" style={{ fontSize: 12 }}>
                            Auto tier
                          </span>
                        ) : (
                          <button
                            type="button"
                            className={`ops-quick-btn ${row.suppliesStatus === "PENDING" ? "is-primary" : ""}`}
                            onClick={() => (isEditing ? closeEditor() : openEditor(row))}
                            style={{ fontSize: 12, padding: "6px 11px" }}
                          >
                            {isEditing
                              ? "Close"
                              : row.suppliesStatus === "FINALIZED"
                                ? "Edit Spend"
                                : "Update & Recalculate"}
                          </button>
                        )}
                      </td>
                    </tr>

                    {isEditing && previewEcon && (
                      <tr>
                        <td colSpan={6} style={{ padding: "10px 14px 14px", background: "var(--white)" }}>
                          <div className="ops-inline-supply-box">
                            <div className="ops-inline-supply-grid">
                              <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
                                <span style={{ fontWeight: 700, color: "var(--deep-purple)" }}>
                                  Actual Supplies Spent (₦)
                                </span>
                                <input
                                  type="number"
                                  min={0}
                                  step={100}
                                  value={amountInput}
                                  onChange={(e) => setAmountInput(e.target.value)}
                                  placeholder="e.g. 4000"
                                />
                              </label>
                              <label style={{ display: "grid", gap: 4, fontSize: 12 }}>
                                <span style={{ fontWeight: 700, color: "var(--deep-purple)" }}>
                                  Supplies Breakdown Note (optional)
                                </span>
                                <input
                                  type="text"
                                  value={notesInput}
                                  onChange={(e) => setNotesInput(e.target.value)}
                                  placeholder="e.g. Hypo, Harpic, degreaser, sponge pack"
                                />
                              </label>
                              <div style={{ display: "flex", gap: 8 }}>
                                <button
                                  type="button"
                                  className="btn-primary"
                                  disabled={saving}
                                  onClick={() => saveSupplies(row)}
                                  style={{ padding: "9px 16px", fontSize: 13, borderRadius: 9 }}
                                >
                                  {saving ? "Recalculating…" : "Save & Recalculate"}
                                </button>
                                <button
                                  type="button"
                                  className="ops-quick-btn"
                                  disabled={saving}
                                  onClick={closeEditor}
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>

                            <div className="ops-inline-preview">
                              <span>
                                Order Revenue: <strong>{nairaAmount(row.revenueNaira)}</strong>
                              </span>
                              <span>
                                New Supplies: <strong>{nairaAmount(previewVal)}</strong>
                              </span>
                              <span>
                                {row.paidEarningsNaira > 0 ? "Paid Cleaner Payout (Locked)" : "New Cleaner 70% Pool"}:{" "}
                                <strong>
                                  {nairaAmount(
                                    row.paidEarningsNaira > 0
                                      ? row.paidEarningsNaira
                                      : previewEcon.planCleanerCutNaira
                                  )}
                                </strong>
                              </span>
                              <span>
                                New Cleanse Profit:{" "}
                                <strong style={{ color: previewProfit >= 0 ? "#065f46" : "#991b1b" }}>
                                  {nairaAmount(previewProfit)} ({previewMargin}%)
                                </strong>
                              </span>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* SECTION 2: PROFIT MARGIN BY ORDER */}
      <section className="ops-fin-card" id="profit-margin">
        <div className="ops-fin-head">
          <div>
            <div className="ops-section-eyebrow">Section 2 · Profitability</div>
            <h3 className="ops-section-title">Profit Margin per Order</h3>
            <p className="muted" style={{ margin: "3px 0 0", fontSize: 13 }}>
              Full-contract Revenue minus Supplies and 70% Cleaner Payouts, with served progress and realized profit to
              date. Awaiting Payment quotes are excluded.
            </p>
          </div>
        </div>

        <div className="ops-fin-strip">
          <div className="ops-fin-stat">
            <span className="ops-fin-stat-label">Order Revenue</span>
            <span className="ops-fin-stat-val">{nairaAmount(marginSummary.revenue)}</span>
            <span className="ops-fin-stat-sub">{periodOrders.length} confirmed orders</span>
          </div>
          <div className="ops-fin-stat">
            <span className="ops-fin-stat-label">Supplies Cost</span>
            <span className="ops-fin-stat-val">{nairaAmount(marginSummary.supplies)}</span>
            <span className="ops-fin-stat-sub">
              {marginSummary.revenue > 0
                ? `${Math.round((marginSummary.supplies / marginSummary.revenue) * 1000) / 10}% of revenue`
                : "0% of revenue"}
            </span>
          </div>
          <div className="ops-fin-stat">
            <span className="ops-fin-stat-label">Cleaner Payouts</span>
            <span className="ops-fin-stat-val">{nairaAmount(marginSummary.cleanerPay)}</span>
            <span className="ops-fin-stat-sub">70% net base pool</span>
          </div>
          <div className="ops-fin-stat is-accent">
            <span className="ops-fin-stat-label">Cleanse Net Profit</span>
            <span className="ops-fin-stat-val">{nairaAmount(marginSummary.profit)}</span>
            <span className="ops-fin-stat-sub">
              <strong>{marginSummary.marginPct}%</strong> overall profit margin
            </span>
          </div>
        </div>

        <div className="ops-fin-table-wrap">
          <table className="ops-fin-table">
            <thead>
              <tr>
                <th>Order &amp; Client</th>
                <th>Status &amp; Served</th>
                <th className="ops-num">Revenue</th>
                <th className="ops-num">Supplies</th>
                <th className="ops-num">Cleaner Pay</th>
                <th className="ops-num">Net Profit</th>
                <th className="ops-num">Margin</th>
              </tr>
            </thead>
            <tbody>
              {periodOrders.length === 0 && (
                <tr>
                  <td colSpan={7} style={{ textAlign: "center", padding: 28, color: "var(--mid-gray)" }}>
                    No confirmed orders in this period yet.
                  </td>
                </tr>
              )}
              {periodOrders.map((row) => {
                const clampedWidth = Math.max(0, Math.min(100, row.profitMarginPct));
                return (
                  <tr key={row.jobId}>
                    <td>
                      <Link
                        href={`/admin/jobs/${row.jobId}`} prefetch={true}
                        style={{ fontFamily: "var(--font-header)", fontWeight: 600, color: "var(--primary-purple)", textDecoration: "none" }}
                      >
                        {row.invoiceNumber}
                      </Link>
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
                      {nairaAmount(row.revenueNaira)}
                    </td>
                    <td className="ops-num">
                      <div>-{nairaAmount(row.suppliesTotalNaira)}</div>
                      <div className="muted" style={{ fontSize: 11 }}>
                        {row.suppliesStatus === "FIXED"
                          ? "Fixed"
                          : row.suppliesStatus === "FINALIZED"
                            ? "Actual"
                            : "Pending"}
                      </div>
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
            {periodOrders.length > 0 && (
              <tfoot>
                <tr>
                  <td colSpan={2}>Total ({periodOrders.length} orders)</td>
                  <td className="ops-num">{nairaAmount(marginSummary.revenue)}</td>
                  <td className="ops-num">-{nairaAmount(marginSummary.supplies)}</td>
                  <td className="ops-num">-{nairaAmount(marginSummary.cleanerPay)}</td>
                  <td className="ops-num" style={{ color: marginSummary.profit >= 0 ? "#065f46" : "#991b1b" }}>
                    {nairaAmount(marginSummary.profit)}
                  </td>
                  <td className="ops-num">{marginSummary.marginPct}%</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>
    </div>
  );
}
