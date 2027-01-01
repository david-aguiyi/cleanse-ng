export interface MonthlyAnalyticsPoint {
  monthKey: string;
  label: string;
  shortLabel: string;
  ordersCount: number;
  revenueNaira: number;
  toBeBalancedNaira: number;
  netProfitNaira: number;
  routineRevenueNaira: number;
  routineProfitNaira: number;
  routineOrdersCount: number;
  deepRevenueNaira: number;
  deepProfitNaira: number;
  deepOrdersCount: number;
  suppliesNaira: number;
  cleanerPaidNaira: number;
  cleanerOwedNaira: number;
  onboardingsCount: number;
  newProsCount: number;
}

const MONTH_KEY_RE = /^(\d{4})-(\d{2})$/;
const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

function toMonthKey(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const s = String(raw).trim();
  const key = s.slice(0, 7);
  return MONTH_KEY_RE.test(key) ? key : null;
}

function formatMonthLabels(monthKey: string): { label: string; shortLabel: string } {
  const m = MONTH_KEY_RE.exec(monthKey);
  if (!m) return { label: monthKey, shortLabel: monthKey };
  const year = Number(m[1]);
  const monthIdx = Number(m[2]) - 1;
  const short = SHORT_MONTHS[monthIdx] ?? m[2] ?? monthKey;
  return { label: `${short} ${year}`, shortLabel: short };
}

function addMonths(monthKey: string, delta: number): string {
  const m = MONTH_KEY_RE.exec(monthKey);
  if (!m) return monthKey;
  const total = Number(m[1]) * 12 + (Number(m[2]) - 1) + delta;
  const y = Math.floor(total / 12);
  const mo = (total % 12) + 1;
  return `${y}-${String(mo).padStart(2, "0")}`;
}

export function buildMonthlyAnalytics(input: {
  currentMonthKey: string;
  orders: Array<{
    monthKey: string;
    revenueNaira: number;
    balanceDueNaira?: number;
    netProfitNaira: number;
    suppliesTotalNaira?: number;
    serviceCategory?: "ROUTINE" | "DEEP_POST_CONSTRUCTION";
    suppliesIsFixed?: boolean;
  }>;
  suppliesExpenses?: Array<{
    month_key?: string | null;
    spent_on?: string | null;
    amount_naira?: number | string | null;
  }>;
  payouts: Array<{
    settled_at?: string | null;
    total_amount_naira?: number | string | null;
  }>;
  unpaidEarnings: Array<{
    earned_on?: string | null;
    amount_naira?: number | string | null;
  }>;
  onboardings: Array<{ created_at?: string | null }>;
  cleaners: Array<{ created_at?: string | null }>;
  maxMonths?: number;
}): MonthlyAnalyticsPoint[] {
  const maxMonths = Math.max(1, Math.min(24, input.maxMonths ?? 12));
  const endMonth = MONTH_KEY_RE.test(input.currentMonthKey)
    ? input.currentMonthKey
    : new Date().toISOString().slice(0, 7);

  const buckets = new Map<string, MonthlyAnalyticsPoint>();
  const ensure = (monthKey: string): MonthlyAnalyticsPoint => {
    let row = buckets.get(monthKey);
    if (!row) {
      const { label, shortLabel } = formatMonthLabels(monthKey);
      row = {
        monthKey,
        label,
        shortLabel,
        ordersCount: 0,
        revenueNaira: 0,
        toBeBalancedNaira: 0,
        netProfitNaira: 0,
        routineRevenueNaira: 0,
        routineProfitNaira: 0,
        routineOrdersCount: 0,
        deepRevenueNaira: 0,
        deepProfitNaira: 0,
        deepOrdersCount: 0,
        suppliesNaira: 0,
        cleanerPaidNaira: 0,
        cleanerOwedNaira: 0,
        onboardingsCount: 0,
        newProsCount: 0,
      };
      buckets.set(monthKey, row);
    }
    return row;
  };

  for (const o of input.orders) {
    const key = toMonthKey(o.monthKey);
    if (!key) continue;
    const b = ensure(key);
    const rev = Math.round(o.revenueNaira || 0);
    const net = Math.round(o.netProfitNaira || 0);
    const isRoutine =
      o.serviceCategory != null
        ? o.serviceCategory === "ROUTINE"
        : o.suppliesIsFixed !== false;
    b.ordersCount += 1;
    b.revenueNaira += rev;
    b.toBeBalancedNaira += Math.max(0, Math.round(o.balanceDueNaira || 0));
    b.netProfitNaira += net;
    if (isRoutine) {
      b.routineOrdersCount += 1;
      b.routineRevenueNaira += rev;
      b.routineProfitNaira += net;
    } else {
      b.deepOrdersCount += 1;
      b.deepRevenueNaira += rev;
      b.deepProfitNaira += net;
    }
    // If pooled suppliesExpenses is not provided, fall back to per-order supplies.
    if (!input.suppliesExpenses) {
      b.suppliesNaira += Math.round(o.suppliesTotalNaira || 0);
    }
  }

  if (input.suppliesExpenses) {
    for (const s of input.suppliesExpenses) {
      const key = toMonthKey(s.month_key || s.spent_on);
      if (!key) continue;
      const amt = Math.max(0, Math.round(Number(s.amount_naira || 0)));
      const b = ensure(key);
      b.suppliesNaira += amt;
      b.netProfitNaira -= amt;
    }
  }

  for (const p of input.payouts) {
    const key = toMonthKey(p.settled_at);
    if (!key) continue;
    const b = ensure(key);
    b.cleanerPaidNaira += Math.max(0, Math.round(Number(p.total_amount_naira || 0)));
  }

  for (const e of input.unpaidEarnings) {
    const key = toMonthKey(e.earned_on);
    if (!key) continue;
    const b = ensure(key);
    b.cleanerOwedNaira += Math.max(0, Math.round(Number(e.amount_naira || 0)));
  }

  for (const ob of input.onboardings) {
    const key = toMonthKey(ob.created_at);
    if (!key) continue;
    ensure(key).onboardingsCount += 1;
  }

  for (const c of input.cleaners) {
    const key = toMonthKey(c.created_at);
    if (!key) continue;
    ensure(key).newProsCount += 1;
  }

  // Always span the full requested window (e.g. 12 months) ending at currentMonthKey
  // so 6M and 12M toggles always display 6 and 12 months respectively.
  const startMonth = addMonths(endMonth, -(maxMonths - 1));

  const series: MonthlyAnalyticsPoint[] = [];
  let cursor = startMonth;
  for (let i = 0; i < maxMonths; i++) {
    series.push(ensure(cursor));
    if (cursor >= endMonth) break;
    cursor = addMonths(cursor, 1);
  }
  return series;
}
