import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, it, expect } from "vitest";
import {
  CLEANER_SHARE_BPS,
  suppliesDeductionPerVisit,
  fixedSuppliesTotalForPlan,
  splitCleanerPool,
  computeInvoiceJobEconomics,
  computeOrderMargin,
  isRegularCleaningService,
  getServiceCategory,
  isJobActiveForCalendar,
  targetStatusForUnservedVisit,
  selectEarningsForSettlement,
  isAddressUnlockedForSlot,
  isAddressUnlockedForTimestamp,
  isExternalCleanerRecord,
  normalizeDepositPct,
  resolveClientPaymentStatus,
  extractStoredPaymentStatus,
  computeClientPaymentBreakdown,
  classifyVisitTimelineGroup,
  compareActiveTimelineItems,
  planSyncedVisits,
} from "../../src/domain/job/pricing";
import { payoutConfig } from "../../src/config";
import {
  addCalendarMonthsIso,
  computeNextMonthlyPeriod,
} from "../../src/domain/invoice/schedule";
import {
  invoiceSaveSchema,
  invoiceJobStatusSchema,
  updateInvoiceJobCleanersSchema,
  updateClientPaymentSchema,
  markVisitServedSchema,
  cleanerBankAccountSchema,
  settlePayoutSchema,
  updateJobSuppliesSchema,
} from "../../src/validation/schemas";
import {
  summarizeMonthlyPayouts,
  resolveSettlementMonthKey,
  formatMonthLabel,
} from "../../src/domain/payout/payout-summary";
import { buildMonthlyAnalytics } from "../../src/domain/admin/monthly-analytics";

