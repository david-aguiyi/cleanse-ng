import type { CommissionUnlockMode } from "@/config";

export type LeadBookingStatus = "lead" | "booked" | "completed" | "cancelled";
export type LeadPaymentStatus = "unpaid" | "partial_paid" | "fully_paid" | "refunded";
export type CommissionPayoutStatus = "locked" | "eligible" | "paid" | "voided";

export interface CommissionCalculationInput {
  contractValue: number;
  amountPaid: number;
  commissionRate: number;
  paymentStatus: LeadPaymentStatus;
  bookingStatus: LeadBookingStatus;
  unlockMode?: CommissionUnlockMode;
  existingPayoutStatus?: CommissionPayoutStatus | null;
}

export interface CommissionCalculationResult {
  commissionProjected: number;
  commissionEarned: number;
  commissionLocked: number;
  netRevenueAfterCommission: number;
  nextPayoutStatus: CommissionPayoutStatus;
  clawbackRequired: boolean;
}

function roundMoney(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function computeLeadCommission(
  input: CommissionCalculationInput
): CommissionCalculationResult {
  const contractValue = Math.max(0, roundMoney(input.contractValue));
  const amountPaid = Math.max(0, roundMoney(input.amountPaid));
  const rate = Math.max(0, Math.min(1, Number(input.commissionRate ?? 0.2)));
  const unlockMode: CommissionUnlockMode = input.unlockMode ?? "cash_collected";
  const alreadyPaid = input.existingPayoutStatus === "paid";

  const commissionProjected = roundMoney(contractValue * rate);

  // Refunds or cancelled bookings void any unpaid commission; already-paid payouts stay flagged for clawback.
  if (input.paymentStatus === "refunded" || input.bookingStatus === "cancelled") {
    return {
      commissionProjected,
      commissionEarned: alreadyPaid ? roundMoney(amountPaid * rate) : 0,
      commissionLocked: 0,
      netRevenueAfterCommission: roundMoney(amountPaid - (alreadyPaid ? roundMoney(amountPaid * rate) : 0)),
      nextPayoutStatus: alreadyPaid ? "paid" : "voided",
      clawbackRequired: alreadyPaid,
    };
  }

  let commissionEarned = 0;
  if (input.paymentStatus === "unpaid" || amountPaid <= 0) {
    commissionEarned = 0;
  } else if (unlockMode === "full_payment_only") {
    commissionEarned =
      input.paymentStatus === "fully_paid" ? roundMoney(contractValue * rate) : 0;
  } else {
    // cash_collected: proportional unlock on cash received (e.g. 50% downpayment -> 50% of commission)
    commissionEarned = roundMoney(amountPaid * rate);
  }

  const commissionLocked = Math.max(0, roundMoney(commissionProjected - commissionEarned));
  const netRevenueAfterCommission = roundMoney(amountPaid - commissionEarned);

  let nextPayoutStatus: CommissionPayoutStatus;
  if (alreadyPaid) {
    nextPayoutStatus = "paid";
  } else if (commissionEarned > 0) {
    nextPayoutStatus = "eligible";
  } else {
    nextPayoutStatus = "locked";
  }

  return {
    commissionProjected,
    commissionEarned,
    commissionLocked,
    netRevenueAfterCommission,
    nextPayoutStatus,
    clawbackRequired: false,
  };
}

/**
 * Masks client full name to first name + last initial ("Ada Okafor" -> "Ada O.")
 * so marketers never see full customer names or contact details.
 */
export function maskClientName(fullName: string | null | undefined): string {
  const parts = String(fullName ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "Client";
  if (parts.length === 1) return parts[0]!;
  const first = parts[0]!;
  const lastInitial = parts[parts.length - 1]!.charAt(0).toUpperCase();
  return `${first} ${lastInitial}.`;
}
