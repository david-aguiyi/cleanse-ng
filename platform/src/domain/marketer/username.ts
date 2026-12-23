export const USERNAME_REGEX = /^[a-z0-9_-]{3,20}$/;

export const RESERVED_USERNAMES = new Set([
  "admin",
  "api",
  "auth",
  "booking",
  "bookings",
  "cleanse",
  "cleans",
  "dashboard",
  "help",
  "login",
  "logout",
  "marketer",
  "marketers",
  "null",
  "pro",
  "ref",
  "settings",
  "signup",
  "support",
  "undefined",
  "www",
]);

export function normalizeUsername(raw: string | null | undefined): string {
  return String(raw ?? "").trim().toLowerCase();
}

export interface UsernameValidationResult {
  valid: boolean;
  normalized: string;
  reason?: string;
}

export function validateUsername(raw: string | null | undefined): UsernameValidationResult {
  const normalized = normalizeUsername(raw);
  if (!normalized) {
    return { valid: false, normalized, reason: "Enter a username." };
  }
  if (normalized.length < 3 || normalized.length > 20) {
    return {
      valid: false,
      normalized,
      reason: "Username must be 3–20 characters long.",
    };
  }
  if (!USERNAME_REGEX.test(normalized)) {
    return {
      valid: false,
      normalized,
      reason: "Use only letters, numbers, underscores (_), or hyphens (-).",
    };
  }
  if (RESERVED_USERNAMES.has(normalized)) {
    return {
      valid: false,
      normalized,
      reason: "This username is reserved. Please choose another one.",
    };
  }
  return { valid: true, normalized };
}
