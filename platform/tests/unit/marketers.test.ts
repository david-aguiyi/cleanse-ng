import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, it, expect } from "vitest";
import { normalizeUsername, validateUsername } from "../../src/domain/marketer/username";
import { computeLeadCommission, maskClientName } from "../../src/domain/marketer/commission";
import { parseNigerianPhone } from "../../src/domain/settings/phone-format";

describe("Marketer & Affiliate Tracking System", () => {
  it("normalizes and validates marketer usernames, format, and reserved words", () => {
    expect(normalizeUsername("  Tobi_Lagos ")).toBe("tobi_lagos");
    expect(validateUsername("Tobi_Lagos")).toEqual({ valid: true, normalized: "tobi_lagos" });
    expect(validateUsername("ada-ibadan-01")).toEqual({ valid: true, normalized: "ada-ibadan-01" });

    // Too short / too long / bad characters
    expect(validateUsername("ab").valid).toBe(false);
    expect(validateUsername("a".repeat(21)).valid).toBe(false);
    expect(validateUsername("@tobi").valid).toBe(false);
    expect(validateUsername("tobi lagos").valid).toBe(false);

    // Reserved words
    for (const bad of ["admin", "API", "cleanse", "cleans", "marketer", "login", "www"]) {
      const res = validateUsername(bad);
      expect(res.valid).toBe(false);
      expect(res.reason).toMatch(/reserved/i);
    }
  });

  it("normalizes Nigerian phone numbers identically for duplicate & self-referral guards", () => {
    expect(parseNigerianPhone("0803 123 4567")?.international).toBe("+2348031234567");
    expect(parseNigerianPhone("+2348031234567")?.international).toBe("+2348031234567");
    expect(parseNigerianPhone("2348031234567")?.international).toBe("+2348031234567");
  });

  it("computes 20% commission accurately for 50% downpayment under cash_collected vs full_payment_only", () => {
    // ₦100,000 plan with 50% downpayment (₦50,000) under cash_collected
    const partialCash = computeLeadCommission({
      contractValue: 100000,
      amountPaid: 50000,
      commissionRate: 0.2,
      paymentStatus: "partial_paid",
      bookingStatus: "booked",
      unlockMode: "cash_collected",
    });
    expect(partialCash.commissionProjected).toBe(20000);
    expect(partialCash.commissionEarned).toBe(10000);
    expect(partialCash.commissionLocked).toBe(10000);
    expect(partialCash.netRevenueAfterCommission).toBe(40000);
    expect(partialCash.nextPayoutStatus).toBe("eligible");

    // Full payment completes unlock
    const fullCash = computeLeadCommission({
      contractValue: 100000,
      amountPaid: 100000,
      commissionRate: 0.2,
      paymentStatus: "fully_paid",
      bookingStatus: "completed",
      unlockMode: "cash_collected",
    });
    expect(fullCash.commissionEarned).toBe(20000);
    expect(fullCash.commissionLocked).toBe(0);
    expect(fullCash.netRevenueAfterCommission).toBe(80000);

    // Same 50% downpayment under full_payment_only stays locked
    const partialFullOnly = computeLeadCommission({
      contractValue: 100000,
      amountPaid: 50000,
      commissionRate: 0.2,
      paymentStatus: "partial_paid",
      bookingStatus: "booked",
      unlockMode: "full_payment_only",
    });
    expect(partialFullOnly.commissionEarned).toBe(0);
    expect(partialFullOnly.commissionLocked).toBe(20000);
    expect(partialFullOnly.nextPayoutStatus).toBe("locked");

    // Refunds/cancellations void unpaid commissions & flag paid ones
    const voided = computeLeadCommission({
      contractValue: 100000,
      amountPaid: 50000,
      commissionRate: 0.2,
      paymentStatus: "refunded",
      bookingStatus: "cancelled",
      existingPayoutStatus: "eligible",
    });
    expect(voided.nextPayoutStatus).toBe("voided");
    expect(voided.commissionEarned).toBe(0);
    expect(voided.clawbackRequired).toBe(false);

    const clawback = computeLeadCommission({
      contractValue: 100000,
      amountPaid: 50000,
      commissionRate: 0.2,
      paymentStatus: "refunded",
      bookingStatus: "cancelled",
      existingPayoutStatus: "paid",
    });
    expect(clawback.nextPayoutStatus).toBe("paid");
    expect(clawback.clawbackRequired).toBe(true);
  });

  it("masks client names for marketer privacy", () => {
    expect(maskClientName("Ada Okafor")).toBe("Ada O.");
    expect(maskClientName("Tunde")).toBe("Tunde");
    expect(maskClientName("")).toBe("Client");
  });

  it("injects [Ref: username] into WhatsApp booking URLs without duplicating", () => {
    const jsPath = path.resolve(__dirname, "../../public/index.js");
    const js = fs.readFileSync(jsPath, "utf8");
    const start = js.indexOf("var _REF_KEY = 'cleanse_ref_data';");
    const end = js.indexOf("function _getWaUrl(message)");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);

    const storage: Record<string, string> = {
      cleanse_ref_data: JSON.stringify({
        username: "tobi_lagos",
        expiresAt: Date.now() + 86400000,
      }),
    };
    const ctx: Record<string, any> = {
      window: { location: { search: "", pathname: "/" } },
      document: {
        cookie: "",
        getElementById: () => null,
      },
      localStorage: {
        getItem: (k: string) => storage[k] ?? null,
        setItem: (k: string, v: string) => {
          storage[k] = v;
        },
        removeItem: (k: string) => {
          delete storage[k];
        },
      },
      URLSearchParams,
      fetch: () => Promise.resolve(),
    };
    vm.runInNewContext(
      `${js.slice(start, end)}; globalThis.__append = _appendRefToWhatsAppMessage;`,
      ctx
    );

    const msg = ctx.__append("Hi Cleanse.ng! I'd like to book.");
    expect(msg).toBe("Hi Cleanse.ng! I'd like to book. [Ref: tobi_lagos]");
    // Does not double-append
    expect(ctx.__append(msg)).toBe("Hi Cleanse.ng! I'd like to book. [Ref: tobi_lagos]");
    // Manual code overrides stored ref
    expect(ctx.__append("Hi Cleanse.ng!", "Ada_Ibadan")).toBe("Hi Cleanse.ng! [Ref: ada_ibadan]");
  });

  it("includes all 4 marketer tables and constraints in migration 0023", () => {
    const sql = fs.readFileSync(
      path.resolve(__dirname, "../../supabase/migrations/0023_marketers_affiliate_system.sql"),
      "utf8"
    );
    expect(sql).toContain("create table if not exists public.marketers");
    expect(sql).toContain("create table if not exists public.referral_clicks");
    expect(sql).toContain("create table if not exists public.attributed_leads");
    expect(sql).toContain("create table if not exists public.commission_payouts");
    expect(sql).toContain("^[a-z0-9_-]{3,20}$");
  });
});
