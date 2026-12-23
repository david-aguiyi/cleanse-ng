/**
 * MarketerService — self-signup with custom username-as-referral-code,
 * click tracking, offline lead claims, masked marketer dashboard, and admin
 * lead/commission/payout management.
 */
import "server-only";
import { serviceClient } from "@/db/service-client";
import { AppError } from "@/http/errors";
import { marketerConfig } from "@/config";
import type { AdminContext } from "@/auth/admin";
import type { MarketerContext, MarketerStatus } from "@/auth/marketer";
import { parseNigerianPhone } from "@/domain/settings/phone-format";
import { validateUsername } from "./username";
import {
  computeLeadCommission,
  maskClientName,
  type CommissionPayoutStatus,
  type LeadBookingStatus,
  type LeadPaymentStatus,
} from "./commission";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizeLeadPhone(raw: string): string {
  const parsed = parseNigerianPhone(raw);
  if (parsed) return parsed.international; // +234...
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length >= 7 && digits.length <= 15) return `+${digits}`;
  throw new AppError(
    "VALIDATION_ERROR",
    "Enter a valid phone number (e.g. 0803 123 4567 or +234 803 123 4567).",
    400
  );
}

export function isMissingMarketerSchemaError(
  err: { code?: string; message?: string } | null | undefined
): boolean {
  if (!err) return false;
  return (
    err.code === "42P01" ||
    err.code === "PGRST205" ||
    /marketers|referral_clicks|attributed_leads|commission_payouts|does not exist/i.test(
      err.message ?? ""
    )
  );
}

export async function checkUsernameAvailability(rawUsername: string): Promise<{
  available: boolean;
  normalized: string;
  reason?: string;
}> {
  const check = validateUsername(rawUsername);
  if (!check.valid) {
    return { available: false, normalized: check.normalized, reason: check.reason };
  }

  const { data, error } = await serviceClient()
    .from("marketers")
    .select("id")
    .eq("username", check.normalized)
    .maybeSingle();

  if (error) {
    if (isMissingMarketerSchemaError(error)) {
      return { available: true, normalized: check.normalized };
    }
    throw new AppError("INTERNAL_ERROR", "Could not verify username availability.");
  }

  if (data) {
    return {
      available: false,
      normalized: check.normalized,
      reason: "This username is already taken. Try another one.",
    };
  }

  return { available: true, normalized: check.normalized };
}

export async function registerMarketer(input: {
  full_name: string;
  username: string;
  phone: string;
  email: string;
  password: string;
  bank_name?: string;
  bank_account_number?: string;
  bank_account_name?: string;
}) {
  const check = validateUsername(input.username);
  if (!check.valid) {
    throw new AppError("VALIDATION_ERROR", check.reason || "Invalid username.", 400);
  }

  const normalizedPhone = normalizeLeadPhone(input.phone);
  const email = input.email.trim().toLowerCase();
  const fullName = input.full_name.trim();
  const db = serviceClient();

  // Fast pre-check for username & email before creating Auth user
  const [existingUsername, existingEmail] = await Promise.all([
    db.from("marketers").select("id").eq("username", check.normalized).maybeSingle(),
    db.from("marketers").select("id").eq("email", email).maybeSingle(),
  ]);

  if (existingUsername.error && isMissingMarketerSchemaError(existingUsername.error)) {
    throw new AppError("INTERNAL_ERROR", "Run migration 0023_marketers_affiliate_system.sql first.");
  }
  if (existingUsername.data) {
    throw new AppError("VALIDATION_ERROR", "This username is already taken. Try another one.", 409);
  }
  if (existingEmail.data) {
    throw new AppError("VALIDATION_ERROR", "An account with this email already exists.", 409);
  }

  const { data: authData, error: authErr } = await db.auth.admin.createUser({
    email,
    password: input.password,
    email_confirm: true,
    user_metadata: {
      full_name: fullName,
      role: "marketer",
      username: check.normalized,
    },
  });

  if (authErr || !authData.user) {
    const msg = authErr?.message || "Could not create marketer login.";
    if (/already|registered|exists/i.test(msg)) {
      throw new AppError("VALIDATION_ERROR", "An account with this email already exists.", 409);
    }
    throw new AppError("VALIDATION_ERROR", msg, 400);
  }

  const authUserId = authData.user.id;
  const bankName = input.bank_name?.trim() || null;
  const bankAccNum = input.bank_account_number?.trim() || null;
  const bankAccName = input.bank_account_name?.trim() || null;

  const { data: inserted, error: insErr } = await db
    .from("marketers")
    .insert({
      auth_user_id: authUserId,
      full_name: fullName,
      username: check.normalized,
      phone: normalizedPhone,
      email,
      bank_name: bankName,
      bank_account_number: bankAccNum,
      bank_account_name: bankAccName,
      status: "active",
    })
    .select("id, username, full_name, email, status")
    .single();

  if (insErr || !inserted) {
    // Roll back orphan auth user on unique violation or insert error
    await db.auth.admin.deleteUser(authUserId).catch(() => undefined);
    if (insErr?.code === "23505") {
      throw new AppError("VALIDATION_ERROR", "This username is already taken. Try another one.", 409);
    }
    throw new AppError("INTERNAL_ERROR", "Could not complete marketer registration.");
  }

  return {
    id: inserted.id as string,
    username: inserted.username as string,
    full_name: inserted.full_name as string,
    email: inserted.email as string,
    status: inserted.status as MarketerStatus,
  };
}

