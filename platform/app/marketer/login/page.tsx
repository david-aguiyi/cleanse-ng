"use client";

import Link from "next/link";
import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createBrowserSupabase } from "@/auth/supabase-browser";

function MarketerLoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const nextPath = params.get("next") || "/marketer/dashboard";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const supabase = createBrowserSupabase();
      const { error: err } = await supabase.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password,
      });
      if (err) {
        setError("Incorrect email or password.");
        return;
      }
      router.replace(nextPath.startsWith("/marketer") ? nextPath : "/marketer/dashboard");
      router.refresh();
    } catch {
      setError("Could not sign in right now. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="container" style={{ maxWidth: 440, paddingTop: 56, paddingBottom: 64 }}>
      <div className="card" style={{ padding: 28 }}>
        <div className="ops-section-eyebrow">Marketer Portal</div>
        <h1 className="admin-h1" style={{ fontSize: 24, marginBottom: 6 }}>
          Sign in to your dashboard
        </h1>
        <p className="muted" style={{ fontSize: 13.5, marginBottom: 18 }}>
          Track your referral link clicks, client signups, and 20% commission payouts.
        </p>

        {error && (
          <div className="notice error" style={{ marginBottom: 14 }}>
            {error}
          </div>
        )}

        <form onSubmit={onSubmit} style={{ display: "grid", gap: 13 }}>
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
          <label style={{ display: "grid", gap: 5, fontSize: 13.5, fontWeight: 600 }}>
            <span>Password</span>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Your password"
              style={{ padding: "10px 12px", borderRadius: 10, border: "1px solid var(--border)" }}
            />
          </label>
          <button type="submit" className="btn-primary" disabled={busy} style={{ padding: "11px 16px" }}>
            {busy ? "Signing in…" : "Sign in →"}
          </button>
        </form>

        <p className="muted" style={{ fontSize: 13, marginTop: 16, textAlign: "center" }}>
          New marketer?{" "}
          <Link href="/marketer" style={{ fontWeight: 700 }}>
            Create your referral link →
          </Link>
        </p>
      </div>
    </div>
  );
}

export default function MarketerLoginPage() {
  return (
    <Suspense fallback={null}>
      <MarketerLoginForm />
    </Suspense>
  );
}
