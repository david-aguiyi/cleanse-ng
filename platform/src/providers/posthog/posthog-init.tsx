"use client";

import posthog from "posthog-js";

// Next.js 14 has no instrumentation-client.ts (15.3+ only), so the browser SDK is
// initialised once, at module load of this client component mounted in the root layout.
// Call sites reach the client with `import posthog from "posthog-js"`.
if (typeof window !== "undefined") {
  // Leave missing tokens unset and the client uninitialised rather than passing an empty key.
  const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim();

  if (token) {
    posthog.init(token, {
      api_host: process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim() || "https://us.i.posthog.com",
      defaults: "2026-08-30",
      capture_exceptions: true,
      debug: process.env.NODE_ENV === "development",
    });
  } else if (process.env.NODE_ENV === "development") {
    console.error(
      "NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN is configured"
    );
  }
}

export default function PostHogInit() {
  return null;
}
