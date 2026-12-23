"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createBrowserSupabase } from "@/auth/supabase-browser";
import { validateUsername } from "@/domain/marketer/username";

export default function MarketerSignupClient({ siteUrl }: { siteUrl: string }) {
  const router = useRouter();
  const [fullName, setFullName] = useState("");
  const [username, setUsername] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showBank, setShowBank] = useState(false);
  const [bankName, setBankName] = useState("");
  const [bankAccountNumber, setBankAccountNumber] = useState("");
  const [bankAccountName, setBankAccountName] = useState("");

  const [usernameStatus, setUsernameStatus] = useState<{
    state: "idle" | "checking" | "available" | "taken" | "invalid";
    normalized: string;
    message?: string;
  }>({ state: "idle", normalized: "" });

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const raw = username.trim();
    if (!raw) {
      setUsernameStatus({ state: "idle", normalized: "" });
      return;
    }

    const local = validateUsername(raw);
    if (!local.valid) {
      setUsernameStatus({
        state: "invalid",
        normalized: local.normalized,
        message: local.reason,
      });
      return;
    }

    setUsernameStatus({ state: "checking", normalized: local.normalized });
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/marketers/check-username?u=${encodeURIComponent(local.normalized)}`
        );
        const json = await res.json();
        if (json.ok && json.data) {
          if (json.data.available) {
            setUsernameStatus({
              state: "available",
              normalized: json.data.normalized,
              message: "Available",
            });
          } else {
            setUsernameStatus({
              state: "taken",
              normalized: json.data.normalized,
              message: json.data.reason || "This username is already taken. Try another one.",
            });
          }
        }
      } catch {
        setUsernameStatus({ state: "available", normalized: local.normalized });
      }
    }, 400);

    return () => clearTimeout(timer);
  }, [username]);

  const canSubmit =
    !submitting &&
    fullName.trim().length >= 2 &&
    usernameStatus.state === "available" &&
    phone.trim().length >= 7 &&
    email.includes("@") &&
    password.length >= 8;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);

    try {
      const res = await fetch("/api/marketers/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: fullName.trim(),
          username: usernameStatus.normalized,
          phone: phone.trim(),
          email: email.trim(),
          password,
          ...(showBank && bankName.trim()
            ? {
                bank_name: bankName.trim(),
                bank_account_number: bankAccountNumber.trim(),
                bank_account_name: bankAccountName.trim(),
              }
            : {}),
        }),
      });
      const json = await res.json();
      if (!json.ok) {
        setError(json.error?.message ?? "Could not create your marketer account.");
        return;
      }

      const supabase = createBrowserSupabase();
      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password,
      });

      if (signInErr) {
        router.replace("/marketer/login");
        return;
      }
      router.replace("/marketer/dashboard");
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="container" style={{ maxWidth: 520, paddingTop: 40, paddingBottom: 64 }}>
      <div className="card" style={{ padding: 28 }}>
        <div className="ops-section-eyebrow">Cleanse.ng Partner Program</div>
        <h1 className="admin-h1" style={{ fontSize: 26, marginBottom: 6 }}>
          Earn 20% on every home you refer
        </h1>
        <p className="muted" style={{ fontSize: 14, marginBottom: 20 }}>
          Pick your own referral username, share your link, and earn 20% on Month 1 client signings.
        </p>

        {error && (
          <div className="notice error" style={{ marginBottom: 16 }}>
            {error}
          </div>
        )}

        <form onSubmit={onSubmit} style={{ display: "grid", gap: 14 }}>
          <label style={{ display: "grid", gap: 5, fontSize: 13.5, fontWeight: 600 }}>
            <span>Full name</span>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. Tobi Adeyemi"
              style={{ padding: "10px 12px", borderRadius: 10, border: "1px solid var(--border)" }}
            />
          </label>

          <label style={{ display: "grid", gap: 5, fontSize: 13.5, fontWeight: 600 }}>
            <span>Choose your referral username</span>
            <input
              type="text"
              required
              maxLength={20}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="e.g. tobi_lagos"
              autoCapitalize="none"
              autoCorrect="off"
              style={{
                padding: "10px 12px",
                borderRadius: 10,
                border: `1.5px solid ${
                  usernameStatus.state === "available"
                    ? "#16a34a"
                    : usernameStatus.state === "taken" || usernameStatus.state === "invalid"
                      ? "#dc2626"
                      : "var(--border)"
                }`,
              }}
            />
            {usernameStatus.state === "checking" && (
              <span className="muted" style={{ fontSize: 12 }}>
                Checking availability…
              </span>
            )}
            {usernameStatus.state === "available" && (
              <span style={{ fontSize: 12.5, color: "#15803d", fontWeight: 600 }}>
                ✓ Available · Your link: <code>{siteUrl}/?ref={usernameStatus.normalized}</code>
              </span>
            )}
            {(usernameStatus.state === "taken" || usernameStatus.state === "invalid") && (
              <span style={{ fontSize: 12.5, color: "#dc2626", fontWeight: 600 }}>
                {usernameStatus.message}
              </span>
            )}
          </label>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <label style={{ display: "grid", gap: 5, fontSize: 13.5, fontWeight: 600 }}>
              <span>WhatsApp / Phone</span>
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="0803 123 4567"
                style={{ padding: "10px 12px", borderRadius: 10, border: "1px solid var(--border)" }}
              />
            </label>
            <label style={{ display: "grid", gap: 5, fontSize: 13.5, fontWeight: 600 }}>
              <span>Email</span>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                style={{ padding: "10px 12px", borderRadius: 10, border: "1px solid var(--border)" }}
              />
            </label>
          </div>

          <label style={{ display: "grid", gap: 5, fontSize: 13.5, fontWeight: 600 }}>
            <span>Password (min. 8 characters)</span>
            <input
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Create a password"
              style={{ padding: "10px 12px", borderRadius: 10, border: "1px solid var(--border)" }}
            />
          </label>

          <button
            type="button"
            className="ops-quick-btn"
            onClick={() => setShowBank((v) => !v)}
            style={{ justifySelf: "start" }}
          >
            {showBank ? "Hide payout bank details" : "+ Add payout bank details (optional)"}
          </button>

          {showBank && (
            <div
              style={{
                display: "grid",
                gap: 10,
                padding: 14,
                borderRadius: 12,
                background: "var(--off-white)",
                border: "1px solid var(--border)",
              }}
            >
              <input
                type="text"
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                placeholder="Bank name (e.g. GTBank, OPay, Kuda)"
                style={{ padding: "9px 11px", borderRadius: 8, border: "1px solid var(--border)" }}
              />
              <input
                type="text"
                maxLength={10}
                inputMode="numeric"
                value={bankAccountNumber}
                onChange={(e) => setBankAccountNumber(e.target.value.replace(/\D/g, "").slice(0, 10))}
                placeholder="10-digit account number"
                style={{ padding: "9px 11px", borderRadius: 8, border: "1px solid var(--border)" }}
              />
              <input
                type="text"
                value={bankAccountName}
                onChange={(e) => setBankAccountName(e.target.value)}
                placeholder="Account name"
                style={{ padding: "9px 11px", borderRadius: 8, border: "1px solid var(--border)" }}
              />
            </div>
          )}

          <button
            type="submit"
            className="btn-primary"
            disabled={!canSubmit}
            style={{ padding: "12px 18px", marginTop: 4 }}
          >
            {submitting ? "Creating your referral account…" : "Create Marketer Account →"}
          </button>
        </form>

        <p className="muted" style={{ fontSize: 13, marginTop: 16, textAlign: "center" }}>
          Already a Cleanse.ng marketer?{" "}
          <Link href="/marketer/login" style={{ fontWeight: 700 }}>
            Sign in →
          </Link>
        </p>
      </div>
    </div>
  );
}
