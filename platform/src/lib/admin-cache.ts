/**
 * Server-only Stale-While-Revalidate + In-Flight Deduplication cache for `/admin`
 * telemetry and list views. Keeps rapid tab clicks and background `<Link prefetch>`
 * instant (~0ms) over high-latency connections while immediately invalidating on
 * every admin write mutation.
 */
import "server-only";

interface CacheRecord<T> {
  value: T;
  freshUntil: number;
  staleUntil: number;
}

const store = new Map<string, CacheRecord<unknown>>();
const inflight = new Map<string, Promise<unknown>>();
const MAX_KEYS = 128;

export interface AdminCacheOptions {
  /** Window (ms) where cached value is returned immediately with no background fetch. Default: 15s. */
  freshMs?: number;
  /** Total window (ms) where stale value is returned immediately while refreshing in background. Default: 60s. */
  staleMs?: number;
}

export async function cachedAdminRead<T>(
  key: string,
  loader: () => Promise<T>,
  options?: AdminCacheOptions
): Promise<T> {
  const freshMs = options?.freshMs ?? 15_000;
  const staleMs = options?.staleMs ?? 60_000;
  const now = Date.now();

  const existing = store.get(key) as CacheRecord<T> | undefined;
  if (existing && now < existing.freshUntil) {
    return existing.value;
  }

  const refresh = (): Promise<T> => {
    const running = inflight.get(key) as Promise<T> | undefined;
    if (running) return running;

    const p = loader()
      .then((val) => {
        if (store.size >= MAX_KEYS && !store.has(key)) {
          const oldest = store.keys().next().value;
          if (oldest) store.delete(oldest);
        }
        const t = Date.now();
        store.set(key, {
          value: val,
          freshUntil: t + freshMs,
          staleUntil: t + Math.max(freshMs, staleMs),
        });
        return val;
      })
      .finally(() => {
        inflight.delete(key);
      });

    inflight.set(key, p);
    return p;
  };

  if (existing && now < existing.staleUntil) {
    // Serve immediately in ~0ms and refresh silently in the background.
    void refresh().catch(() => {
      /* keep prior snapshot if background refresh fails transiently */
    });
    return existing.value;
  }

  return refresh();
}

/** Wipes all cached admin views immediately after any write/mutation. */
export function invalidateAdminCache(): void {
  store.clear();
  inflight.clear();
}
