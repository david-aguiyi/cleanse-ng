import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, it, expect } from "vitest";
import { formatNairaFromKobo } from "@/lib/money";
import { resolvePlanPrice } from "@/domain/pricing/plan-pricing";

describe("formatNairaFromKobo", () => {
  it("formats the seeded regular-cleaning prices (Appendix A.3)", () => {
    expect(formatNairaFromKobo(900000)).toBe("₦9,000");
    expect(formatNairaFromKobo(1300000)).toBe("₦13,000");
    expect(formatNairaFromKobo(1700000)).toBe("₦17,000");
    expect(formatNairaFromKobo(2000000)).toBe("₦20,000");
    expect(formatNairaFromKobo(2500000)).toBe("₦25,000");
  });

  it("handles zero", () => {
    expect(formatNairaFromKobo(0)).toBe("₦0");
  });

  it("matches canonical 1BR/2BR plan pricing with client CLEANSE_PRICING", () => {
    expect(resolvePlanPrice(1, "ONE_TIME")?.totalKobo).toBe(900000);
    expect(resolvePlanPrice(1, "WEEKLY")?.totalKobo).toBe(2500000);
    expect(resolvePlanPrice(1, "MONTHLY")?.totalKobo).toBe(4000000);
    expect(resolvePlanPrice(2, "ONE_TIME")?.totalKobo).toBe(1200000);
    expect(resolvePlanPrice(2, "WEEKLY")?.totalKobo).toBe(3000000);
    expect(resolvePlanPrice(2, "MONTHLY")?.totalKobo).toBe(5000000);

    const js = fs.readFileSync(path.resolve(__dirname, "../../public/index.js"), "utf8");
    const m = js.match(/const CLEANSE_PRICING\s*=\s*(\{[\s\S]*?\n\});/);
    expect(m).toBeTruthy();
    const clientPricing = vm.runInNewContext(`(${m![1]})`) as Record<number, Record<string, { visits: number; total: number }>>;
    for (const beds of [1, 2, 3, 4, 5]) {
      for (const freq of ["ONE_TIME", "WEEKLY", "MONTHLY"] as const) {
        const clientCell = clientPricing[beds]?.[freq];
        expect(clientCell).toBeDefined();
        expect((clientCell?.total ?? 0) * 100).toBe(resolvePlanPrice(beds, freq)?.totalKobo);
      }
    }
  });
});
