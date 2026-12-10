import { SeverityNumber } from "@opentelemetry/api-logs";
import type { Logger } from "@opentelemetry/api-logs";
import { BatchLogRecordProcessor, LoggerProvider } from "@opentelemetry/sdk-logs";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";

// Dedicated PostHog log exporter. Only lines emitted through postHogLog() are
// exported; the app's existing logger (@/observability/logger) is untouched and
// no global OpenTelemetry logger provider is registered.

const SERVICE_NAME = "cleanse-ng-platform";
const FLUSH_TIMEOUT_MS = 2000;

let loggerProvider: LoggerProvider | null = null;
let postHogLogger: Logger | null = null;
let hasWarnedMissingConfig = false;

function getPostHogLogger(): Logger | null {
  if (postHogLogger) return postHogLogger;

  const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim();
  const host = process.env.NEXT_PUBLIC_POSTHOG_HOST?.trim().replace(/\/+$/, "");
  const missing = !token ? "NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN" : !host ? "NEXT_PUBLIC_POSTHOG_HOST" : null;
  if (missing) {
    if (!hasWarnedMissingConfig && process.env.NODE_ENV !== "production") {
      hasWarnedMissingConfig = true;
      console.warn(
        `${missing} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${missing} is configured`
      );
    }
    return null;
  }

  // Taken from the provider we construct, not from the global logs API.
  loggerProvider = new LoggerProvider({
    resource: resourceFromAttributes({ "service.name": SERVICE_NAME }),
    processors: [
      new BatchLogRecordProcessor({
        exporter: new OTLPLogExporter({
          url: `${host}/i/v1/logs`,
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
        }),
      }),
    ],
  });
  postHogLogger = loggerProvider.getLogger(SERVICE_NAME);
  return postHogLogger;
}

type LogLevel = "info" | "warn" | "error";

const SEVERITY: Record<LogLevel, SeverityNumber> = {
  info: SeverityNumber.INFO,
  warn: SeverityNumber.WARN,
  error: SeverityNumber.ERROR,
};

/**
 * Emit a log line to PostHog Logs. Never throws. Route handlers finish before
 * the batch processor sends, so the line is flushed with a short, caught wait
 * (nothing waits on this at boot). Do not pass secrets, request bodies or
 * user data in `attributes`.
 */
export async function postHogLog(
  level: LogLevel,
  body: string,
  attributes: Record<string, string | number | boolean> = {}
): Promise<void> {
  try {
    const log = getPostHogLogger();
    if (!log || !loggerProvider) return;
    log.emit({
      body,
      severityNumber: SEVERITY[level],
      severityText: level.toUpperCase(),
      attributes,
    });
    await Promise.race([
      loggerProvider.forceFlush().catch(() => {}),
      new Promise<void>((resolve) => setTimeout(resolve, FLUSH_TIMEOUT_MS)),
    ]);
  } catch {
    // Logging must never break the request.
  }
}
