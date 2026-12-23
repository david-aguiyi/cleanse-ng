"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createBrowserSupabase } from "@/auth/supabase-browser";

interface MaskedClientRow {
  id: string;
  client_masked: string;
  plan_name: string | null;
  attribution_source: string;
  booking_status: string;
  payment_status: string;
  contract_value: number;
  amount_paid: number;
  commission_projected: number;
  commission_earned: number;
  commission_locked: number;
  payout_status: string;
  paid_at: string | null;
  created_at: string;
}

interface DashboardData {
  siteUrl: string;
  referralLink: string;
  referralCode: string;
  unlockMode: string;
  kpis: {
    totalClicks: number;
    totalLeads: number;
    paidClients: number;
    eligibleCommission: number;
    lockedCommission: number;
    totalPaidOut: number;
  };
  clients: MaskedClientRow[];
}

interface MarketerProfile {
  id: string;
  fullName: string;
  username: string;
  phone: string;
  email: string;
  status: string;
  bankName: string | null;
  bankAccountNumber: string | null;
  bankAccountName: string | null;
}

function naira(n: number): string {
  return `₦${Math.round(n || 0).toLocaleString("en-NG")}`;
}

function humanPayment(s: string): { label: string; bg: string; color: string } {
  switch (s) {
    case "partial_paid":
      return { label: "50% Paid", bg: "#fef3c7", color: "#92400e" };
    case "fully_paid":
      return { label: "Fully Paid", bg: "#dcfce7", color: "#166534" };
    case "refunded":
      return { label: "Refunded", bg: "#fee2e2", color: "#991b1b" };
    default:
      return { label: "Unpaid", bg: "#f3f4f6", color: "#374151" };
  }
}

function humanPayout(s: string): { label: string; bg: string; color: string } {
  switch (s) {
    case "eligible":
      return { label: "Eligible", bg: "#dcfce7", color: "#166534" };
    case "paid":
      return { label: "Paid", bg: "#ede9fe", color: "#5b21b6" };
    case "voided":
      return { label: "Voided", bg: "#fee2e2", color: "#991b1b" };
    default:
      return { label: "Locked", bg: "#f3f4f6", color: "#4b5563" };
  }
}