export async function recordReferralClick(rawUsername: string, landingPath?: string): Promise<{ recorded: boolean }> {
  const check = validateUsername(rawUsername);
  if (!check.valid) return { recorded: false };

  const db = serviceClient();
  const { data: marketer } = await db
    .from("marketers")
    .select("id, status")
    .eq("username", check.normalized)
    .maybeSingle();

  if (!marketer || marketer.status !== "active") {
    return { recorded: false };
  }

  await db.from("referral_clicks").insert({
    marketer_id: marketer.id,
    landing_path: landingPath ? String(landingPath).slice(0, 200) : "/",
  });
  return { recorded: true };
}

export async function submitMarketerManualLead(
  marketer: MarketerContext,
  input: { client_name: string; client_phone: string; plan_name?: string }
) {
  const normalizedPhone = normalizeLeadPhone(input.client_phone);
  const marketerPhone = (() => {
    try {
      return normalizeLeadPhone(marketer.phone);
    } catch {
      return marketer.phone;
    }
  })();

  if (normalizedPhone === marketerPhone) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Self-referral is not allowed: client phone cannot match your own phone number.",
      400
    );
  }

  const db = serviceClient();
  const nowIso = new Date().toISOString();

  // Check if an unexpired manual_lead or any paying/booked client already exists for this phone.
  const { data: existing } = await db
    .from("attributed_leads")
    .select("id, marketer_id, payment_status, booking_status, claim_expires_at")
    .eq("client_phone", normalizedPhone);

  for (const row of (existing ?? []) as Array<Record<string, any>>) {
    if (row.booking_status === "cancelled" || row.payment_status === "refunded") continue;
    if (row.payment_status === "partial_paid" || row.payment_status === "fully_paid") {
      throw new AppError(
        "VALIDATION_ERROR",
        "This client phone is already an active/paying Cleanse.ng customer.",
        409
      );
    }
    if (!row.claim_expires_at || String(row.claim_expires_at) > nowIso) {
      throw new AppError(
        "VALIDATION_ERROR",
        "An active referral claim already exists for this client phone number.",
        409
      );
    }
  }

  const expiresAt = new Date(
    Date.now() + marketerConfig.refTtlDays * 24 * 60 * 60 * 1000
  ).toISOString();

  const { data: lead, error: leadErr } = await db
    .from("attributed_leads")
    .insert({
      marketer_id: marketer.marketerId,
      client_name: input.client_name.trim(),
      client_phone: normalizedPhone,
      plan_name: input.plan_name?.trim() || null,
      attribution_source: "manual_lead",
      booking_status: "lead",
      payment_status: "unpaid",
      contract_value: 0,
      amount_paid: 0,
      commission_rate: marketerConfig.commissionRate,
      claim_expires_at: expiresAt,
    })
    .select("id, client_name, plan_name, created_at, claim_expires_at")
    .single();

  if (leadErr || !lead) {
    throw new AppError("INTERNAL_ERROR", "Could not register offline lead.");
  }

  await db.from("commission_payouts").insert({
    marketer_id: marketer.marketerId,
    lead_id: lead.id,
    amount_earned: 0,
    payout_status: "locked",
  });

  return {
    id: lead.id as string,
    client_masked: maskClientName(lead.client_name as string),
    plan_name: (lead.plan_name as string | null) ?? null,
    claim_expires_at: lead.claim_expires_at as string,
  };
}

