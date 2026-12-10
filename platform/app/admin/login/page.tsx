"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import posthog from "posthog-js";
import { createBrowserSupabase } from "@/auth/supabase-browser";
import { friendlyAuthError } from "../format";
import PasswordInput from "../../PasswordInput";

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get("next") || "/admin";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const supabase = createBrowserSupabase();
      const { data, error: authErr } = await supabase.auth.signInWithPassword({ email, password });
      if (authErr) {
        setError(friendlyAuthError(authErr.message));
        setLoading(false);
        return;
      }
      if (data.user?.id) {
        posthog.identify(data.user.id, { email: data.user.email ?? email, role: "admin" });
        posthog.capture("user_logged_in", { portal: "admin" });
      }
      // Middleware + page-level requireAdmin enforce the operator role.
      router.replace(next);
      router.refresh();
    } catch {
      setError("Could not sign in. Please try again.");
      setLoading(false);
    }
  }

  return (
    <div className="login-wrap">
      <div className="wizard-header">
        <span className="wizard-brand">CLEANSE.NG · OPS</span>
      </div>
      <div className="card">
        <h1 className="step-title">Operator sign in</h1>
        <p className="step-hint">Authorised Cleanse operations staff only.</p>
        {error && <div className="notice error">{error}</div>}
        <form onSubmit={onSubmit}>
          <div className="field">
            <label htmlFor="email">Email</label>
            <input
              id="email"
              type="email"
              autoComplete="username"
              placeholder="e.g. ops@cleanse.ng"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          <PasswordInput id="password" value={password} onChange={setPassword} />
          <button type="submit" className="btn-primary" style={{ width: "100%" }} disabled={loading}>
            {loading ? "Signing in…" : "Sign in"}
          </button>
          <p className="muted" style={{ fontSize: 12.5, marginTop: 12, marginBottom: 0, textAlign: "center" }}>
            Locked out or forgot your password? Ask the Cleanse account owner to reset your login.
          </p>
        </form>
      </div>
    </div>
  );
}

export default function AdminLoginPage() {
  return (
    <main className="admin-shell">
      <div className="admin-wrap">
        <Suspense fallback={null}>
          <LoginForm />
        </Suspense>
      </div>
    </main>
  );
}