export default function MarketerDashboardClient({
  marketer,
  initialData,
}: {
  marketer: MarketerProfile;
  initialData: DashboardData;
}) {
  const router = useRouter();
  const [data, setData] = useState<DashboardData>(initialData);
  const [copied, setCopied] = useState<"link" | "code" | null>(null);

  // Offline lead claim state
  const [leadName, setLeadName] = useState("");
  const [leadPhone, setLeadPhone] = useState("");
  const [leadPlan, setLeadPlan] = useState("");
  const [leadBusy, setLeadBusy] = useState(false);
  const [leadMsg, setLeadMsg] = useState<{ ok: boolean; text: string } | null>(null);

  // Bank settings state
  const [phone, setPhone] = useState(marketer.phone);
  const [bankName, setBankName] = useState(marketer.bankName ?? "");
  const [bankAccNum, setBankAccNum] = useState(marketer.bankAccountNumber ?? "");
  const [bankAccName, setBankAccName] = useState(marketer.bankAccountName ?? "");
  const [bankBusy, setBankBusy] = useState(false);
  const [bankMsg, setBankMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function copyText(val: string, kind: "link" | "code") {
    try {
      await navigator.clipboard.writeText(val);
      setCopied(kind);
      setTimeout(() => setCopied(null), 1800);
    } catch {
      /* ignore clipboard fallback */
    }
  }

  async function reloadDashboard() {
    const res = await fetch("/api/marketers/me/dashboard");
    const json = await res.json();
    if (json.ok && json.data) setData(json.data);
  }

  async function submitLead(e: React.FormEvent) {
    e.preventDefault();
    setLeadBusy(true);
    setLeadMsg(null);
    try {
      const res = await fetch("/api/marketers/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          client_name: leadName.trim(),
          client_phone: leadPhone.trim(),
          plan_name: leadPlan.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!json.ok) {
        setLeadMsg({ ok: false, text: json.error?.message ?? "Could not register lead." });
        return;
      }
      setLeadName("");
      setLeadPhone("");
      setLeadPlan("");
      setLeadMsg({
        ok: true,
        text: `Lead registered for ${json.data.client_masked}. Protected for 30 days.`,
      });
      await reloadDashboard();
      router.refresh();
    } catch {
      setLeadMsg({ ok: false, text: "Network error while saving lead." });
    } finally {
      setLeadBusy(false);
    }
  }

  async function saveBank(e: React.FormEvent) {
    e.preventDefault();
    setBankBusy(true);
    setBankMsg(null);
    try {
      const res = await fetch("/api/marketers/me/bank", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: phone.trim(),
          bank_name: bankName.trim(),
          bank_account_number: bankAccNum.trim(),
          bank_account_name: bankAccName.trim(),
        }),
      });
      const json = await res.json();
      if (!json.ok) {
        setBankMsg({ ok: false, text: json.error?.message ?? "Could not save bank details." });
        return;
      }
      setBankMsg({ ok: true, text: "Payout bank details saved." });
      router.refresh();
    } catch {
      setBankMsg({ ok: false, text: "Network error." });
    } finally {
      setBankBusy(false);
    }
  }

  async function signOut() {
    await createBrowserSupabase().auth.signOut();
    router.replace("/marketer/login");
    router.refresh();
  }

  return (
    <div className="container" style={{ maxWidth: 1060, paddingTop: 28, paddingBottom: 64 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
          flexWrap: "wrap",
          marginBottom: 20,
        }}
      >
        <div>
          <div className="ops-section-eyebrow">Cleanse.ng Marketer Portal</div>
          <h1 className="admin-h1" style={{ marginBottom: 4 }}>
            Welcome, {marketer.fullName}
          </h1>
          <p className="muted" style={{ fontSize: 13.5, margin: 0 }}>
            Username: <strong>@{marketer.username}</strong> · 20% commission on Month 1 signings
          </p>
        </div>
        <button type="button" className="ops-quick-btn" onClick={signOut}>
          Sign out
        </button>
      </div>

      {/* Referral Toolkit Card */}
      <section
        className="card"
        style={{
          padding: 22,
          marginBottom: 20,
          background: "linear-gradient(150deg, #1a0d33 0%, #3a1d6d 100%)",
          color: "#fff",
        }}
      >
        <div style={{ fontSize: 11.5, fontWeight: 700, color: "#B5BCFF", textTransform: "uppercase" }}>
          Your Referral Toolkit
        </div>
        <h2 style={{ color: "#fff", margin: "4px 0 12px", fontSize: 18 }}>
          Share your link or code — clients are tracked for 30 days
        </h2>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 12 }}>
          <div
            style={{
              background: "rgba(255,255,255,0.08)",
              borderRadius: 12,
              padding: "12px 14px",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 10,
            }}
          >
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 11.5, color: "#B5BCFF" }}>Referral Link</div>
              <div style={{ fontWeight: 700, fontSize: 13.5, wordBreak: "break-all" }}>
                {data.referralLink}
              </div>
            </div>
            <button
              type="button"
              onClick={() => copyText(data.referralLink, "link")}
              style={{
                background: "#7CFC00",
                color: "#1A0D33",
                border: 0,
                borderRadius: 8,
                padding: "7px 12px",
                fontWeight: 700,
                cursor: "pointer",
                whiteSpace: "nowrap",
              }}
            >
              {copied === "link" ? "Copied!" : "Copy Link"}
            </button>
          </div>

          <div
            style={{
              background: "rgba(255,255,255,0.08)",
              borderRadius: 12,
              padding: "12px 14px",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 10,
            }}
          >
            <div>
              <div style={{ fontSize: 11.5, color: "#B5BCFF" }}>Referral Code</div>
              <div style={{ fontWeight: 700, fontSize: 16, color: "#7CFC00" }}>
                {data.referralCode}
              </div>
            </div>
            <button
              type="button"
              onClick={() => copyText(data.referralCode, "code")}
              style={{
                background: "rgba(255,255,255,0.14)",
                color: "#fff",
                border: "1px solid rgba(255,255,255,0.25)",
                borderRadius: 8,
                padding: "7px 12px",
                fontWeight: 700,
                cursor: "pointer",
                whiteSpace: "nowrap",
              }}
            >
              {copied === "code" ? "Copied!" : "Copy Code"}
            </button>
          </div>
        </div>
      </section>

      {/* KPI Strip */}
      <div className="ops-kpi-grid" style={{ marginBottom: 22 }}>
        <div className="ops-kpi-card">
          <span className="ops-kpi-label">Link Clicks</span>
          <span className="ops-kpi-value">{data.kpis.totalClicks}</span>
          <span className="ops-kpi-sub">{data.kpis.totalLeads} total leads</span>
        </div>
        <div className="ops-kpi-card">
          <span className="ops-kpi-label">Paid Clients</span>
          <span className="ops-kpi-value">{data.kpis.paidClients}</span>
          <span className="ops-kpi-sub">50% or 100% paid</span>
        </div>
        <div className="ops-kpi-card is-warn">
          <span className="ops-kpi-label">Eligible Commission</span>
          <span className="ops-kpi-value">{naira(data.kpis.eligibleCommission)}</span>
          <span className="ops-kpi-sub">Locked: {naira(data.kpis.lockedCommission)}</span>
        </div>
        <div className="ops-kpi-card is-hero">
          <span className="ops-kpi-label">Total Paid Out</span>
          <span className="ops-kpi-value">{naira(data.kpis.totalPaidOut)}</span>
          <span className="ops-kpi-sub">20% commission rate</span>
        </div>
      </div>

      {/* Masked Client Pipeline */}
      <section className="card" style={{ padding: 20, marginBottom: 22 }}>
        <h2 style={{ fontSize: 17, marginBottom: 4 }}>My Referred Clients</h2>
        <p className="muted" style={{ fontSize: 13, marginBottom: 14 }}>
          Client contact details are masked for privacy. Commissions unlock as payments clear.
        </p>

        <div className="board">
          <table>
            <thead>
              <tr>
                <th>Client</th>
                <th>Plan</th>
                <th>Payment</th>
                <th className="ops-num">20% Commission</th>
                <th>Payout</th>
              </tr>
            </thead>
            <tbody>
              {data.clients.length === 0 && (
                <tr>
                  <td colSpan={5} style={{ textAlign: "center", padding: 28, color: "var(--mid-gray)" }}>
                    No referred clients yet. Share your link or register an offline lead below.
                  </td>
                </tr>
              )}
              {data.clients.map((c) => {
                const pay = humanPayment(c.payment_status);
                const pout = humanPayout(c.payout_status);
                return (
                  <tr key={c.id}>
                    <td>
                      <strong>{c.client_masked}</strong>
                      <div className="muted" style={{ fontSize: 11.5 }}>
                        via {c.attribution_source.replace("_", " ")}
                      </div>
                    </td>
                    <td>{c.plan_name || "Cleaning plan"}</td>
                    <td>
                      <span
                        style={{
                          background: pay.bg,
                          color: pay.color,
                          padding: "3px 9px",
                          borderRadius: 999,
                          fontSize: 12,
                          fontWeight: 700,
                        }}
                      >
                        {pay.label}
                      </span>
                    </td>
                    <td className="ops-num">
                      <strong>{naira(c.commission_earned)}</strong>
                      {c.commission_locked > 0 && (
                        <div className="muted" style={{ fontSize: 11.5 }}>
                          +{naira(c.commission_locked)} locked
                        </div>
                      )}
                    </td>
                    <td>
                      <span
                        style={{
                          background: pout.bg,
                          color: pout.color,
                          padding: "3px 9px",
                          borderRadius: 999,
                          fontSize: 12,
                          fontWeight: 700,
                        }}
                      >
                        {pout.label}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 20 }}>
        {/* Offline Lead Claim */}
        <section className="card" style={{ padding: 20 }}>
          <h2 style={{ fontSize: 17, marginBottom: 4 }}>Register Offline Lead</h2>
          <p className="muted" style={{ fontSize: 13, marginBottom: 14 }}>
            Talking to someone in person or on WhatsApp? Register their number before they book so your 20% claim is locked for 30 days.
          </p>
          {leadMsg && (
            <div className={`notice ${leadMsg.ok ? "success" : "error"}`} style={{ marginBottom: 12 }}>
              {leadMsg.text}
            </div>
          )}
          <form onSubmit={submitLead} style={{ display: "grid", gap: 11 }}>
            <input
              type="text"
              required
              value={leadName}
              onChange={(e) => setLeadName(e.target.value)}
              placeholder="Client name (e.g. Ada Okafor)"
              style={{ padding: "9px 11px", borderRadius: 8, border: "1px solid var(--border)" }}
            />
            <input
              type="tel"
              required
              value={leadPhone}
              onChange={(e) => setLeadPhone(e.target.value)}
              placeholder="Client phone (e.g. 0803 123 4567)"
              style={{ padding: "9px 11px", borderRadius: 8, border: "1px solid var(--border)" }}
            />
            <input
              type="text"
              value={leadPlan}
              onChange={(e) => setLeadPlan(e.target.value)}
              placeholder="Plan interest (optional, e.g. 2BR Once-a-Week)"
              style={{ padding: "9px 11px", borderRadius: 8, border: "1px solid var(--border)" }}
            />
            <button type="submit" className="btn-primary" disabled={leadBusy} style={{ padding: "10px 14px" }}>
              {leadBusy ? "Registering…" : "Claim Lead (30 Days)"}
            </button>
          </form>
        </section>

        {/* Bank & Profile Settings */}
        <section className="card" style={{ padding: 20 }}>
          <h2 style={{ fontSize: 17, marginBottom: 4 }}>Payout Bank Settings</h2>
          <p className="muted" style={{ fontSize: 13, marginBottom: 14 }}>
            Username <strong>@{marketer.username}</strong> is permanently locked so your links never break.
          </p>
          {bankMsg && (
            <div className={`notice ${bankMsg.ok ? "success" : "error"}`} style={{ marginBottom: 12 }}>
              {bankMsg.text}
            </div>
          )}
          <form onSubmit={saveBank} style={{ display: "grid", gap: 11 }}>
            <input
              type="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Your WhatsApp phone"
              style={{ padding: "9px 11px", borderRadius: 8, border: "1px solid var(--border)" }}
            />
            <input
              type="text"
              required
              value={bankName}
              onChange={(e) => setBankName(e.target.value)}
              placeholder="Bank name"
              style={{ padding: "9px 11px", borderRadius: 8, border: "1px solid var(--border)" }}
            />
            <input
              type="text"
              required
              maxLength={10}
              inputMode="numeric"
              value={bankAccNum}
              onChange={(e) => setBankAccNum(e.target.value.replace(/\D/g, "").slice(0, 10))}
              placeholder="10-digit account number"
              style={{ padding: "9px 11px", borderRadius: 8, border: "1px solid var(--border)" }}
            />
            <input
              type="text"
              required
              value={bankAccName}
              onChange={(e) => setBankAccName(e.target.value)}
              placeholder="Account name"
              style={{ padding: "9px 11px", borderRadius: 8, border: "1px solid var(--border)" }}
            />
            <button type="submit" className="btn-primary" disabled={bankBusy} style={{ padding: "10px 14px" }}>
              {bankBusy ? "Saving…" : "Save Bank Details"}
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