export async function updateMarketerProfile(
  marketer: MarketerContext,
  input: {
    phone?: string;
    bank_name?: string;
    bank_account_number?: string;
    bank_account_name?: string;
  }
) {
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (input.phone !== undefined) patch.phone = normalizeLeadPhone(input.phone);
  if (input.bank_name !== undefined) patch.bank_name = input.bank_name.trim() || null;
  if (input.bank_account_number !== undefined)
    patch.bank_account_number = input.bank_account_number.trim() || null;
  if (input.bank_account_name !== undefined)
    patch.bank_account_name = input.bank_account_name.trim() || null;

  const { data, error } = await serviceClient()
    .from("marketers")
    .update(patch)
    .eq("id", marketer.marketerId)
    .select("id, full_name, username, phone, email, bank_name, bank_account_number, bank_account_name, status")
    .single();

  if (error || !data) throw new AppError("INTERNAL_ERROR", "Could not update profile.");
  return data;
}

export async function getMarketerDashboard(marketer: MarketerContext) {
  const db = serviceClient();

  const [clicksRes, leadsRes, payoutsRes] = await Promise.all([
    db
      .from("referral_clicks")
      .select("id", { count: "exact", head: true })
      .eq("marketer_id", marketer.marketerId),
    db
      .from("attributed_leads")
      .select(
        "id, client_name, plan_name, attribution_source, booking_status, payment_status, contract_value, amount_paid, commission_rate, claim_expires_at, created_at"
      )
      .eq("marketer_id", marketer.marketerId)
      .order("created_at", { ascending: false }),
    db
      .from("commission_payouts")
      .select("id, lead_id, amount_earned, payout_status, paid_at, payout_reference")
      .eq("marketer_id", marketer.marketerId),
  ]);

  const leads = (leadsRes.data ?? []) as Array<Record<string, any>>;
  const payouts = (payoutsRes.data ?? []) as Array<Record<string, any>>;
  const payoutByLead = new Map(payouts.map((p) => [p.lead_id as string, p]));

  let paidClientsCount = 0;
  let eligibleCommission = 0;
  let lockedCommission = 0;
  let totalPaidOut = 0;

  const maskedClients = leads.map((l) => {
    const p = payoutByLead.get(l.id as string);
    const calc = computeLeadCommission({
      contractValue: Number(l.contract_value || 0),
      amountPaid: Number(l.amount_paid || 0),
      commissionRate: Number(l.commission_rate ?? marketerConfig.commissionRate),
      paymentStatus: l.payment_status as LeadPaymentStatus,
      bookingStatus: l.booking_status as LeadBookingStatus,
      unlockMode: marketerConfig.commissionUnlockMode,
      existingPayoutStatus: (p?.payout_status as CommissionPayoutStatus | undefined) ?? null,
    });

    if (l.payment_status === "partial_paid" || l.payment_status === "fully_paid") {
      paidClientsCount += 1;
    }

    const payoutStatus = (p?.payout_status as CommissionPayoutStatus | undefined) ?? calc.nextPayoutStatus;
    const earned = p ? Number(p.amount_earned || 0) : calc.commissionEarned;

    if (payoutStatus === "paid") totalPaidOut += earned;
    else if (payoutStatus === "eligible") eligibleCommission += earned;

    if (payoutStatus !== "voided") {
      lockedCommission += calc.commissionLocked;
    }

    return {
      id: l.id as string,
      client_masked: maskClientName(l.client_name as string),
      plan_name: (l.plan_name as string | null) ?? null,
      attribution_source: l.attribution_source as string,
      booking_status: l.booking_status as LeadBookingStatus,
      payment_status: l.payment_status as LeadPaymentStatus,
      contract_value: Number(l.contract_value || 0),
      amount_paid: Number(l.amount_paid || 0),
      commission_projected: calc.commissionProjected,
      commission_earned: earned,
      commission_locked: calc.commissionLocked,
      payout_status: payoutStatus,
      paid_at: (p?.paid_at as string | null) ?? null,
      created_at: l.created_at as string,
    };
  });

  const baseSite = marketerConfig.siteUrl.replace(/\/+$/, "");

  return {
    siteUrl: baseSite,
    referralLink: `${baseSite}/?ref=${marketer.username}`,
    referralCode: marketer.username,
    unlockMode: marketerConfig.commissionUnlockMode,
    kpis: {
      totalClicks: clicksRes.count ?? 0,
      totalLeads: leads.length,
      paidClients: paidClientsCount,
      eligibleCommission,
      lockedCommission,
      totalPaidOut,
    },
    clients: maskedClients,
  };
}