describe("Jobs, Supplies, 70% Pool & Settlement Rules", () => {
  it("defaults CLEANER_PAYOUT_BPS to 7000 (70%)", () => {
    expect(CLEANER_SHARE_BPS).toBe(7000);
    expect(payoutConfig.cleanerPayoutBps).toBe(7000);
  });

  it("uses Pooled Supplies Model (₦0 deducted per job; supplies logged globally in supplies_expenses)", () => {
    expect(suppliesDeductionPerVisit(1, "cleanse")).toBe(0);
    expect(suppliesDeductionPerVisit(2, "cleanse")).toBe(0);
    expect(suppliesDeductionPerVisit(3, "cleanse")).toBe(0);
    expect(suppliesDeductionPerVisit(4, "cleanse")).toBe(0);
    expect(suppliesDeductionPerVisit(5, "cleanse")).toBe(0);
    expect(suppliesDeductionPerVisit(4, "client")).toBe(0);
    expect(fixedSuppliesTotalForPlan(1, 1)).toBe(0);
    expect(fixedSuppliesTotalForPlan(2, 4)).toBe(0);
    expect(fixedSuppliesTotalForPlan(2, 8)).toBe(0);
    expect(fixedSuppliesTotalForPlan(4, 4)).toBe(0);
    expect(fixedSuppliesTotalForPlan(4, 8)).toBe(0);
  });

  it("hides exact house address until 1 hour before scheduled clean window (Africa/Lagos)", () => {
    // 8am - 12pm job on 2026-11-12 unlocks at 07:00+01:00
    expect(isAddressUnlockedForSlot("2026-11-12", "8am - 12pm", new Date("2026-11-11T18:00:00+01:00")).unlocked).toBe(false);
    expect(isAddressUnlockedForSlot("2026-11-12", "8am - 12pm", new Date("2026-11-12T06:59:59+01:00")).unlocked).toBe(false);
    expect(isAddressUnlockedForSlot("2026-11-12", "8am - 12pm", new Date("2026-11-12T07:00:00+01:00")).unlocked).toBe(true);
    expect(isAddressUnlockedForSlot("2026-11-12", "8am - 12pm", new Date("2026-11-13T00:00:01+01:00")).unlocked).toBe(false);

    // 1pm - 5pm unlocks at 12:00+01:00
    expect(isAddressUnlockedForSlot("2026-11-12", "1pm - 5pm", new Date("2026-11-12T11:59:00+01:00")).unlocked).toBe(false);
    expect(isAddressUnlockedForSlot("2026-11-12", "1pm - 5pm", new Date("2026-11-12T12:00:00+01:00")).unlocked).toBe(true);

    // Timestamp helper for online bookings
    const startIso = "2026-11-12T08:00:00+01:00";
    expect(isAddressUnlockedForTimestamp(startIso, new Date("2026-11-12T06:59:00+01:00")).unlocked).toBe(false);
    expect(isAddressUnlockedForTimestamp(startIso, new Date("2026-11-12T07:00:00+01:00")).unlocked).toBe(true);
  });

  it("splits the 70% pool strictly without rounding loss for 1 or 2 cleaners", () => {
    expect(splitCleanerPool(14000, 0)).toEqual([]);
    expect(splitCleanerPool(14000, 1)).toEqual([{ shareBps: 10000, amountNaira: 14000 }]);
    expect(splitCleanerPool(14000, 2)).toEqual([
      { shareBps: 5000, amountNaira: 7000 },
      { shareBps: 5000, amountNaira: 7000 },
    ]);

    // Odd-naira pool (e.g. ₦14,001) still sums strictly to poolNaira
    const oddSplit = splitCleanerPool(14001, 2);
    expect(oddSplit).toHaveLength(2);
    expect(oddSplit.reduce((sum, s) => sum + s.amountNaira, 0)).toBe(14001);
  });

  it("computes Price/Clean, full 70% Cleaner Pool (zero supplies deducted), optional Transport Support, and Custom Team Pay", () => {
    // 4BR monthly plan (4 visits), ₦80,000 total -> ₦20,000/clean, 70% = ₦14,000/clean
    const eco2Pros = computeInvoiceJobEconomics({
      totalNaira: 80000,
      sessionsCount: 4,
      bedrooms: 4,
      materialsBy: "cleanse",
      cleanerCount: 2,
    });
    expect(eco2Pros.pricePerCleanNaira).toBe(20000);
    expect(eco2Pros.suppliesTotalNaira).toBe(0);
    expect(eco2Pros.suppliesPerVisitNaira).toBe(0);
    expect(eco2Pros.netBasePerCleanNaira).toBe(20000);
    expect(eco2Pros.cleanerPoolPerCleanNaira).toBe(14000); // Full 70% of ₦20,000
    expect(eco2Pros.planCleanerCutNaira).toBe(56000); // 4 × ₦14,000
    expect(eco2Pros.planCleanseProfitNaira).toBe(24000); // ₦80,000 - ₦56,000
    expect(eco2Pros.cleanerSplits).toEqual([
      { shareBps: 5000, amountNaira: 7000 },
      { shareBps: 5000, amountNaira: 7000 },
    ]);

    // Optional Transport Support: Cleanse covers it — deducted from Cleanse profit ONLY (70% pool stays full)
    const ecoWithTransport = computeInvoiceJobEconomics({
      totalNaira: 30000,
      sessionsCount: 4,
      bedrooms: 2,
      cleanerCount: 1,
      transportSupportNaira: 2000,
    });
    expect(ecoWithTransport.pricePerCleanNaira).toBe(7500);
    expect(ecoWithTransport.cleanerPoolPerCleanNaira).toBe(5250); // Full 70% of ₦7,500
    expect(ecoWithTransport.planCleanerCutNaira).toBe(21000);
    expect(ecoWithTransport.transportSupportNaira).toBe(2000);
    expect(ecoWithTransport.planCleanseProfitNaira).toBe(7000); // ₦30,000 - ₦21,000 - ₦2,000

    // Non-regular Deep Cleaning with custom team pay (4 workers totaling ₦32,000) & transport support ₦3,000
    const deepCustom = computeInvoiceJobEconomics({
      totalNaira: 60000,
      sessionsCount: 1,
      bedrooms: 4,
      serviceName: "Deep Cleaning",
      cleanerCount: 4,
      customCleanerPoolPerCleanNaira: 32000,
      transportSupportNaira: 3000,
    });
    expect(deepCustom.suppliesIsFixed).toBe(false);
    expect(deepCustom.suppliesTotalNaira).toBe(0);
    expect(deepCustom.cleanerPoolPerCleanNaira).toBe(32000);
    expect(deepCustom.transportSupportNaira).toBe(3000);
    expect(deepCustom.planCleanseProfitNaira).toBe(25000); // ₦60,000 - ₦32,000 - ₦3,000

    // Non-regular schemas allow > 2 workers & custom pay
    const parsedTeam = updateInvoiceJobCleanersSchema.parse({
      cleaner_ids: [
        "11111111-1111-4111-8111-111111111111",
        "22222222-2222-4222-8222-222222222222",
        "33333333-3333-4333-8333-333333333333",
        "44444444-4444-4444-8444-444444444444",
      ],
      team: [
        { cleaner_id: "11111111-1111-4111-8111-111111111111", custom_pay_naira: 10000 },
        { cleaner_id: "22222222-2222-4222-8222-222222222222", custom_pay_naira: 8000 },
        { cleaner_id: "33333333-3333-4333-8333-333333333333", custom_pay_naira: 7000 },
        { cleaner_id: "44444444-4444-4444-8444-444444444444", custom_pay_naira: 7000 },
      ],
    });
    expect(parsedTeam.team).toHaveLength(4);
  });

  it("controls calendar slot reservation and visit transitions without erasing SERVED visits", () => {
    expect(isJobActiveForCalendar("ACTIVE", true)).toBe(true);
    expect(isJobActiveForCalendar("ACTIVE", false)).toBe(false);
    expect(isJobActiveForCalendar("PENDING", true)).toBe(false);
    expect(isJobActiveForCalendar("PAUSED", true)).toBe(false);
    expect(isJobActiveForCalendar("ENDED", true)).toBe(false);
    expect(isJobActiveForCalendar("TERMINATED", true)).toBe(false);

    const today = "2026-11-11";
    // SERVED is strictly preserved on ALL job lifecycle transitions
    for (const nextStatus of ["PENDING", "ACTIVE", "PAUSED", "ENDED", "TERMINATED"] as const) {
      expect(targetStatusForUnservedVisit(nextStatus, "SERVED", "2026-11-05", today)).toBe("SERVED");
      expect(targetStatusForUnservedVisit(nextStatus, "SERVED", "2026-11-15", today)).toBe("SERVED");
    }

    // PAUSED freezes upcoming SCHEDULED visits without discarding historical SCHEDULED ones
    expect(targetStatusForUnservedVisit("PAUSED", "SCHEDULED", "2026-11-15", today)).toBe("PAUSED");
    expect(targetStatusForUnservedVisit("PAUSED", "SCHEDULED", "2026-11-08", today)).toBe("SCHEDULED");

    // ENDED marks due/past SCHEDULED or PAUSED visits (<= today) as SERVED and cancels future ones;
    // TERMINATED cancels remaining unserved visits.
    expect(targetStatusForUnservedVisit("ENDED", "SCHEDULED", "2026-11-10", today)).toBe("SERVED");
    expect(targetStatusForUnservedVisit("ENDED", "SCHEDULED", "2026-11-11", today)).toBe("SERVED");
    expect(targetStatusForUnservedVisit("ENDED", "SCHEDULED", "2026-11-15", today)).toBe("CANCELLED");
    expect(targetStatusForUnservedVisit("TERMINATED", "PAUSED", "2026-11-18", today)).toBe("CANCELLED");

    // Re-activating restores paused/future cancelled visits back to SCHEDULED
    expect(targetStatusForUnservedVisit("ACTIVE", "PAUSED", "2026-11-15", today)).toBe("SCHEDULED");
    expect(targetStatusForUnservedVisit("ACTIVE", "CANCELLED", "2026-11-15", today)).toBe("SCHEDULED");
  });

  it("filters settlement earnings by cutoff date and prevents double payment", () => {
    const ledger = [
      { id: "e1", earned_on: "2026-10-20", amount_naira: 7000, payout_id: "p-oct" }, // already paid
      { id: "e2", earned_on: "2026-11-02", amount_naira: 14000, payout_id: null },
      { id: "e3", earned_on: "2026-11-10", amount_naira: 7000, payout_id: null },
      { id: "e4", earned_on: "2026-12-01", amount_naira: 14000, payout_id: null }, // after Nov cutoff
    ];

    const novSettlement = selectEarningsForSettlement(ledger, "2026-11-30");
    expect(novSettlement).toEqual({
      ids: ["e2", "e3"],
      totalNaira: 21000,
      count: 2,
    });

    // After marking e2 & e3 settled, re-running Nov settlement yields 0 (no double payment)
    const afterPaid = ledger.map((r) =>
      novSettlement.ids.includes(r.id) ? { ...r, payout_id: "p-nov" } : r
    );
    expect(selectEarningsForSettlement(afterPaid, "2026-11-30")).toEqual({
      ids: [],
      totalNaira: 0,
      count: 0,
    });
  });

  it("validates cleaner bank details, job assignments (max 2), and payout schemas", () => {
    expect(
      cleanerBankAccountSchema.safeParse({
        bank_name: "GTBank",
        account_number: "0123456789",
        account_name: "Adaeze Okafor",
      }).success
    ).toBe(true);

    expect(
      cleanerBankAccountSchema.safeParse({
        bank_name: "GTBank",
        account_number: "12345",
        account_name: "Adaeze Okafor",
      }).success
    ).toBe(false);

    const u1 = "11111111-1111-4111-8111-111111111111";
    const u2 = "22222222-2222-4222-8222-222222222222";
    const u3 = "33333333-3333-4333-8333-333333333333";

    expect(updateInvoiceJobCleanersSchema.safeParse({ cleaner_ids: [u1, u2] }).success).toBe(true);
    expect(updateInvoiceJobCleanersSchema.safeParse({ cleaner_ids: [u1, u2, u3] }).success).toBe(true);
    expect(
      updateInvoiceJobCleanersSchema.safeParse({
        cleaner_ids: Array.from({ length: 21 }, () => u1),
      }).success
    ).toBe(false);

    expect(invoiceJobStatusSchema.safeParse({ status: "TERMINATED" }).success).toBe(true);
    expect(markVisitServedSchema.safeParse({ action: "SERVED", cleaner_ids: [u1] }).success).toBe(true);
    expect(
      settlePayoutSchema.safeParse({
        period_key: "2026-11",
        cutoff_date: "2026-11-30",
        idempotency_key: u1,
      }).success
    ).toBe(true);

    const inv = invoiceSaveSchema.safeParse({
      num: "CLN-099",
      data: {
        client: "Akinloye",
        phone: "+234 903 174 6315",
        cleanerIds: [u1, u2],
        jobStatus: "ACTIVE",
        items: [{ d: "Monthly Plan", a: 86000 }],
      },
    });
    expect(inv.success).toBe(true);
  });

  it("keeps client phone, serving days/times, and cleaner pay out of the PDF derive() output", () => {
    const htmlPath = path.resolve(__dirname, "../../private/invoice-maker.html");
    const html = fs.readFileSync(htmlPath, "utf8");

    // Ensure every inline <script> in invoice-maker.html parses cleanly with zero syntax errors.
    for (const m of html.matchAll(/<script>([\s\S]*?)<\/script>/gi)) {
      expect(() => new vm.Script(m[1] ?? "")).not.toThrow();
    }

    const constStart = html.indexOf("const WORDS =");
    const constEnd = html.indexOf("function normSlotVal");
    const derivedStart = html.indexOf("/* ---------- derived content ---------- */");
    const derivedEnd = html.indexOf("/* ---------- layout (mm) ---------- */");
    expect(constStart).toBeGreaterThan(-1);
    expect(constEnd).toBeGreaterThan(constStart);
    expect(derivedStart).toBeGreaterThan(constEnd);
    expect(derivedEnd).toBeGreaterThan(derivedStart);

    const snippet = [
      html.slice(constStart, constEnd),
      "function normSlotVal(s) { return s || ''; }",
      "function weekdayOf() { return null; }",
      "function generateVisitsFromRule() { return []; }",
      html.slice(derivedStart, derivedEnd),
    ].join("\n");
    const context: Record<string, any> = {
      SRV: { contactPhone: "+234 913 066 3739" },
    };
    vm.runInNewContext(
      `${snippet}; globalThis.__derive = derive; globalThis.__autoTerms = autoTerms;`,
      context
    );

    const derived = context.__derive({
      num: "CLN-003",
      date: "2026-11-06",
      client: "Akinloye",
      phone: "09031746315",
      addr: "Carlton Gate Estate",
      area: "Akobo, Ibadan",
      beds: "4",
      kind: "Residential Home",
      billing: "monthly",
      svc: "Residential Home Cleaning",
      svcCustom: "",
      freq: "Once weekly",
      sessions: "4",
      startDate: "2026-11-06",
      endDate: "2026-12-06",
      visitDays: [6],
      visitSlot: "8am - 11am",
      visitDates: ["2026-11-07", "2026-11-14", "2026-11-21", "2026-11-28"],
      mat: "cleanse",
      equip: "cleanse",
      dep: "50",
      items: [{ d: "Monthly Cleaning Plan", a: "86000" }],
      accName: "Cleanse",
      bank: "GTBank",
      accNo: "0123456789",
      terms: null,
      cleanerIds: ["11111111-1111-4111-8111-111111111111"],
    });

    const serialized = JSON.stringify(derived);
    expect(serialized).not.toContain("09031746315");
    expect(serialized).not.toContain("Client Phone");
    expect(serialized).not.toContain("8am - 11am");
    expect(serialized).not.toContain("Saturday");
    expect(serialized).not.toContain("scheduleRows");
    expect(serialized).not.toContain("1500");
    expect(serialized).not.toContain("14000");
    expect(derived.client.some((row: { k: string }) => /phone/i.test(row.k))).toBe(false);
  });

  it("queries valid cleaner_account_status enum values (never invalid PAUSED)", () => {
    const jobSvc = fs.readFileSync(
      path.resolve(__dirname, "../../src/domain/job/invoice-job-service.ts"),
      "utf8"
    );
    const payoutSvc = fs.readFileSync(
      path.resolve(__dirname, "../../src/domain/payout/payout-service.ts"),
      "utf8"
    );
    expect(jobSvc).toContain(`["ACTIVE", "ONBOARDING", "INACTIVE"]`);
    expect(jobSvc).not.toContain(`"ACTIVE", "ONBOARDING", "PAUSED"`);
    expect(payoutSvc).toContain(`["ACTIVE", "ONBOARDING", "INACTIVE", "SUSPENDED"]`);
    expect(payoutSvc).not.toContain(`"ACTIVE", "ONBOARDING", "PAUSED"`);
  });

  it("summarizes cumulative total paid, per-month totals, and distinct workers paid per month", () => {
    const summary = summarizeMonthlyPayouts(
      [
        {
          cleaner_id: "c1",
          cleaner_name: "Aguiyi David",
          cleaner_code: "CLN-01",
          period_key: "2026-10",
          cutoff_date: "2026-10-31",
          settled_at: "2026-11-01T10:00:00Z",
          total_amount_naira: 20000,
          earning_count: 4,
        },
        {
          cleaner_id: "c1",
          cleaner_name: "Aguiyi David",
          cleaner_code: "CLN-01",
          period_key: "all",
          cutoff_date: "2026-11-15",
          settled_at: "2026-11-15T12:00:00Z",
          total_amount_naira: 12000,
          earning_count: 2,
        },
        {
          cleaner_id: "c1",
          cleaner_name: "Aguiyi David",
          cleaner_code: "CLN-01",
          period_key: "all",
          cutoff_date: "2026-11-30",
          settled_at: "2026-11-30T14:00:00Z",
          total_amount_naira: 8000,
          earning_count: 2,
        },
        {
          cleaner_id: "c2",
          cleaner_name: "Tunde Ade",
          cleaner_code: "CLN-02",
          period_key: "2026-11",
          cutoff_date: "2026-11-30",
          settled_at: "2026-11-30T15:00:00Z",
          total_amount_naira: 15000,
          earning_count: 3,
        },
      ],
      "2026-11"
    );

    expect(formatMonthLabel("2026-11")).toBe("Nov 2026");
    expect(
      resolveSettlementMonthKey({
        period_key: "2026-10",
        settled_at: "2026-11-01T10:00:00Z",
        cutoff_date: "2026-10-31",
      })
    ).toBe("2026-10");
    expect(
      resolveSettlementMonthKey({
        period_key: "all",
        settled_at: "2026-11-15T12:00:00Z",
        cutoff_date: "2026-11-15",
      })
    ).toBe("2026-11");

    expect(summary.cumulative_paid_naira).toBe(55000);
    expect(summary.cumulative_workers_paid_count).toBe(2);
    expect(summary.cumulative_cleans_count).toBe(11);
    expect(summary.cumulative_settlement_count).toBe(4);
    expect(summary.this_month_paid_naira).toBe(35000);
    expect(summary.this_month_workers_paid_count).toBe(2);

    expect(summary.months).toHaveLength(2);
    expect(summary.months[0]).toMatchObject({
      month_key: "2026-11",
      month_label: "Nov 2026",
      total_paid_naira: 35000,
      cumulative_paid_through_month_naira: 55000,
      workers_paid_count: 2,
      settlement_count: 3,
      cleans_count: 7,
    });
    expect(summary.months[0]?.workers[0]).toMatchObject({
      cleaner_id: "c1",
      amount_naira: 20000,
      cleans_count: 4,
    });
    expect(summary.months[1]).toMatchObject({
      month_key: "2026-10",
      month_label: "Oct 2026",
      total_paid_naira: 20000,
      cumulative_paid_through_month_naira: 20000,
      workers_paid_count: 1,
    });
  });

  it("qualifies cleaner_visit_earnings.payout_id inside settle_cleaner_payout (0016)", () => {
    const sqlPath = path.resolve(
      __dirname,
      "../../supabase/migrations/0016_fix_settle_payout_ambiguity.sql"
    );
    const sql = fs.readFileSync(sqlPath, "utf8");
    expect(sql).toMatch(/create or replace function settle_cleaner_payout/i);
    expect(sql).toContain("cve.payout_id is null");
    expect(sql).not.toMatch(/\band\s+payout_id\s+is\s+null/i);
  });

  it("allows 8am - 12pm and 1pm - 5pm visit slots in migration 0018", () => {
    const sqlPath = path.resolve(
      __dirname,
      "../../supabase/migrations/0018_fix_visit_slots_and_backfill.sql"
    );
    const sql = fs.readFileSync(sqlPath, "utf8");
    expect(sql).toContain("'8am - 12pm'");
    expect(sql).toContain("'1pm - 5pm'");
    expect(sql).toContain("invoice_job_visits_slot_check");
  });

  it("classifies Regular vs Non-Regular cleanings, pools supplies globally, and deducts optional Transport Support", () => {
    expect(isRegularCleaningService("Residential Home Cleaning")).toBe(true);
    expect(isRegularCleaningService("Regular Cleaning")).toBe(true);
    expect(isRegularCleaningService("Deep Cleaning")).toBe(false);
    expect(isRegularCleaningService("Move-in Cleaning")).toBe(false);
    expect(isRegularCleaningService("Move-out Cleaning")).toBe(false);
    expect(isRegularCleaningService("Post-Fumigation Cleaning")).toBe(false);
    expect(isRegularCleaningService("Kitchen Deep Clean")).toBe(false);

    // Pooled Supplies Model: ₦0 deducted per job across ALL service types
    expect(suppliesDeductionPerVisit(3, "cleanse", "Move-in Cleaning")).toBe(0);
    expect(suppliesDeductionPerVisit(3, "cleanse", "Residential Home Cleaning")).toBe(0);

    const moveInEco = computeInvoiceJobEconomics({
      totalNaira: 25000,
      sessionsCount: 1,
      bedrooms: 3,
      serviceName: "Move-in Cleaning",
    });
    expect(moveInEco.suppliesIsFixed).toBe(false);
    expect(moveInEco.suppliesPerVisitNaira).toBe(0);
    expect(moveInEco.cleanerPoolPerCleanNaira).toBe(17500); // Full 70% of ₦25,000

    // Monthly contract margin (2 of 4 served) with optional Transport Support (₦2,000)
    const monthlyMargin = computeOrderMargin({
      invoiceTotalNaira: 40000,
      pricePerCleanNaira: 10000,
      sessionsCount: 4,
      suppliesIsFixed: true,
      suppliesPerVisitNaira: 0,
      suppliesActualTotalNaira: null,
      cleanerPoolPerCleanNaira: 7000,
      servedVisitsCount: 2,
      paidEarningsNaira: 7000,
      unpaidEarningsNaira: 7000,
      transportSupportNaira: 2000,
    });
    expect(monthlyMargin.suppliesTotalNaira).toBe(0);
    expect(monthlyMargin.cleanerPayoutNaira).toBe(28000);
    expect(monthlyMargin.transportSupportNaira).toBe(2000);
    expect(monthlyMargin.netProfitNaira).toBe(10000); // 40,000 - 28,000 - 2,000
    expect(monthlyMargin.profitMarginPct).toBe(25);
    expect(monthlyMargin.realizedRevenueNaira).toBe(20000);
    expect(monthlyMargin.realizedTransportSupportNaira).toBe(1000);
    expect(monthlyMargin.realizedProfitNaira).toBe(5000);

    // Locked paid cleaner payout is preserved even if formula changed later
    const lockedMargin = computeOrderMargin({
      invoiceTotalNaira: 25000,
      pricePerCleanNaira: 25000,
      sessionsCount: 1,
      suppliesIsFixed: false,
      suppliesPerVisitNaira: 0,
      suppliesActualTotalNaira: null,
      cleanerPoolPerCleanNaira: 17500,
      servedVisitsCount: 1,
      paidEarningsNaira: 16450,
      unpaidEarningsNaira: 0,
      transportSupportNaira: 1500,
    });
    expect(lockedMargin.hasLockedPayoutOverride).toBe(true);
    expect(lockedMargin.cleanerPayoutNaira).toBe(16450);
    expect(lockedMargin.netProfitNaira).toBe(7050); // 25,000 - 16,450 - 1,500

    // Verify migration 0026 exists with pooled supplies ledger & transport columns
    const mig026 = fs.readFileSync(
      path.resolve(__dirname, "../../supabase/migrations/0026_pooled_supplies_and_transport.sql"),
      "utf8"
    );
    expect(mig026).toContain("create table if not exists public.supplies_expenses");
    expect(mig026).toContain("transport_support_enabled boolean not null default false");
    expect(mig026).toContain("transport_support_naira bigint not null default 0");

    // Monthly analytics subtracts shared suppliesExpenses from monthly netProfitNaira
    const pooledAnalytics = buildMonthlyAnalytics({
      currentMonthKey: "2026-12",
      orders: [{ monthKey: "2026-12", revenueNaira: 50000, netProfitNaira: 15000 }],
      suppliesExpenses: [{ month_key: "2026-12", amount_naira: 6000 }],
      payouts: [],
      unpaidEarnings: [],
      onboardings: [],
      cleaners: [],
    });
    const dec = pooledAnalytics.find((m) => m.monthKey === "2026-12")!;
    expect(dec.suppliesNaira).toBe(6000);
    expect(dec.netProfitNaira).toBe(9000);
    expect(lockedMargin.profitMarginPct).toBe(28.2);

    // Validation & migration 0019 checks
    expect(updateJobSuppliesSchema.parse({ actual_supplies_naira: 4000, supplies_notes: "Hypo & degreaser" }))
      .toEqual({ actual_supplies_naira: 4000, supplies_notes: "Hypo & degreaser" });
    expect(() => updateJobSuppliesSchema.parse({ actual_supplies_naira: -500 })).toThrow();

    const sql019 = fs.readFileSync(
      path.resolve(__dirname, "../../supabase/migrations/0019_variable_supplies_and_margin.sql"),
      "utf8"
    );
    expect(sql019).toContain("supplies_is_fixed");
    expect(sql019).toContain("supplies_actual_total_naira");
  });

  it("builds chronological monthly analytics with zero-filled gaps across all tracked metrics", () => {
    const series = buildMonthlyAnalytics({
      currentMonthKey: "2026-12",
      orders: [
        { monthKey: "2026-10", revenueNaira: 20000, netProfitNaira: 5760, suppliesTotalNaira: 800 },
        { monthKey: "2026-12", revenueNaira: 50000, netProfitNaira: 14548, suppliesTotalNaira: 1500 },
        { monthKey: "2026-12", revenueNaira: 25000, netProfitNaira: 7260, suppliesTotalNaira: 800 },
      ],
      payouts: [
        { settled_at: "2026-12-11T01:14:21Z", total_amount_naira: 37870 },
        { settled_at: "2026-12-11T01:33:28Z", total_amount_naira: 16450 },
      ],
      unpaidEarnings: [{ earned_on: "2026-12-23", amount_naira: 8488 }],
      onboardings: [
        { created_at: "2026-11-10T10:00:00Z" },
        { created_at: "2026-12-02T09:00:00Z" },
        { created_at: "2026-12-05T12:00:00Z" },
      ],
      cleaners: [{ created_at: "2026-11-12T10:00:00Z" }],
    });

    expect(series.length).toBe(12); // Jan 2026 -> Dec 2026
    expect(series[0]?.monthKey).toBe("2026-01");
    expect(series[series.length - 1]?.monthKey).toBe("2026-12");

    const oct = series.find((m) => m.monthKey === "2026-10")!;
    expect(oct.ordersCount).toBe(1);
    expect(oct.revenueNaira).toBe(20000);
    expect(oct.netProfitNaira).toBe(5760);
    expect(oct.suppliesNaira).toBe(800);

    const nov = series.find((m) => m.monthKey === "2026-11")!;
    expect(nov.ordersCount).toBe(0);
    expect(nov.onboardingsCount).toBe(1);
    expect(nov.newProsCount).toBe(1);

    const dec = series.find((m) => m.monthKey === "2026-12")!;
    expect(dec.ordersCount).toBe(2);
    expect(dec.revenueNaira).toBe(75000);
    expect(dec.netProfitNaira).toBe(21808);
    expect(dec.suppliesNaira).toBe(2300);
    expect(dec.cleanerPaidNaira).toBe(54320);
    expect(dec.cleanerOwedNaira).toBe(8488);
    expect(dec.onboardingsCount).toBe(2);
  });

  it("advances monthly renewal periods cleanly (including month-end clamping) and includes renewal migration SQL", () => {
    expect(addCalendarMonthsIso("2026-01-31", 1)).toBe("2026-02-28");
    expect(addCalendarMonthsIso("2026-11-17", 1)).toBe("2026-12-17");

    const next = computeNextMonthlyPeriod({
      startDate: "2026-11-17",
      endDate: "2026-12-17",
      svc: "Residential Home Cleaning",
      freq: "Once weekly",
      visitDays: ["tuesday"],
      sessions: 4,
    });
    expect(next.startDate).toBe("2026-12-17");
    expect(next.endDate).toBe("2027-01-17");
    expect(next.scheduledVisits.length).toBeGreaterThan(0);
    expect(next.scheduledVisits.every((v) => v.date >= "2026-12-17" && v.date <= "2027-01-17")).toBe(true);

    const migSql = fs.readFileSync(
      path.resolve(__dirname, "../../supabase/migrations/0024_job_monthly_renewal.sql"),
      "utf8"
    );
    expect(migSql).toContain("auto_renew boolean not null default false");
    expect(migSql).toContain("invoice_jobs_renewed_from_uidx");
    expect(migSql).toContain("invoice_jobs_auto_renew_due_idx");
  });

  it("identifies outside cleaners cleanly via is_external flag or EXT- cleaner_code prefix", () => {
    expect(isExternalCleanerRecord(null)).toBe(false);
    expect(isExternalCleanerRecord({ cleaner_code: "CLN-004", is_external: false })).toBe(false);
    expect(isExternalCleanerRecord({ cleaner_code: "EXT-001", is_external: false })).toBe(true);
    expect(isExternalCleanerRecord({ cleaner_code: "ext-012" })).toBe(true);
    expect(isExternalCleanerRecord({ cleaner_code: "CLN-099", is_external: true })).toBe(true);
  });

  it("computes 50% / partial deposit paid and remaining balance to request accurately (no reminders)", () => {
    expect(normalizeDepositPct(undefined, 50)).toBe(50);
    expect(normalizeDepositPct("50")).toBe(50);
    expect(normalizeDepositPct(150)).toBe(100);
    expect(normalizeDepositPct(-10)).toBe(1);

    // Legacy status inference when client_payment_status is unset
    expect(resolveClientPaymentStatus(undefined, "PENDING", 50)).toBe("UNPAID");
    expect(resolveClientPaymentStatus(undefined, "TERMINATED", 50)).toBe("UNPAID");
    expect(resolveClientPaymentStatus(undefined, "ACTIVE", 50)).toBe("DEPOSIT_PAID");
    expect(resolveClientPaymentStatus(undefined, "ACTIVE", 100)).toBe("FULLY_PAID");
    expect(resolveClientPaymentStatus(undefined, "ENDED", 50)).toBe("FULLY_PAID");

    // Explicit UNPAID (0%)
    const unpaid = computeClientPaymentBreakdown({
      totalNaira: 86000,
      rawDepositPct: 50,
      paymentStatus: "UNPAID",
      jobStatus: "PENDING",
    });
    expect(unpaid).toMatchObject({
      paymentStatus: "UNPAID",
      amountPaidNaira: 0,
      balanceDueNaira: 86000,
      paidPct: 0,
    });

    // Explicit 50% DEPOSIT_PAID
    const half = computeClientPaymentBreakdown({
      totalNaira: 86000,
      rawDepositPct: 50,
      paymentStatus: "DEPOSIT_PAID",
      jobStatus: "ACTIVE",
    });
    expect(half).toMatchObject({
      paymentStatus: "DEPOSIT_PAID",
      depositPct: 50,
      amountPaidNaira: 43000,
      balanceDueNaira: 43000,
      paidPct: 50,
    });

    // Odd-naira custom deposit % guarantees amountPaidNaira + balanceDueNaira === totalNaira
    const customOdd = computeClientPaymentBreakdown({
      totalNaira: 55555,
      rawDepositPct: 60,
      paymentStatus: "DEPOSIT_PAID",
      jobStatus: "ACTIVE",
    });
    expect(customOdd.amountPaidNaira + customOdd.balanceDueNaira).toBe(55555);
    expect(customOdd.depositPct).toBe(60);

    // Switching a 100% upfront invoice into DEPOSIT_PAID defaults the split to 50%
    const switchedToHalf = computeClientPaymentBreakdown({
      totalNaira: 70000,
      rawDepositPct: 100,
      paymentStatus: "DEPOSIT_PAID",
      jobStatus: "ACTIVE",
    });
    expect(switchedToHalf.depositPct).toBe(50);
    expect(switchedToHalf.amountPaidNaira).toBe(35000);
    expect(switchedToHalf.balanceDueNaira).toBe(35000);

    // Explicit 100% FULLY_PAID
    const full = computeClientPaymentBreakdown({
      totalNaira: 86000,
      rawDepositPct: 50,
      paymentStatus: "FULLY_PAID",
      jobStatus: "ACTIVE",
    });
    expect(full).toMatchObject({
      paymentStatus: "FULLY_PAID",
      amountPaidNaira: 86000,
      balanceDueNaira: 0,
      paidPct: 100,
    });
  });

  it("classifies and orders Active Serving Timeline items by who is served first", () => {
    const today = "2026-12-28";
    expect(classifyVisitTimelineGroup("2026-12-28", today)).toBe("TODAY");
    expect(classifyVisitTimelineGroup("2026-12-29", today)).toBe("TOMORROW");
    expect(classifyVisitTimelineGroup("2027-01-03", today)).toBe("THIS_WEEK");
    expect(classifyVisitTimelineGroup("2027-01-10", today)).toBe("UPCOMING");
    expect(classifyVisitTimelineGroup("2026-12-25", today)).toBe("NEEDS_SCHEDULE");
    expect(classifyVisitTimelineGroup(null, today)).toBe("NEEDS_SCHEDULE");

    const items = [
      { invoiceNumber: "CLN-010", clientName: "Zainab", nextVisitDate: null, nextVisitSlot: null },
      { invoiceNumber: "CLN-012", clientName: "Bola", nextVisitDate: "2026-12-28", nextVisitSlot: "1pm - 5pm" },
      { invoiceNumber: "CLN-015", clientName: "Tunde", nextVisitDate: "2026-12-29", nextVisitSlot: "8am - 12pm" },
      { invoiceNumber: "CLN-011", clientName: "Ada", nextVisitDate: "2026-12-28", nextVisitSlot: "8am - 12pm" },
    ];
    const sorted = items.slice().sort((a, b) => compareActiveTimelineItems(a, b, today));
    expect(sorted.map((x) => x.invoiceNumber)).toEqual([
      "CLN-011", // Today 8am - 12pm
      "CLN-012", // Today 1pm - 5pm
      "CLN-015", // Tomorrow 8am - 12pm
      "CLN-010", // Needs next date
    ]);
  });

  it("validates outside cleaner schemas, direct payouts, payment updates, and migration 0025 SQL", () => {
    expect(
      updateClientPaymentSchema.safeParse({ payment_status: "DEPOSIT_PAID", deposit_pct: 50 }).success
    ).toBe(true);
    expect(
      updateClientPaymentSchema.safeParse({ payment_status: "FULLY_PAID" }).success
    ).toBe(true);
    expect(
      updateClientPaymentSchema.safeParse({ payment_status: "INVALID" }).success
    ).toBe(false);

    expect(
      updateInvoiceJobCleanersSchema.safeParse({
        team: [
          { cleaner_id: null, outside_name: "Chinedu Okafor", custom_pay_naira: 12000 },
          {
            cleaner_id: "11111111-1111-4111-8111-111111111111",
            outside_name: null,
            custom_pay_naira: 10000,
          },
        ],
      }).success
    ).toBe(true);

    expect(
      invoiceSaveSchema.safeParse({
        num: "CLN-105",
        data: {
          client: "Chief Adeyemi",
          svc: "Deep Cleaning",
          billing: "oneoff",
          jobStatus: "ACTIVE",
          clientPaymentStatus: "DEPOSIT_PAID",
          cleanerTeam: [
            { cleaner_id: "__outside_new__", outside_name: "Kunle Outside", pay_naira: 15000 },
          ],
          items: [{ d: "4BR Deep Cleaning", a: 90000 }],
        },
      }).success
    ).toBe(true);

    expect(
      settlePayoutSchema.safeParse({
        period_key: "all",
        cutoff_date: "2026-12-28",
        idempotency_key: "11111111-1111-4111-8111-111111111111",
        direct_payout: true,
      }).success
    ).toBe(true);

    const mig025 = fs.readFileSync(
      path.resolve(
        __dirname,
        "../../supabase/migrations/0025_outside_cleaners_and_partial_payments.sql"
      ),
      "utf8"
    );
    expect(mig025).toContain("add column if not exists is_external boolean not null default false");
    expect(mig025).toContain("alter column phone_e164 drop not null");
    expect(mig025).toContain("add column if not exists client_payment_status text");
    expect(mig025).toContain("add column if not exists amount_paid_naira bigint");
    expect(mig025).toContain("add column if not exists balance_due_naira bigint");
  });

  it("caps re-synced visits at sessions_count when weekdays change mid-month with preserved SERVED visits", () => {
    const plan = planSyncedVisits({
      sessionsCount: 4,
      currentVisits: [
        { id: "v1", visit_date: "2026-12-11", slot: "8am - 12pm", status: "SERVED" },
        { id: "v2", visit_date: "2026-12-18", slot: "8am - 12pm", status: "SERVED" },
        { id: "v3", visit_date: "2026-12-25", slot: "8am - 12pm", status: "SERVED" },
        { id: "v4", visit_date: "2027-01-01", slot: "8am - 12pm", status: "SCHEDULED" },
      ],
      desiredVisits: [
        { date: "2026-12-24", slot: "8am - 12pm" },
        { date: "2026-12-31", slot: "8am - 12pm" },
      ],
    });

    expect(plan.removeIds).toEqual(["v4"]);
    expect(plan.toInsert).toEqual([{ date: "2026-12-31", slot: "8am - 12pm" }]);
  });

  it("uses Paid Monies for revenue & profit, handles half-paid termination (Hilda), and tracks To Be Balanced", () => {
    // Hilda CLN-007 while ACTIVE: ₦25,000 invoice, 4 visits, 50% paid (₦12,500), 2 visits served @ ₦4,235 = ₦8,470
    const hildaActive = computeOrderMargin({
      invoiceTotalNaira: 25000,
      pricePerCleanNaira: 6250,
      sessionsCount: 4,
      suppliesIsFixed: true,
      suppliesPerVisitNaira: 0,
      suppliesActualTotalNaira: null,
      cleanerPoolPerCleanNaira: 4235,
      servedVisitsCount: 2,
      paidEarningsNaira: 8470,
      unpaidEarningsNaira: 0,
      jobStatus: "ACTIVE",
      amountPaidNaira: 12500,
      balanceDueNaira: 12500,
      waivedBalanceNaira: 0,
    });
    expect(hildaActive.invoiceTotalNaira).toBe(25000);
    expect(hildaActive.revenueNaira).toBe(12500);
    expect(hildaActive.balanceDueNaira).toBe(12500);
    expect(hildaActive.cleanerPayoutNaira).toBe(8470);
    expect(hildaActive.netProfitNaira).toBe(4030);
    expect(hildaActive.profitMarginPct).toBe(32.2);

    // Hilda TERMINATED: balance due closes to ₦0, unserved ₦12,500 recorded as waivedBalanceNaira
    const termPay = computeClientPaymentBreakdown({
      totalNaira: 25000,
      rawDepositPct: 50,
      paymentStatus: "DEPOSIT_PAID",
      jobStatus: "TERMINATED",
      servedVisitsCount: 2,
    });
    expect(termPay.amountPaidNaira).toBe(12500);
    expect(termPay.balanceDueNaira).toBe(0);
    expect(termPay.waivedBalanceNaira).toBe(12500);

    const hildaTerminated = computeOrderMargin({
      invoiceTotalNaira: 25000,
      pricePerCleanNaira: 6250,
      sessionsCount: 4,
      suppliesIsFixed: true,
      suppliesPerVisitNaira: 0,
      suppliesActualTotalNaira: null,
      cleanerPoolPerCleanNaira: 4235,
      servedVisitsCount: 2,
      paidEarningsNaira: 8470,
      unpaidEarningsNaira: 0,
      jobStatus: "TERMINATED",
      amountPaidNaira: termPay.amountPaidNaira,
      balanceDueNaira: termPay.balanceDueNaira,
      waivedBalanceNaira: termPay.waivedBalanceNaira,
    });
    expect(hildaTerminated.revenueNaira).toBe(12500);
    expect(hildaTerminated.cleanerPayoutNaira).toBe(8470);
    expect(hildaTerminated.netProfitNaira).toBe(4030);
    expect(hildaTerminated.balanceDueNaira).toBe(0);
    expect(hildaTerminated.waivedBalanceNaira).toBe(12500);

    // FULLY_PAID collects full invoice
    const full = computeOrderMargin({
      invoiceTotalNaira: 25000,
      pricePerCleanNaira: 6250,
      sessionsCount: 4,
      suppliesIsFixed: true,
      suppliesPerVisitNaira: 0,
      suppliesActualTotalNaira: null,
      cleanerPoolPerCleanNaira: 4235,
      servedVisitsCount: 4,
      paidEarningsNaira: 16940,
      unpaidEarningsNaira: 0,
      jobStatus: "ENDED",
      amountPaidNaira: 25000,
      balanceDueNaira: 0,
      waivedBalanceNaira: 0,
    });
    expect(full.revenueNaira).toBe(25000);
    expect(full.balanceDueNaira).toBe(0);

    // Legacy TERMINATED with served visits > 0 infers DEPOSIT_PAID / FULLY_PAID instead of UNPAID
    expect(resolveClientPaymentStatus(undefined, "TERMINATED", 50, 2)).toBe("DEPOSIT_PAID");
    expect(resolveClientPaymentStatus(undefined, "TERMINATED", 100, 2)).toBe("FULLY_PAID");

    // Pre-0025 sentinel detection: UNPAID with 0/0 amounts & no timestamps on non-PENDING job -> undefined
    expect(
      extractStoredPaymentStatus(
        {
          status: "ACTIVE",
          invoice_total_naira: 25000,
          client_payment_status: "UNPAID",
          amount_paid_naira: 0,
          balance_due_naira: 0,
          deposit_paid_at: null,
          fully_paid_at: null,
        },
        {}
      )
    ).toBeUndefined();
    expect(
      extractStoredPaymentStatus(
        {
          status: "ACTIVE",
          invoice_total_naira: 25000,
          client_payment_status: "UNPAID",
          amount_paid_naira: 0,
          balance_due_naira: 25000,
          deposit_paid_at: null,
          fully_paid_at: null,
        },
        {}
      )
    ).toBe("UNPAID");

    // Monthly analytics sums toBeBalancedNaira per month
    const analyticsWithBalance = buildMonthlyAnalytics({
      currentMonthKey: "2026-12",
      orders: [
        { monthKey: "2026-12", revenueNaira: 12500, netProfitNaira: 4030, balanceDueNaira: 12500 },
        { monthKey: "2026-12", revenueNaira: 30000, netProfitNaira: 9000, balanceDueNaira: 10000 },
      ],
      payouts: [],
      unpaidEarnings: [],
      onboardings: [],
      cleaners: [],
    });
    const dec = analyticsWithBalance.find((m) => m.monthKey === "2026-12")!;
    expect(dec.toBeBalancedNaira).toBe(22500);

    // Routine (regular) cleaning accepts outside cleaners in invoiceSaveSchema
    expect(
      invoiceSaveSchema.safeParse({
        num: "CLN-208",
        data: {
          client: "Ada Regular",
          svc: "Residential Home Cleaning",
          billing: "monthly",
          jobStatus: "ACTIVE",
          clientPaymentStatus: "DEPOSIT_PAID",
          cleanerTeam: [
            { cleaner_id: "__outside_new__", outside_name: "Tunde Outside", pay_naira: null },
          ],
          items: [{ d: "Monthly Residential Cleaning", a: 40000 }],
        },
      }).success
    ).toBe(true);
  });

  it("separates Routine Cleaning money from Deep & Post-Construction money in category and monthly analytics", () => {
    expect(getServiceCategory("Residential Home Cleaning")).toBe("ROUTINE");
    expect(getServiceCategory("Routine Cleaning")).toBe("ROUTINE");
    expect(getServiceCategory("Deep Cleaning")).toBe("DEEP_POST_CONSTRUCTION");
    expect(getServiceCategory("Post-Construction Cleaning")).toBe("DEEP_POST_CONSTRUCTION");
    expect(getServiceCategory("Move-in Cleaning")).toBe("DEEP_POST_CONSTRUCTION");
    expect(getServiceCategory("Custom Service", false)).toBe("DEEP_POST_CONSTRUCTION");

    const series = buildMonthlyAnalytics({
      currentMonthKey: "2026-12",
      orders: [
        {
          monthKey: "2026-12",
          revenueNaira: 25000,
          netProfitNaira: 8060,
          serviceCategory: "ROUTINE",
        },
        {
          monthKey: "2026-12",
          revenueNaira: 120000,
          netProfitNaira: 45000,
          serviceCategory: "DEEP_POST_CONSTRUCTION",
        },
      ],
      payouts: [],
      unpaidEarnings: [],
      onboardings: [],
      cleaners: [],
    });

    const dec = series.find((m) => m.monthKey === "2026-12")!;
    expect(dec.routineOrdersCount).toBe(1);
    expect(dec.routineRevenueNaira).toBe(25000);
    expect(dec.routineProfitNaira).toBe(8060);
    expect(dec.deepOrdersCount).toBe(1);
    expect(dec.deepRevenueNaira).toBe(120000);
    expect(dec.deepProfitNaira).toBe(45000);
  });
});

