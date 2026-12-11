import { PostHog } from "posthog-node";

let posthogClient: PostHog | null = null;
let hasWarnedMissingToken = false;

// Returns null when PostHog is not configured so the app keeps working without it.
export function getPostHogClient(): PostHog | null {
  const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim();
  if (!token) {
    if (!hasWarnedMissingToken && process.env.NODE_ENV !== "production") {
      hasWarnedMissingToken = true;
      console.warn(
        "NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN is configured"
      );
    }
    return null;
  }

  if (!posthogClient) {
    // Route handlers are short-lived: send immediately, with a short timeout and no retries.
    posthogClient = new PostHog(token, {
      host: process.env.NEXT_PUBLIC_POSTHOG_HOST || undefined,
      flushAt: 1,
      flushInterval: 0,
      requestTimeout: 2000,
      fetchRetryCount: 0,
      enableExceptionAutocapture: true,
    });
  }

  return posthogClient;
}

interface ServerCapture {
  /** Authenticated user's id (Supabase auth user id). Omit for unauthenticated actions. */
  distinctId?: string;
  event: string;
  properties?: Record<string, unknown>;
}

/**
 * Capture a server-side event without ever failing or stalling the caller.
 * With no distinctId the event is personless: it is keyed by a random id and
 * no person profile is created.
 */
export async function captureServerEvent({ distinctId, event, properties }: ServerCapture): Promise<void> {
  try {
    const posthog = getPostHogClient();
    if (!posthog) return;
    posthog.capture({
      distinctId: distinctId ?? crypto.randomUUID(),
      event,
      properties: distinctId ? properties : { ...properties, $process_person_profile: false },
    });
    await posthog.flush().catch(() => {});
  } catch {
    // Analytics must never break the request.
  }
}