// ---------------------------------------------------------------------------
// Admin Marketer & Lead Management
// ---------------------------------------------------------------------------

export async function getAdminMarketersOverview() {
  const db = serviceClient();

  const [marketersRes, leadsRes, payoutsRes, clicksRes] = await Promise.all([
    db.from("marketers").select("*").order("created_at", { ascending: false }),
    db.from("attributed_leads").select("*").order("created_at", { ascending: false }),
    db.from("commission_payouts").select("*").order("created_at", { ascending: false }),
    db.from("referral_clicks").select("marketer_id"),
  ]);

  if (marketersRes.error && isMissingMarketerSchemaError(marketersRes.error)) {
    return {
      schemaReady: false,
      unlockMode: marketerConfig.commissionUnlockMode,
      summary: {
        activeMarketers: 0,
        grossRevenueCollected: 0,
        commissionOwed: 0,
        commissionLocked: 0,
        commissionPaidOut: 0,
        netProfitAfterCommission: 0,
      },
      marketers: [],
      leads: [],
      payouts: [],
    };
  }

  const marketers = (marketersRes.data ?? []) as Array<Record<string, any>>;
  const leads = (leadsRes.data ?? []) as Array<Record<string, any>>;
  const payouts = (payoutsRes.data ?? []) as Array<Record<string, any>>;
  const clicks = (clicksRes.data ?? []) as Array<{ marketer_id: string }>;

  const clickCountByMarketer = new Map<string, number>();
  for (const c of clicks) {
    clickCountByMarketer.set(c.marketer_id, (clickCountByMarketer.get(c.marketer_id) ?? 0) + 1);
  }

  const marketerById = new Map(marketers.map((m) => [m.id as string, m]));
  const payoutByLead = new Map(payouts.map((p) => [p.lead_id as string, p]));

  let grossRevenueCollected = 0;
  let commissionOwed = 0;
  let commissionLocked = 0;
  let commissionPaidOut = 0;

  const marketerRollups = new Map<
    string,
    { leads: number; paidClients: number; earned: number; paid: number }
  >();

  const enrichedLeads = leads.map((l) => {
    const m = l.marketer_id ? marketerById.get(l.marketer_id as string) : null;
    const p = payoutByLead.get(l.id as string);
    const calc = computeLeadCommission({
      contractValue: Number(l.contract_value || 0),
      amountPaid: Number(l.amount_paid || 0),
      commissionRate: Number(l.commission_rate ?? marketerConfig.commissionRate),
      paymentStatus: l.payment_status as LeadPaymentStatus,
      bookingStatus: l.booking_status as LeadBookingStatus,
      unlockMode: marketerConfig.commissionUnlockMode,
      existingPayoutStatus: (p?.payout_status as CommissionPayoutStatus | undefined) ?? null,
    });

    const payoutStatus = (p?.payout_status as CommissionPayoutStatus | undefined) ?? calc.nextPayoutStatus;
    const earned = p ? Number(p.amount_earned || 0) : calc.commissionEarned;
    const paidAmount = Number(l.amount_paid || 0);

    if (l.payment_status !== "refunded" && l.booking_status !== "cancelled") {
      grossRevenueCollected += paidAmount;
      commissionLocked += calc.commissionLocked;
    }
    if (payoutStatus === "eligible") commissionOwed += earned;
    else if (payoutStatus === "paid") commissionPaidOut += earned;

    if (l.marketer_id) {
      const r = marketerRollups.get(l.marketer_id as string) ?? {
        leads: 0,
        paidClients: 0,
        earned: 0,
        paid: 0,
      };
      r.leads += 1;
      if (l.payment_status === "partial_paid" || l.payment_status === "fully_paid") {
        r.paidClients += 1;
      }
      if (payoutStatus !== "voided") r.earned += earned;
      if (payoutStatus === "paid") r.paid += earned;
      marketerRollups.set(l.marketer_id as string, r);
    }

    return {
      ...l,
      contract_value: Number(l.contract_value || 0),
      amount_paid: paidAmount,
      commission_rate: Number(l.commission_rate ?? marketerConfig.commissionRate),
      marketer_name: m?.full_name ?? null,
      marketer_username: m?.username ?? null,
      commission_projected: calc.commissionProjected,
      commission_earned: earned,
      commission_locked: calc.commissionLocked,
      net_revenue_after_commission: paidAmount - (payoutStatus === "voided" ? 0 : earned),
      payout_id: (p?.id as string | null) ?? null,
      payout_status: payoutStatus,
      payout_reference: (p?.payout_reference as string | null) ?? null,
      paid_at: (p?.paid_at as string | null) ?? null,
      clawback_required: calc.clawbackRequired,
    };
  });

  const enrichedMarketers = marketers.map((m) => {
    const r = marketerRollups.get(m.id as string) ?? {
      leads: 0,
      paidClients: 0,
      earned: 0,
      paid: 0,
    };
    return {
      ...m,
      clicks_count: clickCountByMarketer.get(m.id as string) ?? 0,
      leads_count: r.leads,
      paid_clients_count: r.paidClients,
      total_earned: r.earned,
      total_paid: r.paid,
    };
  });

  const enrichedPayouts = payouts.map((p) => {
    const m = marketerById.get(p.marketer_id as string);
    const l = leads.find((x) => x.id === p.lead_id);
    return {
      ...p,
      amount_earned: Number(p.amount_earned || 0),
      marketer_name: m?.full_name ?? "Marketer",
      marketer_username: m?.username ?? "",
      bank_name: m?.bank_name ?? null,
      bank_account_number: m?.bank_account_number ?? null,
      bank_account_name: m?.bank_account_name ?? null,
      client_name: l?.client_name ?? "Client",
      plan_name: l?.plan_name ?? null,
    };
  });

  const netProfitAfterCommission =
    grossRevenueCollected - (commissionOwed + commissionPaidOut);

  return {
    schemaReady: true,
    unlockMode: marketerConfig.commissionUnlockMode,
    summary: {
      activeMarketers: marketers.filter((m) => m.status === "active").length,
      grossRevenueCollected,
      commissionOwed,
      commissionLocked,
      commissionPaidOut,
      netProfitAfterCommission,
    },
    marketers: enrichedMarketers,
    leads: enrichedLeads,
    payouts: enrichedPayouts,
  };
}

