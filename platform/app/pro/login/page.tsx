"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import posthog from "posthog-js";
import { createBrowserSupabase } from "@/auth/supabase-browser";
import PasswordInput from "../../PasswordInput";

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const rawNext = params.get("next") || "/pro/home";
  const next = rawNext.startsWith("/cleaner") ? rawNext.replace(/^\/cleaner/, "/pro") : rawNext;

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
        setError(authErr.message);
        setLoading(false);
        return;
      }
      if (data.user?.id) {
        posthog.identify(data.user.id, { email: data.user.email ?? email, role: "cleaner" });
        posthog.capture("user_logged_in", { portal: "pro" });
      }
      router.replace(next);
      router.refresh();
    } catch {
      setError("Could not sign in. Please try again.");
      setLoading(false);
    }
  }

  return (
    <div style={{ padding: "10vh 4px 0" }}>
      <div className="wizard-header">
        <span className="wizard-brand">CLEANSE.NG · PRO</span>
      </div>
      <div className="card">
        <h1 className="step-title">Sign in</h1>
        <p className="step-hint">Enter the login your Cleanse operator set up for you.</p>
        {error && <div className="notice error">{error}</div>}
        <form onSubmit={onSubmit}>
          <div className="field">
            <label htmlFor="email">Email</label>
            <input
              id="email"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          <PasswordInput id="password" value={password} onChange={setPassword} />
          <button type="submit" className="btn-primary" style={{ width: "100%" }} disabled={loading}>
            {loading ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </div>
    </div>
  );
}

export default function ProLoginPage() {
  return (
    <main className="cleaner-shell">
      <div className="cleaner-wrap">
        <Suspense fallback={null}>
          <LoginForm />
        </Suspense>
      </div>
    </main>
  );
}

