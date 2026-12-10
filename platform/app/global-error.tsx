"use client";

import posthog from "posthog-js";
import NextError from "next/error";
import { useEffect } from "react";

// Next.js's global error boundary: catches errors in the root layout and in rendering
// that no route-level error.tsx handles. The boundary swallows the error before
// posthog-js's exception autocapture sees it, so report it here.
export default function GlobalError({
  error,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    posthog.captureException(error);
  }, [error]);

  return (
    // global-error must include html and body tags
    <html lang="en">
      <body>
        <NextError statusCode={0} />
      </body>
    </html>
  );
}