export async function updateMarketerStatusAdmin(
  marketerId: string,
  status: MarketerStatus,
  admin: AdminContext
) {
  if (!UUID_RE.test(marketerId)) throw new AppError("NOT_FOUND", "Marketer not found.");
  const db = serviceClient();
  const { data, error } = await db
    .from("marketers")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", marketerId)
    .select("id, status")
    .maybeSingle();
  if (error || !data) throw new AppError("NOT_FOUND", "Marketer not found.");

  await db.from("audit_logs").insert({
    actor_auth_user_id: admin.authUserId,
    action: "marketer.status_updated",
    entity_type: "marketer",
    entity_id: marketerId,
    after_data: { status },
  });

  return data;
}

export async function createOrSyncLeadAdmin(
  input: {
    marketer_username?: string | null;
    marketer_id?: string | null;
    client_name: string;
    client_phone: string;
    plan_name?: string | null;
    attribution_source?: "link" | "code" | "manual_lead" | "qr" | "admin_assigned";
    booking_status?: LeadBookingStatus;
    payment_status?: LeadPaymentStatus;
    contract_value?: number;
    amount_paid?: number;
    admin_notes?: string | null;
  },
  admin: AdminContext
) {
  const db = serviceClient();
  const normalizedPhone = normalizeLeadPhone(input.client_phone);

  let marketerId: string | null = input.marketer_id ?? null;
  let marketerPhone: string | null = null;
  if (!marketerId && input.marketer_username) {
    const check = validateUsername(input.marketer_username);
    if (!check.valid) {
      throw new AppError("VALIDATION_ERROR", check.reason || "Invalid marketer username.", 400);
    }
    const { data: m } = await db
      .from("marketers")
      .select("id, phone, status")
      .eq("username", check.normalized)
      .maybeSingle();
    if (!m) {
      throw new AppError("NOT_FOUND", `No marketer found with username "${check.normalized}".`, 404);
    }
    marketerId = m.id as string;
    marketerPhone = m.phone as string;
  } else if (marketerId) {
    const { data: m } = await db
      .from("marketers")
      .select("id, phone")
      .eq("id", marketerId)
      .maybeSingle();
    marketerPhone = (m?.phone as string | undefined) ?? null;
  }

  if (marketerPhone) {
    try {
      if (normalizeLeadPhone(marketerPhone) === normalizedPhone) {
        throw new AppError(
          "VALIDATION_ERROR",
          "Self-referral guard: client phone matches the marketer's own phone number.",
          400
        );
      }
    } catch (err) {
      if (err instanceof AppError) throw err;
    }
  }

  const contractValue = Math.max(0, Number(input.contract_value || 0));
  const amountPaid = Math.max(0, Number(input.amount_paid || 0));
  const bookingStatus: LeadBookingStatus = input.booking_status ?? "booked";
  const paymentStatus: LeadPaymentStatus =
    input.payment_status ??
    (amountPaid <= 0
      ? "unpaid"
      : contractValue > 0 && amountPaid >= contractValue
        ? "fully_paid"
        : "partial_paid");

  const { data: lead, error: leadErr } = await db
    .from("attributed_leads")
    .insert({
      marketer_id: marketerId,
      client_name: input.client_name.trim(),
      client_phone: normalizedPhone,
      plan_name: input.plan_name?.trim() || null,
      attribution_source: input.attribution_source ?? "admin_assigned",
      booking_status: bookingStatus,
      payment_status: paymentStatus,
      contract_value: contractValue,
      amount_paid: amountPaid,
      commission_rate: marketerConfig.commissionRate,
      admin_notes: input.admin_notes?.trim() || null,
    })
    .select("*")
    .single();

  if (leadErr || !lead) throw new AppError("INTERNAL_ERROR", "Could not create lead.");

  if (marketerId) {
    const calc = computeLeadCommission({
      contractValue,
      amountPaid,
      commissionRate: Number(lead.commission_rate ?? marketerConfig.commissionRate),
      paymentStatus,
      bookingStatus,
      unlockMode: marketerConfig.commissionUnlockMode,
    });
    await db.from("commission_payouts").insert({
      marketer_id: marketerId,
      lead_id: lead.id,
      amount_earned: calc.commissionEarned,
      payout_status: calc.nextPayoutStatus,
    });
  }

  await db.from("audit_logs").insert({
    actor_auth_user_id: admin.authUserId,
    action: "marketer_lead.created",
    entity_type: "attributed_lead",
    entity_id: lead.id,
    after_data: { marketer_id: marketerId, contract_value: contractValue, amount_paid: amountPaid },
  });

  return lead;
}

