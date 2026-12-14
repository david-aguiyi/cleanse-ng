/**
 * Admin authorization. The signed-in Supabase Auth user is mapped to an
 * admin_users row and role; every admin API/page checks this server-side —
 * client route visibility is never authorization (Blueprint §6, §14).
 */
import "server-only";
import { createHash } from "crypto";
import { cache } from "react";
import { createServerSupabase } from "./supabase-server";
import { serviceClient } from "@/db/service-client";
import { AppError } from "@/http/errors";

export type AdminRole =
  | "SUPER_ADMIN"
  | "OPERATIONS"
  | "DISPATCHER"
  | "CUSTOMER_SUPPORT"
  | "FINANCE";

export interface AdminContext {
  authUserId: string;
  adminId: string;
  fullName: string;
  role: AdminRole;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADMIN_AUTH_TTL_MS = 20_000;
const MAX_CACHE_ENTRIES = 64;

const verifiedTokenCache = new Map<
  string,
  { ctx: AdminContext; expiresAt: number }
>();

/** Extract candidate `sub` from a JWT payload without trusting it until `getUser()` verifies. */
function peekJwtSub(accessToken: string): string | null {
  try {
    const parts = accessToken.split(".");
    const payloadPart = parts[1];
    if (parts.length !== 3 || !payloadPart) return null;
    const json = Buffer.from(payloadPart, "base64url").toString("utf8");
    const parsed = JSON.parse(json) as { sub?: unknown };
    return typeof parsed.sub === "string" && UUID_RE.test(parsed.sub) ? parsed.sub : null;
  } catch {
    return null;
  }
}

function hashToken(accessToken: string): string {
  return createHash("sha256").update(accessToken).digest("hex");
}

export function clearVerifiedAdminCache(): void {
  verifiedTokenCache.clear();
}

async function resolveAdminContext(): Promise<AdminContext | null> {
  const supabase = createServerSupabase();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  const accessToken = session?.access_token;
  if (!accessToken) return null;

  const mfaRequired = process.env.ADMIN_MFA_REQUIRED === "true";
  const tokenKey = hashToken(accessToken);
  const now = Date.now();

  if (!mfaRequired) {
    const hit = verifiedTokenCache.get(tokenKey);
    if (hit && hit.expiresAt > now) {
      return hit.ctx;
    }
    if (hit) verifiedTokenCache.delete(tokenKey);
  }

  const candidateSub = peekJwtSub(accessToken);

  // Run cryptographic Supabase Auth verification and admin_users lookup in parallel
  // so cold auth checks take 1 network round-trip instead of 2 sequential ones.
  const [userRes, prelimAdminRes] = await Promise.all([
    supabase.auth.getUser(accessToken),
    candidateSub
      ? serviceClient()
          .from("admin_users")
          .select("id, full_name, role, active")
          .eq("auth_user_id", candidateSub)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const user = userRes.data.user;
  if (!user) return null;

  // Optional MFA enforcement (Blueprint §6.1). When required, the session must
  // have stepped up to aal2. Off by default so it can be rolled out per env.
  if (mfaRequired) {
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal?.currentLevel !== "aal2") return null;
  }

  let admin =
    candidateSub === user.id
      ? prelimAdminRes.data
      : (
          await serviceClient()
            .from("admin_users")
            .select("id, full_name, role, active")
            .eq("auth_user_id", user.id)
            .maybeSingle()
        ).data;

  if (!admin || !admin.active) return null;

  const ctx: AdminContext = {
    authUserId: user.id,
    adminId: admin.id,
    fullName: admin.full_name,
    role: admin.role as AdminRole,
  };

  if (!mfaRequired) {
    if (verifiedTokenCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = verifiedTokenCache.keys().next().value;
      if (oldestKey) verifiedTokenCache.delete(oldestKey);
    }
    verifiedTokenCache.set(tokenKey, {
      ctx,
      expiresAt: Date.now() + ADMIN_AUTH_TTL_MS,
    });
  }

  return ctx;
}

/** Returns the current admin context or null if not signed in / not an admin (deduped per request). */
export const getAdminContext = cache(resolveAdminContext);

/** Throws UNAUTHORIZED/FORBIDDEN if the caller is not an active admin. */
export async function requireAdmin(allowedRoles?: AdminRole[]): Promise<AdminContext> {
  const ctx = await getAdminContext();
  if (!ctx) throw new AppError("UNAUTHORIZED", "Please sign in as an operator.");
  if (allowedRoles && !allowedRoles.includes(ctx.role)) {
    throw new AppError("FORBIDDEN", "Your role does not permit this action.");
  }
  return ctx;
}
