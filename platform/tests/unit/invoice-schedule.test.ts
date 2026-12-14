import { describe, it, expect } from "vitest";
import {
  normalizeSlot,
  generateScheduledVisits,
  expandInvoiceVisits,
  toLagosDateAndSlot,
  summariseInvoiceSchedule,
} from "../../src/domain/invoice/schedule";
import { nextSequentialInvoiceNumber, parseInvoiceNumber, formatInvoiceNumber } from "../../src/domain/invoice/numbering";
import { invoiceSaveSchema } from "../../src/validation/schemas";

describe("Invoice & Calendar Schedule Helpers", () => {
  it("normalizes canonical and freeform slot strings safely", () => {
    expect(normalizeSlot("8am - 12pm")).toBe("8am - 12pm");
    expect(normalizeSlot("8am–12pm")).toBe("8am - 12pm");
    expect(normalizeSlot("8am - 11am")).toBe("8am - 12pm");
    expect(normalizeSlot("morning")).toBe("8am - 12pm");
    expect(normalizeSlot("09:30")).toBe("8am - 12pm");

    expect(normalizeSlot("1pm - 5pm")).toBe("1pm - 5pm");
    expect(normalizeSlot("1pm–5pm")).toBe("1pm - 5pm");
    expect(normalizeSlot("midday")).toBe("1pm - 5pm");
    expect(normalizeSlot("12:00")).toBe("1pm - 5pm");
    expect(normalizeSlot("afternoon")).toBe("1pm - 5pm");

    expect(normalizeSlot("2pm - 5pm")).toBe("1pm - 5pm");
    expect(normalizeSlot("14:00")).toBe("1pm - 5pm");
    expect(normalizeSlot("evening")).toBe("1pm - 5pm");

    expect(normalizeSlot("")).toBeNull();
    expect(normalizeSlot(null)).toBeNull();
    expect(normalizeSlot("unknown text")).toBeNull();
  });

  it("caps weekly generated visits to session count and enforces Sunday 1pm - 5pm", () => {
    // 2026-11-07..2026-12-07 contains 5 Saturdays, but a 4-session plan must reserve 4.
    const weekly = generateScheduledVisits({
      billing: "monthly",
      svc: "Residential Home Cleaning",
      freq: "Once weekly",
      sessions: 4,
      startDate: "2026-11-07",
      endDate: "2026-12-07",
      visitDays: [6], // Saturday
      visitSlot: "8am - 12pm",
    });
    expect(weekly).toEqual([
      { date: "2026-11-07", slot: "8am - 12pm" },
      { date: "2026-11-14", slot: "8am - 12pm" },
      { date: "2026-11-21", slot: "8am - 12pm" },
      { date: "2026-11-28", slot: "8am - 12pm" },
    ]);

    // Sunday single-day booking auto-maps to the Sunday 1pm - 5pm window.
    const sundayOneOff = generateScheduledVisits({
      billing: "oneoff",
      svc: "Deep Cleaning",
      startDate: "2026-11-15", // Sunday
      endDate: "2026-11-15",
      visitSlot: "8am - 12pm",
    });
    expect(sundayOneOff).toEqual([{ date: "2026-11-15", slot: "1pm - 5pm" }]);
  });

  it("supports biweekly parity and mixed weekday/Sunday monthly schedules", () => {
    const biweekly = generateScheduledVisits({
      billing: "monthly",
      svc: "Residential Home Cleaning",
      freq: "Every two weeks",
      sessions: 2,
      startDate: "2026-11-07",
      endDate: "2026-12-07",
      visitDays: [6],
      visitSlot: "1pm - 5pm",
    });
    expect(biweekly).toEqual([
      { date: "2026-11-07", slot: "1pm - 5pm" },
      { date: "2026-11-21", slot: "1pm - 5pm" },
    ]);

    const mixed = generateScheduledVisits({
      billing: "monthly",
      svc: "Residential Home Cleaning",
      freq: "Twice weekly",
      sessions: 4,
      startDate: "2026-11-14", // Sat
      endDate: "2026-11-30",
      visitDays: [1, 0], // Mon + Sun
      visitSlot: "8am - 12pm",
    });
    expect(mixed).toEqual([
      { date: "2026-11-15", slot: "1pm - 5pm" },
      { date: "2026-11-16", slot: "8am - 12pm" },
      { date: "2026-11-22", slot: "1pm - 5pm" },
      { date: "2026-11-23", slot: "8am - 12pm" },
    ]);
  });

  it("respects reserveCalendar opt-out and deduplicates explicit visits", () => {
    expect(
      expandInvoiceVisits({
        reserveCalendar: false,
        visitSlot: "8am - 12pm",
        scheduledVisits: [{ date: "2026-11-14", slot: "8am - 12pm" }],
      })
    ).toEqual([]);

    const expanded = expandInvoiceVisits({
      reserveCalendar: true,
      visitSlot: "8am - 12pm",
      scheduledVisits: [
        { date: "2026-11-21", slot: "1pm - 5pm" },
        { date: "2026-11-14", slot: "8am - 12pm" },
        { date: "2026-11-14", slot: "8am - 12pm" }, // duplicate
        { date: "invalid-date", slot: "8am - 12pm" },
      ],
    });
    expect(expanded).toEqual([
      { date: "2026-11-14", slot: "8am - 12pm" },
      { date: "2026-11-21", slot: "1pm - 5pm" },
    ]);

    // Unslotted one-off invoice does not block public calendar slots, but DOES
    // generate an operational job visit when includeUnreserved is true.
    const unslottedOneOff = {
      reserveCalendar: false,
      billing: "oneoff",
      svc: "Deep Cleaning",
      startDate: "2026-11-12",
      endDate: "2026-12-12",
      visitSlot: "",
      scheduledVisits: [],
    };
    expect(expandInvoiceVisits(unslottedOneOff)).toEqual([]);
    expect(expandInvoiceVisits(unslottedOneOff, { includeUnreserved: true })).toEqual([
      { date: "2026-11-12", slot: "8am - 12pm" },
    ]);
  });

  it("maps UTC timestamps accurately into Africa/Lagos calendar dates and slots", () => {
    expect(toLagosDateAndSlot("2026-11-14T07:00:00Z")).toEqual({
      date: "2026-11-14",
      slot: "8am - 12pm",
    });
    expect(toLagosDateAndSlot("2026-11-14T10:00:00Z")).toEqual({
      date: "2026-11-14",
      slot: "8am - 12pm",
    });
    expect(toLagosDateAndSlot("2026-11-14T12:00:00Z")).toEqual({
      date: "2026-11-14",
      slot: "1pm - 5pm",
    });
    // 23:30 UTC is 00:30 the following day in Africa/Lagos (+01:00)
    expect(toLagosDateAndSlot("2026-11-14T23:30:00Z")).toEqual({
      date: "2026-11-15",
      slot: "8am - 12pm",
    });
  });

  it("summarises schedule labels and validates invoice save payload", () => {
    const summary = summariseInvoiceSchedule({
      reserveCalendar: true,
      billing: "monthly",
      visitDays: [1, 4],
      visitSlot: "1pm - 5pm",
      scheduledVisits: [
        { date: "2026-11-16", slot: "1pm - 5pm" },
        { date: "2026-11-19", slot: "1pm - 5pm" },
      ],
    });
    expect(summary.reservedOnCalendar).toBe(true);
    expect(summary.visitCount).toBe(2);
    expect(summary.daysLabel).toBe("Mondays, Thursdays");
    expect(summary.slotLabel).toBe("1pm - 5pm");

    const parsed = invoiceSaveSchema.parse({
      data: {
        client: "Ade",
        addr: "Bodija",
        items: [{ d: "Cleaning", a: 45000 }],
        reserveCalendar: true,
        visitSlot: "8am - 12pm",
        visitDays: [6],
        scheduledVisits: [{ date: "2026-11-14", slot: "8am - 12pm" }],
      },
    });
    expect(parsed.data.reserveCalendar).toBe(true);
    expect(parsed.data.scheduledVisits).toHaveLength(1);
  });

  it("assigns sequential CLN-XXX numbers without gaps", () => {
    expect(parseInvoiceNumber("CLN-009")).toBe(9);
    expect(parseInvoiceNumber("CLN-260916-A82K")).toBeNull();
    expect(formatInvoiceNumber(7)).toBe("CLN-007");
    expect(formatInvoiceNumber(1000)).toBe("CLN-1000");

    expect(nextSequentialInvoiceNumber([])).toBe("CLN-002");
    expect(nextSequentialInvoiceNumber(["CLN-003", "CLN-004", "CLN-005", "CLN-006"])).toBe("CLN-007");
    expect(nextSequentialInvoiceNumber(["CLN-003", "CLN-009", "CLN-1000"])).toBe("CLN-1001");
  });
});