export async function updateLeadAndRecalculateAdmin(
  leadId: string,
  patch: {
    marketer_id?: string | null;
    plan_name?: string | null;
    booking_status?: LeadBookingStatus;
    payment_status?: LeadPaymentStatus;
    contract_value?: number;
    amount_paid?: number;
    admin_notes?: string | null;
  },
  admin: AdminContext
) {
  if (!UUID_RE.test(leadId)) throw new AppError("NOT_FOUND", "Lead not found.");
  const db = serviceClient();

  const [leadRes, payoutRes] = await Promise.all([
    db.from("attributed_leads").select("*").eq("id", leadId).maybeSingle(),
    db.from("commission_payouts").select("*").eq("lead_id", leadId).maybeSingle(),
  ]);

  const existing = leadRes.data;
  if (!existing) throw new AppError("NOT_FOUND", "Lead not found.");

  const nextMarketerId =
    patch.marketer_id !== undefined ? patch.marketer_id : (existing.marketer_id as string | null);
  const nextContract =
    patch.contract_value !== undefined
      ? Math.max(0, Number(patch.contract_value))
      : Number(existing.contract_value || 0);
  const nextPaid =
    patch.amount_paid !== undefined
      ? Math.max(0, Number(patch.amount_paid))
      : Number(existing.amount_paid || 0);
  const nextBooking =
    patch.booking_status ?? (existing.booking_status as LeadBookingStatus);
  const nextPayment =
    patch.payment_status ?? (existing.payment_status as LeadPaymentStatus);

  const nowIso = new Date().toISOString();
  const { data: updated, error: updErr } = await db
    .from("attributed_leads")
    .update({
      marketer_id: nextMarketerId,
      plan_name: patch.plan_name !== undefined ? patch.plan_name : existing.plan_name,
      booking_status: nextBooking,
      payment_status: nextPayment,
      contract_value: nextContract,
      amount_paid: nextPaid,
      admin_notes: patch.admin_notes !== undefined ? patch.admin_notes : existing.admin_notes,
      updated_at: nowIso,
    })
    .eq("id", leadId)
    .select("*")
    .single();

  if (updErr || !updated) throw new AppError("INTERNAL_ERROR", "Could not update lead.");

  const existingPayout = payoutRes.data;
  const calc = computeLeadCommission({
    contractValue: nextContract,
    amountPaid: nextPaid,
    commissionRate: Number(existing.commission_rate ?? marketerConfig.commissionRate),
    paymentStatus: nextPayment,
    bookingStatus: nextBooking,
    unlockMode: marketerConfig.commissionUnlockMode,
    existingPayoutStatus:
      (existingPayout?.payout_status as CommissionPayoutStatus | undefined) ?? null,
  });

  if (nextMarketerId) {
    if (existingPayout) {
      // Never overwrite an already-paid amount_earned unless not paid
      const payoutPatch: Record<string, unknown> = {
        marketer_id: nextMarketerId,
        payout_status: calc.nextPayoutStatus,
        updated_at: nowIso,
      };
      if (existingPayout.payout_status !== "paid") {
        payoutPatch.amount_earned = calc.commissionEarned;
      }
      await db.from("commission_payouts").update(payoutPatch).eq("id", existingPayout.id);
    } else {
      await db.from("commission_payouts").insert({
        marketer_id: nextMarketerId,
        lead_id: leadId,
        amount_earned: calc.commissionEarned,
        payout_status: calc.nextPayoutStatus,
      });
    }
  }

  await db.from("audit_logs").insert({
    actor_auth_user_id: admin.authUserId,
    action: "marketer_lead.updated",
    entity_type: "attributed_lead",
    entity_id: leadId,
    after_data: {
      booking_status: nextBooking,
      payment_status: nextPayment,
      contract_value: nextContract,
      amount_paid: nextPaid,
      commission_earned: calc.commissionEarned,
      payout_status: calc.nextPayoutStatus,
    },
  });

  return { lead: updated, commission: calc };
}

