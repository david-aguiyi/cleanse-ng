"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

function naira(n: number): string {
  return `₦${Math.round(n || 0).toLocaleString("en-NG")}`;
}

export default function AdminMarketersClient({ initialData }: { initialData: any }) {
  const router = useRouter();
  const [data, setData] = useState(initialData);
  const [tab, setTab] = useState<"directory" | "leads" | "payouts">("leads");
  const [payFilter, setPayFilter] = useState<string>("all");
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // New Lead modal/drawer state
  const [showNewLead, setShowNewLead] = useState(false);
  const [nlUsername, setNlUsername] = useState("");
  const [nlName, setNlName] = useState("");
  const [nlPhone, setNlPhone] = useState("");
  const [nlPlan, setNlPlan] = useState("");
  const [nlSource, setNlSource] = useState("link");
  const [nlContract, setNlContract] = useState("");
  const [nlPaid, setNlPaid] = useState("");

  // Inline lead edit state
  const [editingLeadId, setEditingLeadId] = useState<string | null>(null);
  const [edMarketerId, setEdMarketerId] = useState<string>("");
  const [edBookingStatus, setEdBookingStatus] = useState<string>("booked");
  const [edPaymentStatus, setEdPaymentStatus] = useState<string>("partial_paid");
  const [edContract, setEdContract] = useState<string>("");
  const [edPaid, setEdPaid] = useState<string>("");
  const [edNotes, setEdNotes] = useState<string>("");

  // Payout ref inputs
  const [payoutRefs, setPayoutRefs] = useState<Record<string, string>>({});

  async function refreshAll() {
    const res = await fetch("/api/admin/marketers");
    const json = await res.json();
    if (json.ok && json.data) setData(json.data);
    router.refresh();
  }

  async function toggleMarketerStatus(marketerId: string, status: string) {
    setBusy(`m:${marketerId}`);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/marketers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ marketer_id: marketerId, status }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not update status.");
      setMsg({ ok: true, text: `Marketer status updated to ${status}.` });
      await refreshAll();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Failed." });
    } finally {
      setBusy(null);
    }
  }

  async function createLead(e: React.FormEvent) {
    e.preventDefault();
    setBusy("new-lead");
    setMsg(null);
    try {
      const res = await fetch("/api/admin/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          marketer_username: nlUsername.trim() || null,
          client_name: nlName.trim(),
          client_phone: nlPhone.trim(),
          plan_name: nlPlan.trim() || null,
          attribution_source: nlSource,
          contract_value: Number(nlContract || 0),
          amount_paid: Number(nlPaid || 0),
        }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not log lead.");
      setShowNewLead(false);
      setNlUsername("");
      setNlName("");
      setNlPhone("");
      setNlPlan("");
      setNlContract("");
      setNlPaid("");
      setMsg({ ok: true, text: "Lead logged & commission calculated." });
      await refreshAll();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Failed." });
    } finally {
      setBusy(null);
    }
  }

  function startEditLead(lead: any) {
    setEditingLeadId(lead.id);
    setEdMarketerId(lead.marketer_id ?? "");
    setEdBookingStatus(lead.booking_status);
    setEdPaymentStatus(lead.payment_status);
    setEdContract(String(lead.contract_value ?? 0));
    setEdPaid(String(lead.amount_paid ?? 0));
    setEdNotes(lead.admin_notes ?? "");
  }

  async function saveLeadEdit(leadId: string) {
    setBusy(`lead:${leadId}`);
    setMsg(null);
    try {
      const res = await fetch(`/api/admin/leads/${leadId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          marketer_id: edMarketerId || null,
          booking_status: edBookingStatus,
          payment_status: edPaymentStatus,
          contract_value: Number(edContract || 0),
          amount_paid: Number(edPaid || 0),
          admin_notes: edNotes.trim() || null,
        }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not update lead.");
      setEditingLeadId(null);
      setMsg({ ok: true, text: "Lead & commission ledger recalculated." });
      await refreshAll();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Failed." });
    } finally {
      setBusy(null);
    }
  }

  async function markPaidOut(payoutId: string) {
    setBusy(`pay:${payoutId}`);
    setMsg(null);
    try {
      const res = await fetch(`/api/admin/payouts/${payoutId}/pay`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payout_reference: (payoutRefs[payoutId] ?? "").trim() }),
      });
      const json = await res.json();
      if (!json.ok) throw new Error(json.error?.message ?? "Could not mark paid out.");
      setMsg({ ok: true, text: "Commission payout marked Paid Out." });
      await refreshAll();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Failed." });
    } finally {
      setBusy(null);
    }
  }

  if (!data.schemaReady) {
    return (
      <div className="notice error">
        Marketer tables are not enabled yet. Run <code>0023_marketers_affiliate_system.sql</code> in Supabase SQL Editor.
      </div>
    );
  }

  const filteredLeads = (data.leads ?? []).filter((l: any) =>
    payFilter === "all"
      ? true
      : payFilter === "cancelled"
        ? l.booking_status === "cancelled"
        : l.payment_status === payFilter
  );

  const eligiblePayouts = (data.payouts ?? []).filter(
    (p: any) => p.payout_status === "eligible" && Number(p.amount_earned) > 0
  );

  return (
    <div>
      {/* KPI Strip */}
      <div className="ops-kpi-grid" style={{ marginBottom: 20 }}>
        <div className="ops-kpi-card">
          <span className="ops-kpi-label">Active Marketers</span>
          <span className="ops-kpi-value">{data.summary.activeMarketers}</span>
          <span className="ops-kpi-sub">{data.marketers.length} registered</span>
        </div>
        <div className="ops-kpi-card">
          <span className="ops-kpi-label">Referral Cash Collected</span>
          <span className="ops-kpi-value">{naira(data.summary.grossRevenueCollected)}</span>
          <span className="ops-kpi-sub">Unlock mode: {data.unlockMode}</span>
        </div>
        <div className="ops-kpi-card is-warn">
          <span className="ops-kpi-label">Commission Owed (Eligible)</span>
          <span className="ops-kpi-value">{naira(data.summary.commissionOwed)}</span>
          <span className="ops-kpi-sub">
            Locked: {naira(data.summary.commissionLocked)} · Paid: {naira(data.summary.commissionPaidOut)}
          </span>
        </div>
        <div className="ops-kpi-card is-hero">
          <span className="ops-kpi-label">Net Revenue After Commission</span>
          <span className="ops-kpi-value">{naira(data.summary.netProfitAfterCommission)}</span>
          <span className="ops-kpi-sub">Cash collected minus 20% earned</span>
        </div>
      </div>

      {msg && (
        <div className={`notice ${msg.ok ? "success" : "error"}`} style={{ marginBottom: 14 }}>
          {msg.text}
        </div>
      )}

      {/* Tabs & Action */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 14 }}>
        <div className="ops-chips" style={{ margin: 0 }}>
          <button type="button" className={`ops-chip ${tab === "leads" ? "is-active" : ""}`} onClick={() => setTab("leads")}>
            Leads &amp; Payments <span className="ops-chip-count">{data.leads.length}</span>
          </button>
          <button type="button" className={`ops-chip ${tab === "directory" ? "is-active" : ""}`} onClick={() => setTab("directory")}>
            Marketer Directory <span className="ops-chip-count">{data.marketers.length}</span>
          </button>
          <button type="button" className={`ops-chip ${tab === "payouts" ? "is-active" : ""}`} onClick={() => setTab("payouts")}>
            Payouts Queue <span className="ops-chip-count">{eligiblePayouts.length}</span>
          </button>
        </div>

        <button type="button" className="btn-primary" onClick={() => setShowNewLead((v) => !v)} style={{ padding: "9px 16px" }}>
          {showNewLead ? "Close Form" : "+ Log WhatsApp [Ref] Lead"}
        </button>
      </div>

      {showNewLead && (
        <form className="card" onSubmit={createLead} style={{ padding: 18, marginBottom: 18, display: "grid", gap: 12 }}>
          <h3 style={{ margin: 0 }}>Log Referred Client (from WhatsApp [Ref: username])</h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10 }}>
            <input
              type="text"
              value={nlUsername}
              onChange={(e) => setNlUsername(e.target.value)}
              placeholder="Marketer username (e.g. tobi_lagos)"
              style={{ padding: "9px 11px", borderRadius: 8, border: "1px solid var(--border)" }}
            />
            <input
              type="text"
              required
              value={nlName}
              onChange={(e) => setNlName(e.target.value)}
              placeholder="Client full name"
              style={{ padding: "9px 11px", borderRadius: 8, border: "1px solid var(--border)" }}
            />
            <input
              type="tel"
              required
              value={nlPhone}
              onChange={(e) => setNlPhone(e.target.value)}
              placeholder="Client WhatsApp phone"
              style={{ padding: "9px 11px", borderRadius: 8, border: "1px solid var(--border)" }}
            />
            <input
              type="text"
              value={nlPlan}
              onChange={(e) => setNlPlan(e.target.value)}
              placeholder="Plan (e.g. 2BR Once-a-Week)"
              style={{ padding: "9px 11px", borderRadius: 8, border: "1px solid var(--border)" }}
            />
            <select
              value={nlSource}
              onChange={(e) => setNlSource(e.target.value)}
              style={{ padding: "9px 11px", borderRadius: 8, border: "1px solid var(--border)" }}
            >
              <option value="link">Referral Link (?ref=)</option>
              <option value="code">Manual Code</option>
              <option value="qr">QR Flyer</option>
              <option value="admin_assigned">Admin Assigned</option>
            </select>
            <input
              type="number"
              min={0}
              value={nlContract}
              onChange={(e) => setNlContract(e.target.value)}
              placeholder="Contract value (₦)"
              style={{ padding: "9px 11px", borderRadius: 8, border: "1px solid var(--border)" }}
            />
            <input
              type="number"
              min={0}
              value={nlPaid}
              onChange={(e) => setNlPaid(e.target.value)}
              placeholder="Amount paid so far (₦)"
              style={{ padding: "9px 11px", borderRadius: 8, border: "1px solid var(--border)" }}
            />
          </div>
          <button type="submit" className="btn-primary" disabled={busy === "new-lead"} style={{ justifySelf: "start", padding: "9px 16px" }}>
            {busy === "new-lead" ? "Saving…" : "Save Lead & Calculate 20%"}
          </button>
        </form>
      )}

      {/* TAB 1: LEADS & PAYMENT TRACKING */}
      {tab === "leads" && (
        <section>
          <div className="ops-chips" style={{ marginBottom: 12 }}>
            {(
              [
                ["all", "All"],
                ["unpaid", "Unpaid"],
                ["partial_paid", "50% Paid"],
                ["fully_paid", "Fully Paid"],
                ["cancelled", "Cancelled"],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                className={`ops-chip ${payFilter === k ? "is-active" : ""}`}
                onClick={() => setPayFilter(k)}
              >
                {lbl}
              </button>
            ))}
          </div>

          <div className="board">
            <table>
              <thead>
                <tr>
                  <th>Client</th>
                  <th>Marketer</th>
                  <th>Contract &amp; Paid</th>
                  <th>20% Commission</th>
                  <th>Net Revenue</th>
                  <th style={{ textAlign: "right" }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {filteredLeads.length === 0 && (
                  <tr>
                    <td colSpan={6} style={{ textAlign: "center", padding: 30, color: "var(--mid-gray)" }}>
                      No referred leads in this filter yet.
                    </td>
                  </tr>
                )}
                {filteredLeads.map((l: any) => (
                  <>
                    <tr key={l.id}>
                      <td>
                        <strong>{l.client_name}</strong>
                        <div className="muted" style={{ fontSize: 12 }}>
                          {l.client_phone} · {l.plan_name || "Cleaning plan"}
                        </div>
                        <div className="muted" style={{ fontSize: 11.5 }}>
                          Source: {l.attribution_source} · {l.booking_status}
                        </div>
                      </td>
                      <td>
                        {l.marketer_name ? (
                          <>
                            <strong>{l.marketer_name}</strong>
                            <div className="muted" style={{ fontSize: 12 }}>@{l.marketer_username}</div>
                          </>
                        ) : (
                          <span className="muted">Unassigned</span>
                        )}
                      </td>
                      <td>
                        <div>Contract: <strong>{naira(l.contract_value)}</strong></div>
                        <div className="muted" style={{ fontSize: 12 }}>
                          Paid: {naira(l.amount_paid)} ({l.payment_status})
                        </div>
                      </td>
                      <td>
                        <strong>{naira(l.commission_earned)}</strong>{" "}
                        <span className="muted" style={{ fontSize: 11.5 }}>({l.payout_status})</span>
                        {l.commission_locked > 0 && (
                          <div className="muted" style={{ fontSize: 11.5 }}>
                            Locked: {naira(l.commission_locked)}
                          </div>
                        )}
                      </td>
                      <td>
                        <strong style={{ color: "#065f46" }}>{naira(l.net_revenue_after_commission)}</strong>
                      </td>
                      <td style={{ textAlign: "right" }}>
                        <button
                          type="button"
                          className="ops-quick-btn"
                          onClick={() => (editingLeadId === l.id ? setEditingLeadId(null) : startEditLead(l))}
                        >
                          {editingLeadId === l.id ? "Close" : "Update"}
                        </button>
                      </td>
                    </tr>
                    {editingLeadId === l.id && (
                      <tr key={`${l.id}-edit`}>
                        <td colSpan={6} style={{ background: "var(--off-white)", padding: 14 }}>
                          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10 }}>
                            <select
                              value={edMarketerId}
                              onChange={(e) => setEdMarketerId(e.target.value)}
                              style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid var(--border)" }}
                            >
                              <option value="">Unassigned</option>
                              {data.marketers.map((m: any) => (
                                <option key={m.id} value={m.id}>
                                  {m.full_name} (@{m.username})
                                </option>
                              ))}
                            </select>
                            <select
                              value={edBookingStatus}
                              onChange={(e) => setEdBookingStatus(e.target.value)}
                              style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid var(--border)" }}
                            >
                              <option value="lead">Lead</option>
                              <option value="booked">Booked</option>
                              <option value="completed">Completed</option>
                              <option value="cancelled">Cancelled</option>
                            </select>
                            <select
                              value={edPaymentStatus}
                              onChange={(e) => setEdPaymentStatus(e.target.value)}
                              style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid var(--border)" }}
                            >
                              <option value="unpaid">Unpaid</option>
                              <option value="partial_paid">50% Partial Paid</option>
                              <option value="fully_paid">Fully Paid</option>
                              <option value="refunded">Refunded</option>
                            </select>
                            <input
                              type="number"
                              min={0}
                              value={edContract}
                              onChange={(e) => setEdContract(e.target.value)}
                              placeholder="Contract (₦)"
                              style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid var(--border)" }}
                            />
                            <input
                              type="number"
                              min={0}
                              value={edPaid}
                              onChange={(e) => setEdPaid(e.target.value)}
                              placeholder="Paid (₦)"
                              style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid var(--border)" }}
                            />
                            <input
                              type="text"
                              value={edNotes}
                              onChange={(e) => setEdNotes(e.target.value)}
                              placeholder="Admin note"
                              style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid var(--border)" }}
                            />
                            <button
                              type="button"
                              className="btn-primary"
                              disabled={busy === `lead:${l.id}`}
                              onClick={() => saveLeadEdit(l.id)}
                            >
                              {busy === `lead:${l.id}` ? "Saving…" : "Save & Recalculate"}
                            </button>
                          </div>
                        </td>
                      </tr>
                    )}
                  </>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* TAB 2: MARKETER DIRECTORY */}
      {tab === "directory" && (
        <div className="board">
          <table>
            <thead>
              <tr>
                <th>Marketer</th>
                <th>Contact</th>
                <th>Bank Details</th>
                <th className="ops-num">Clicks / Leads / Paid</th>
                <th className="ops-num">Earned / Paid</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {data.marketers.map((m: any) => (
                <tr key={m.id}>
                  <td>
                    <strong>{m.full_name}</strong>
                    <div className="muted" style={{ fontSize: 12 }}>@{m.username}</div>
                  </td>
                  <td>
                    <div>{m.phone}</div>
                    <div className="muted" style={{ fontSize: 12 }}>{m.email}</div>
                  </td>
                  <td>
                    {m.bank_name ? (
                      <>
                        <div>{m.bank_name} · {m.bank_account_number}</div>
                        <div className="muted" style={{ fontSize: 12 }}>{m.bank_account_name}</div>
                      </>
                    ) : (
                      <span className="muted">Not added</span>
                    )}
                  </td>
                  <td className="ops-num">
                    {m.clicks_count} / {m.leads_count} / <strong>{m.paid_clients_count}</strong>
                  </td>
                  <td className="ops-num">
                    <div>{naira(m.total_earned)}</div>
                    <div className="muted" style={{ fontSize: 12 }}>Paid: {naira(m.total_paid)}</div>
                  </td>
                  <td>
                    <select
                      value={m.status}
                      disabled={busy === `m:${m.id}`}
                      onChange={(e) => toggleMarketerStatus(m.id, e.target.value)}
                      style={{ padding: "6px 9px", borderRadius: 8, border: "1px solid var(--border)" }}
                    >
                      <option value="active">Active</option>
                      <option value="pending">Pending</option>
                      <option value="suspended">Suspended</option>
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 3: PAYOUTS QUEUE */}
      {tab === "payouts" && (
        <div className="board">
          <table>
            <thead>
              <tr>
                <th>Marketer</th>
                <th>Bank Details</th>
                <th>Client / Plan</th>
                <th className="ops-num">Eligible Payout</th>
                <th>Transfer Ref &amp; Action</th>
              </tr>
            </thead>
            <tbody>
              {eligiblePayouts.length === 0 && (
                <tr>
                  <td colSpan={5} style={{ textAlign: "center", padding: 30, color: "var(--mid-gray)" }}>
                    No eligible marketer commissions awaiting payout right now.
                  </td>
                </tr>
              )}
              {eligiblePayouts.map((p: any) => (
                <tr key={p.id}>
                  <td>
                    <strong>{p.marketer_name}</strong>
                    <div className="muted" style={{ fontSize: 12 }}>@{p.marketer_username}</div>
                  </td>
                  <td>
                    {p.bank_name ? (
                      <>
                        <div>{p.bank_name} · <strong>{p.bank_account_number}</strong></div>
                        <div className="muted" style={{ fontSize: 12 }}>{p.bank_account_name}</div>
                      </>
                    ) : (
                      <span style={{ color: "#991b1b", fontWeight: 700 }}>Missing bank info</span>
                    )}
                  </td>
                  <td>
                    <div>{p.client_name}</div>
                    <div className="muted" style={{ fontSize: 12 }}>{p.plan_name || "Cleaning plan"}</div>
                  </td>
                  <td className="ops-num">
                    <strong style={{ color: "var(--primary-purple)" }}>{naira(p.amount_earned)}</strong>
                  </td>
                  <td>
                    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      <input
                        type="text"
                        value={payoutRefs[p.id] ?? ""}
                        onChange={(e) => setPayoutRefs((prev) => ({ ...prev, [p.id]: e.target.value }))}
                        placeholder="Transfer ref / note"
                        style={{ padding: "7px 10px", borderRadius: 8, border: "1px solid var(--border)", minWidth: 140 }}
                      />
                      <button
                        type="button"
                        className="btn-primary"
                        disabled={busy === `pay:${p.id}` || !p.bank_name}
                        onClick={() => markPaidOut(p.id)}
                        style={{ padding: "8px 13px", whiteSpace: "nowrap" }}
                      >
                        {busy === `pay:${p.id}` ? "Saving…" : "Mark Paid Out"}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