export async function markCommissionPaidOutAdmin(
  payoutId: string,
  payoutReference: string,
  admin: AdminContext
) {
  if (!UUID_RE.test(payoutId)) throw new AppError("NOT_FOUND", "Commission payout not found.");
  const db = serviceClient();

  const { data: payout } = await db
    .from("commission_payouts")
    .select("*")
    .eq("id", payoutId)
    .maybeSingle();

  if (!payout) throw new AppError("NOT_FOUND", "Commission payout not found.");
  if (payout.payout_status === "paid") return payout;
  if (payout.payout_status !== "eligible" || Number(payout.amount_earned || 0) <= 0) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Only eligible commissions with an earned balance can be marked paid out.",
      400
    );
  }

  const { data: marketer } = await db
    .from("marketers")
    .select("bank_name, bank_account_number, bank_account_name")
    .eq("id", payout.marketer_id)
    .maybeSingle();

  if (!marketer?.bank_name || !marketer?.bank_account_number || !marketer?.bank_account_name) {
    throw new AppError(
      "VALIDATION_ERROR",
      "Marketer has not added their bank account details yet.",
      400
    );
  }

  const nowIso = new Date().toISOString();
  const { data: updated, error } = await db
    .from("commission_payouts")
    .update({
      payout_status: "paid",
      paid_at: nowIso,
      payout_reference: payoutReference.trim() || null,
      updated_at: nowIso,
    })
    .eq("id", payoutId)
    .select("*")
    .single();

  if (error || !updated) throw new AppError("INTERNAL_ERROR", "Could not mark payout as paid.");

  await db.from("audit_logs").insert({
    actor_auth_user_id: admin.authUserId,
    action: "marketer_payout.paid",
    entity_type: "commission_payout",
    entity_id: payoutId,
    after_data: {
      marketer_id: payout.marketer_id,
      amount_earned: Number(payout.amount_earned),
      payout_reference: payoutReference.trim() || null,
    },
  });

  return updated;
}
