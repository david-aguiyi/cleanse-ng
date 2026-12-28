/**
 * Zod schemas for public trust-boundary input (Blueprint §14 Validation).
 * Unknown/invalid values are rejected before any domain logic runs.
 */
import { z } from "zod";

const E164 = z
  .string()
  .trim()
  .regex(/^\+[1-9]\d{7,14}$/, "Enter a valid international number, e.g. +2348012345678");

export const quoteRequestSchema = z.object({
  service_code: z.string().trim().min(1).max(40),
  zone_code: z.string().trim().min(1).max(40),
  property_bedrooms: z.number().int().min(1).max(10),
  requested_cleaner_count: z.number().int().min(1).max(10).default(1),
  frequency_code: z.string().trim().min(1).max(40).default("ONE_TIME"),
  extras: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
});
export type QuoteRequest = z.infer<typeof quoteRequestSchema>;

export const createBookingSchema = z.object({
  quote_id: z.string().uuid(),
  booking_mode: z.enum(["SCHEDULED", "ASAP"]).default("SCHEDULED"),
  scheduled_start_at: z
    .string()
    .datetime({ offset: true })
    .refine((v) => new Date(v).getTime() > Date.now(), {
      message: "Scheduled time must be in the future.",
    }),
  customer: z.object({
    full_name: z.string().trim().min(2).max(120),
    email: z.string().trim().email().max(200),
    phone_e164: E164,
    whatsapp_e164: E164,
    marketing_opt_in: z.boolean().default(false),
  }),
  address: z.object({
    zone_code: z.string().trim().min(1).max(40),
    address_line1: z.string().trim().min(3).max(200),
    address_line2: z.string().trim().max(200).optional(),
    estate: z.string().trim().max(120).optional(),
    landmark: z.string().trim().max(200).optional(),
    directions: z.string().trim().max(500).optional(),
  }),
  customer_notes: z.string().trim().max(1000).optional(),
  terms_accepted: z.literal(true, {
    errorMap: () => ({ message: "You must accept the service and cancellation terms." }),
  }),
});
export type CreateBookingInput = z.infer<typeof createBookingSchema>;

const E164_CLEANER = z
  .string()
  .trim()
  .regex(/^\+[1-9]\d{7,14}$/, "Enter a valid international number, e.g. +2348012345678");

/** Admin creates/onboards a cleaner (Blueprint §9.1). */
export const createCleanerSchema = z.object({
  full_name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(200),
  password: z.string().min(8).max(200),
  phone_e164: E164_CLEANER,
  whatsapp_e164: E164_CLEANER.optional(),
  bio: z.string().trim().max(1000).optional(),
  work_rate_label: z.string().trim().max(60).optional(),
  zone_codes: z.array(z.string().trim().min(1).max(40)).max(30).default([]),
  service_codes: z.array(z.string().trim().min(1).max(40)).max(30).default([]),
});
export type CreateCleanerInput = z.infer<typeof createCleanerSchema>;

/** Admin updates a cleaner: approve/suspend/verify/deployment + profile + skills. */
export const updateCleanerSchema = z
  .object({
    full_name: z.string().trim().min(2).max(120).optional(),
    bio: z.string().trim().max(1000).optional(),
    whatsapp_e164: E164_CLEANER.optional(),
    account_status: z.enum(["ONBOARDING", "ACTIVE", "SUSPENDED", "INACTIVE"]).optional(),
    availability: z.enum(["AVAILABLE", "UNAVAILABLE"]).optional(),
    work_rate_label: z.string().trim().max(60).nullable().optional(),
    block_reason: z.string().trim().max(500).optional(),
    verified: z.boolean().optional(),
    deployment_ready: z.boolean().optional(),
    zone_codes: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
    service_codes: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "No changes provided." });
export type UpdateCleanerInput = z.infer<typeof updateCleanerSchema>;

/** Admin sets/resets a cleaner's portal password. */
export const setCleanerPasswordSchema = z.object({
  password: z
    .string()
    .min(8, "Password must be at least 8 characters.")
    .max(200, "Password is too long."),
});
export type SetCleanerPasswordInput = z.infer<typeof setCleanerPasswordSchema>;

/** Cleaner sets their own availability (Blueprint §7 PUT /cleaner/availability). */
export const availabilitySchema = z.object({
  available: z.boolean(),
});

/** Cleaner registers/updates an FCM device token (Blueprint §7, §9.2). */
export const registerDeviceSchema = z.object({
  fcm_token: z.string().trim().min(20).max(4096),
  platform: z.enum(["ANDROID_WEB", "IOS_WEB", "DESKTOP_WEB", "OTHER"]),
  push_permission: z.enum(["GRANTED", "DENIED", "UNKNOWN"]).default("GRANTED"),
  device_fingerprint: z.string().trim().max(200).optional(),
});
export type RegisterDeviceInput = z.infer<typeof registerDeviceSchema>;

/** Cleaner job status transition (Blueprint §7 POST /cleaner/jobs/{id}/status). */
export const jobStatusSchema = z.object({
  status: z.enum(["ON_THE_WAY", "ARRIVED", "IN_PROGRESS", "COMPLETED"]),
  // Optional end-of-job report, only meaningful on COMPLETED.
  report: z
    .object({
      notes: z.string().trim().max(2000).optional(),
      complaints: z.string().trim().max(2000).optional(),
      positives: z.string().trim().max(2000).optional(),
    })
    .optional(),
});

export const initPaymentSchema = z.object({
  // Client submits booking reference only; the server reloads the authoritative
  // total from Postgres (Blueprint §8.1). No amount is accepted from the client.
  callback_path: z.string().trim().startsWith("/").max(300).optional(),
});

// --------------------------------------------------------------------------
// Cleanse Pro applications (public /become-a-cleanse-pro form)
// --------------------------------------------------------------------------
export const APPLICATION_LANGUAGES = ["English", "Yoruba", "Pidgin", "Igbo", "Hausa", "Other"] as const;
export const APPLICATION_PLACES = [
  "Private homes", "Hotel", "Office", "Cleaning company", "None",
] as const;
export const APPLICATION_DAYS = [
  "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday",
] as const;
export const APPLICATION_EDUCATION = [
  "No formal education",
  "Primary school (First School Leaving Certificate)",
  "Junior secondary school (JSS)",
  "Senior secondary school completed (WAEC / NECO / SSCE)",
  "Vocational or trade training",
  "OND or NCE",
  "HND or bachelor's degree",
  "Master's degree or higher",
] as const;
export const APPLICATION_STATUSES = ["NEW", "REVIEWING", "SHORTLISTED", "REJECTED", "HIRED"] as const;

/** Accepts 0803..., 234803... or +234803... and normalises to +234 E.164. */
const NigerianPhone = z.preprocess(
  (v) => {
    if (typeof v !== "string") return v;
    const d = v.replace(/[^\d+]/g, "");
    if (/^0\d{10}$/.test(d)) return "+234" + d.slice(1);
    if (/^234\d{10}$/.test(d)) return "+" + d;
    return d;
  },
  z.string().regex(/^\+234\d{10}$/, "Enter a valid Nigerian phone number, e.g. 08031234567")
);

function ageOn(dob: string, now = new Date()): number {
  const b = new Date(dob + "T00:00:00Z");
  let age = now.getUTCFullYear() - b.getUTCFullYear();
  const m = now.getUTCMonth() - b.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < b.getUTCDate())) age -= 1;
  return age;
}

const shortText = (max: number) => z.string().trim().min(1).max(max);
const longText = z.string().trim().min(1, "Please answer this question.").max(2000);

export const cleanerApplicationSchema = z.object({
  full_name: z.string().trim().min(2).max(120),
  whatsapp: NigerianPhone,
  date_of_birth: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter your date of birth.")
    .refine((v) => ageOn(v) >= 18, { message: "You must be 18 or older to apply." })
    .refine((v) => ageOn(v) <= 80, { message: "Please check your date of birth." }),
  gender: z.enum(["Female", "Male", "Prefer not to say"]),
  has_children: z.enum(["Yes", "No", "Prefer not to say"]),
  address: z.string().trim().min(5, "Please type your home address.").max(200),
  landmark: z.string().trim().max(200).optional().default(""),
  languages: z.array(z.enum(APPLICATION_LANGUAGES)).min(1, "Choose at least one language."),
  heard_from: z.string().trim().max(200).optional().default(""),
  education: z.enum(APPLICATION_EDUCATION),
  experience: z.enum(["None", "Under 1 year", "1 to 3 years", "3+ years"]),
  experience_places: z.array(z.enum(APPLICATION_PLACES)).min(1),
  available_days: z.array(z.enum(APPLICATION_DAYS)).min(1, "Choose at least one day."),
  start_when: z.enum(["Immediately", "Within 1 week", "Within 2 weeks", "In a month or more"]),
  transport: z.enum(["Own transport", "Keke or bus", "Okada"]),
  has_smartphone: z.boolean(),
  has_valid_id: z.boolean(),
  willing_guarantor: z.boolean(),
  can_give_references: z.boolean(),
  willing_training: z.boolean(),
  why_cleanse: longText,
  arrival_time: shortText(100),
  found_money: longText,
  days_per_week: shortText(100),
  attention_check: shortText(100),
  consent: z.literal(true, { errorMap: () => ({ message: "Please agree to the privacy notice." }) }),
  // Honeypot: real people never see or fill this field.
  website: z.string().max(0).optional().default(""),
});
export type CleanerApplicationInput = z.infer<typeof cleanerApplicationSchema>;

export const updateApplicationSchema = z
  .object({
    status: z.enum(APPLICATION_STATUSES).optional(),
    note: z.string().trim().min(1).max(2000).optional(),
  })
  .refine((v) => v.status !== undefined || v.note !== undefined, {
    message: "Nothing to update.",
  });
export type UpdateApplicationInput = z.infer<typeof updateApplicationSchema>;

// --------------------------------------------------------------------------
// Cleanse Pro Onboarding & 19-Clause Agreement (§2 Vetting & Contractor Agreement)
// --------------------------------------------------------------------------
export const cleanerOnboardingSchema = z.object({
  applicant_id: z.string().uuid().optional().nullable(),

  // 1. About You
  full_name: z.string().trim().min(2, "Full name is required.").max(120),
  photo_url: z.string().min(5, "A clear photo of yourself is required."),
  whatsapp: NigerianPhone,
  date_of_birth: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter your date of birth.")
    .refine((v) => ageOn(v) >= 18, { message: "You must be 18 or older to join." })
    .refine((v) => ageOn(v) <= 70, { message: "Please check your date of birth." }),
  gender: z.enum(["Female", "Male", "Prefer not to say"]),
  nin_digits: z
    .string()
    .trim()
    .regex(/^\d{11}$/, "NIN must be exactly 11 digits."),
  nin_document_url: z.string().min(5, "Photo upload of your NIN slip or card is required."),

  // 2. Where You Live (Split Address)
  street_address: z.string().trim().min(3, "House number and street address are required.").max(200),
  landmark: z.string().trim().min(2, "Nearest landmark or bus stop is required.").max(200),
  neighbourhood: z.string().trim().min(2, "Area or neighbourhood is required.").max(100),
  lga: z.string().trim().min(2, "Local Government Area is required.").max(100),
  city_state: z.string().trim().default("Ibadan, Oyo State"),
  directions: z.string().trim().max(500).optional().default(""),
  closest_zone: z.enum(["Bodija", "Oluyole", "Jericho", "Akobo", "Iyaganku", "Other"]),
  transport_mode: z.enum(["Bike / Okada", "Bus / Danfo", "Keke / Tricycle", "Car", "Walk"]),
  travel_time_hub: z.string().trim().min(2, "Estimated travel time is required.").max(100),

  // 3. Background
  education_level: z.string().trim().min(1, "Highest education level is required.").max(100),
  religion: z.string().trim().max(100).optional().default(""),
  languages: z.array(z.string().trim()).min(1, "Select at least one language."),
  experience_details: z.string().trim().max(2000).optional().default(""),
  products_used: z.array(z.string().trim()).default([]),
  equipment_used: z.array(z.string().trim()).default([]),

  // 4. Availability
  available_days: z.array(z.string().trim()).min(1, "Select which days you can work."),
  early_morning_ok: z.boolean().default(true),
  pair_work_ok: z.boolean().default(true),
  start_readiness: z.string().trim().min(1, "Select when you can start."),

  // 5. Trust and Safety
  guarantor_name: z.string().trim().min(2, "Guarantor's name is required.").max(120),
  guarantor_phone: NigerianPhone,
  guarantor_relationship: z.string().trim().min(2, "Guarantor relationship is required.").max(100),
  guarantor_occupation: z.string().trim().max(120).optional().default(""),
  emergency_name: z.string().trim().min(2, "Emergency contact name is required.").max(120),
  emergency_phone: NigerianPhone,
  emergency_relationship: z.string().trim().min(2, "Emergency relationship is required.").max(100),
  allergies: z.string().trim().max(500).optional().default(""),

  // 6. About You & Cleanse
  why_cleanse: z.string().trim().max(2000).optional().default(""),
  one_year_goal: z.string().trim().max(2000).optional().default(""),
  accidental_breakage_response: z.string().trim().max(2000).optional().default(""),
  referral_source: z.string().trim().max(200).optional().default(""),

  // 7. Agreement (All 19 clauses)
  agreed_clauses: z
    .array(z.number().int().min(1).max(19))
    .refine((arr) => new Set(arr).size === 19, {
      message: "You must review and agree to all 19 clauses of the Cleanse Pro Agreement.",
    }),
  agreement_version: z.string().default("v1.0"),
});
export type CleanerOnboardingInput = z.infer<typeof cleanerOnboardingSchema>;

export const updateOnboardingReviewSchema = z.object({
  status: z.enum(["SUBMITTED", "UNDER_REVIEW", "APPROVED", "REJECTED"]).optional(),
  admin_notes: z.string().trim().max(2000).optional(),
  nin_verified: z.boolean().optional(),
  guarantor_called: z.boolean().optional(),
});
export type UpdateOnboardingReviewInput = z.infer<typeof updateOnboardingReviewSchema>;

// --------------------------------------------------------------------------
// Admin invoice maker: saved invoice state (shape owned by private/invoice-maker.html)
// --------------------------------------------------------------------------
const INVOICE_VISIT_SLOT = z.enum(["8am - 12pm", "1pm - 5pm"]);

export const invoiceSaveSchema = z.object({
  num: z.string().trim().max(50).optional(),
  data: z
    .object({
      client: z.string().max(200).default(""),
      phone: z.string().max(50).default(""),
      addr: z.string().max(300).default(""),
      startDate: z.string().max(40).optional(),
      endDate: z.string().max(40).optional(),
      reserveCalendar: z.boolean().optional(),
      visitSlot: z.union([INVOICE_VISIT_SLOT, z.literal("")]).optional(),
      visitDays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
      scheduledVisits: z
        .array(
          z.object({
            date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
            slot: INVOICE_VISIT_SLOT,
          })
        )
        .max(62)
        .optional(),
      cleanerIds: z.array(z.string().uuid()).max(20).optional(),
      cleanerTeam: z
        .array(
          z.object({
            cleaner_id: z.string().trim().max(60).nullable().optional(),
            outside_name: z.string().trim().max(120).nullable().optional(),
            pay_naira: z
              .preprocess(
                (v) => (v === "" || v === undefined ? null : v),
                z.coerce.number().int().min(0).max(5_000_000).nullable()
              )
              .optional(),
          })
        )
        .max(20)
        .optional(),
      jobStatus: z.enum(["PENDING", "ACTIVE", "PAUSED", "ENDED", "TERMINATED"]).optional(),
      clientPaymentStatus: z.enum(["UNPAID", "DEPOSIT_PAID", "FULLY_PAID"]).optional(),
      items: z
        .array(z.object({ d: z.string().max(300).optional(), a: z.union([z.number(), z.string().max(40)]).optional() }).passthrough())
        .min(1)
        .max(50),
    })
    .passthrough()
    .refine((d) => JSON.stringify(d).length <= 50_000, { message: "Invoice is too large." }),
});
export type InvoiceSaveInput = z.infer<typeof invoiceSaveSchema>;

// --------------------------------------------------------------------------
// Site Settings
// --------------------------------------------------------------------------
export const updateSettingsSchema = z.object({
  whatsapp_number: z.string().trim().min(7).max(30),
});
export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;

// --------------------------------------------------------------------------
// Invoice Jobs & Payouts (V2)
// --------------------------------------------------------------------------
export const JOB_STATUS_ENUM = z.enum(["PENDING", "ACTIVE", "PAUSED", "ENDED", "TERMINATED"]);

export const invoiceJobStatusSchema = z.object({
  status: JOB_STATUS_ENUM,
  reason: z.string().trim().max(300).optional(),
});
export type InvoiceJobStatusInput = z.infer<typeof invoiceJobStatusSchema>;

export const updateInvoiceJobCleanersSchema = z.object({
  cleaner_ids: z.array(z.string().uuid()).max(20).default([]),
  team: z
    .array(
      z.object({
        cleaner_id: z.string().trim().max(60).nullable().optional(),
        outside_name: z.string().trim().max(120).nullable().optional(),
        custom_pay_naira: z
          .preprocess(
            (v) => (v === "" || v === undefined ? null : v),
            z.coerce.number().int().min(0).max(5_000_000).nullable()
          )
          .optional(),
      })
    )
    .max(20)
    .optional(),
});
export type UpdateInvoiceJobCleanersInput = z.infer<typeof updateInvoiceJobCleanersSchema>;

export const updateClientPaymentSchema = z.object({
  payment_status: z.enum(["UNPAID", "DEPOSIT_PAID", "FULLY_PAID"]),
  deposit_pct: z.coerce.number().int().min(1).max(99).optional(),
});
export type UpdateClientPaymentInput = z.infer<typeof updateClientPaymentSchema>;

export const markVisitServedSchema = z.object({
  action: z.enum(["SERVED", "UNSERVED", "CANCELLED", "SCHEDULED"]),
  cleaner_ids: z.array(z.string().uuid()).max(20).optional(),
  cleaner_pays: z.record(z.string().uuid(), z.coerce.number().int().min(0).max(5_000_000)).optional(),
  notes: z.string().trim().max(300).optional(),
});
export type MarkVisitServedInput = z.infer<typeof markVisitServedSchema>;

export const cleanerBankAccountSchema = z.object({
  bank_name: z.string().trim().min(2, "Enter bank name.").max(80),
  account_number: z
    .string()
    .trim()
    .regex(/^\d{10}$/, "Account number must be exactly 10 digits."),
  account_name: z.string().trim().min(2, "Enter account name.").max(120),
});
export type CleanerBankAccountInput = z.infer<typeof cleanerBankAccountSchema>;

export const settlePayoutSchema = z.object({
  period_key: z.string().trim().regex(/^(\d{4}-\d{2}|all)$/, "Invalid payout period."),
  cutoff_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid cut-off date."),
  idempotency_key: z.string().uuid(),
  reference_note: z.string().trim().max(200).optional(),
  direct_payout: z.boolean().optional(),
});
export type SettlePayoutInput = z.infer<typeof settlePayoutSchema>;

export const updateJobSuppliesSchema = z.object({
  actual_supplies_naira: z.coerce
    .number()
    .int("Enter a whole naira amount.")
    .min(0, "Supplies cost cannot be negative.")
    .max(5_000_000, "Supplies cost is too large."),
  supplies_notes: z.string().trim().max(300).optional(),
});
export type UpdateJobSuppliesInput = z.infer<typeof updateJobSuppliesSchema>;

// --------------------------------------------------------------------------
// Marketers & Affiliate Tracking
// --------------------------------------------------------------------------
export const marketerRegisterSchema = z.object({
  full_name: z.string().trim().min(2, "Enter your full name.").max(120),
  username: z.string().trim().min(3).max(20),
  phone: z.string().trim().min(7, "Enter your WhatsApp/phone number.").max(30),
  email: z.string().trim().email("Enter a valid email address."),
  password: z.string().min(8, "Password must be at least 8 characters.").max(100),
  bank_name: z.string().trim().max(80).optional(),
  bank_account_number: z
    .string()
    .trim()
    .regex(/^(\d{10})?$/, "Account number must be 10 digits.")
    .optional(),
  bank_account_name: z.string().trim().max(120).optional(),
});

export const marketerBankUpdateSchema = z.object({
  phone: z.string().trim().min(7).max(30).optional(),
  bank_name: z.string().trim().min(2, "Enter bank name.").max(80),
  bank_account_number: z
    .string()
    .trim()
    .regex(/^\d{10}$/, "Account number must be 10 digits."),
  bank_account_name: z.string().trim().min(2, "Enter account name.").max(120),
});

export const marketerManualLeadSchema = z.object({
  client_name: z.string().trim().min(2, "Enter the client's name.").max(120),
  client_phone: z.string().trim().min(7, "Enter the client's phone number.").max(30),
  plan_name: z.string().trim().max(120).optional(),
});

export const referralClickSchema = z.object({
  username: z.string().trim().min(1).max(40),
  landing_path: z.string().trim().max(200).optional(),
});

export const adminMarketerStatusSchema = z.object({
  marketer_id: z.string().uuid(),
  status: z.enum(["active", "pending", "suspended"]),
});

export const adminCreateLeadSchema = z.object({
  marketer_username: z.string().trim().max(40).nullable().optional(),
  marketer_id: z.string().uuid().nullable().optional(),
  client_name: z.string().trim().min(2, "Enter client name.").max(120),
  client_phone: z.string().trim().min(7, "Enter client phone.").max(30),
  plan_name: z.string().trim().max(120).nullable().optional(),
  attribution_source: z
    .enum(["link", "code", "manual_lead", "qr", "admin_assigned"])
    .optional(),
  booking_status: z.enum(["lead", "booked", "completed", "cancelled"]).optional(),
  payment_status: z.enum(["unpaid", "partial_paid", "fully_paid", "refunded"]).optional(),
  contract_value: z.coerce.number().min(0).max(50_000_000).optional(),
  amount_paid: z.coerce.number().min(0).max(50_000_000).optional(),
  admin_notes: z.string().trim().max(500).nullable().optional(),
});

export const adminUpdateLeadSchema = z.object({
  marketer_id: z.string().uuid().nullable().optional(),
  plan_name: z.string().trim().max(120).nullable().optional(),
  booking_status: z.enum(["lead", "booked", "completed", "cancelled"]).optional(),
  payment_status: z.enum(["unpaid", "partial_paid", "fully_paid", "refunded"]).optional(),
  contract_value: z.coerce.number().min(0).max(50_000_000).optional(),
  amount_paid: z.coerce.number().min(0).max(50_000_000).optional(),
  admin_notes: z.string().trim().max(500).nullable().optional(),
});

export const adminMarkPayoutPaidSchema = z.object({
  payout_reference: z.string().trim().max(200).default(""),
});

export const renewJobSchema = z.object({
  status: z.enum(["ACTIVE", "PENDING"]).optional().default("PENDING"),
});

export const toggleAutoRenewSchema = z.object({
  auto_renew: z.boolean(),
});

// --------------------------------------------------------------------------
// Pooled Supplies Ledger & Optional Transport Support
// --------------------------------------------------------------------------
export const createSuppliesExpenseSchema = z.object({
  amount_naira: z.coerce
    .number()
    .int("Enter a whole naira amount.")
    .min(0, "Amount cannot be negative.")
    .max(50_000_000, "Amount is too large."),
  item_description: z
    .string()
    .trim()
    .min(2, "Describe what supplies were bought.")
    .max(200),
  spent_on: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid YYYY-MM-DD date.")
    .optional(),
  notes: z.string().trim().max(300).optional(),
});
export type CreateSuppliesExpenseInput = z.infer<typeof createSuppliesExpenseSchema>;

export const updateSuppliesExpenseSchema = z
  .object({
    amount_naira: z.coerce
      .number()
      .int("Enter a whole naira amount.")
      .min(0, "Amount cannot be negative.")
      .max(50_000_000, "Amount is too large.")
      .optional(),
    item_description: z.string().trim().min(2).max(200).optional(),
    spent_on: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid YYYY-MM-DD date.")
      .optional(),
    notes: z.string().trim().max(300).nullable().optional(),
  })
  .refine(
    (v) =>
      v.amount_naira !== undefined ||
      v.item_description !== undefined ||
      v.spent_on !== undefined ||
      v.notes !== undefined,
    { message: "Nothing to update." }
  );
export type UpdateSuppliesExpenseInput = z.infer<typeof updateSuppliesExpenseSchema>;

export const updateJobTransportSchema = z.object({
  transport_support_enabled: z.boolean(),
  transport_support_naira: z.coerce
    .number()
    .int("Enter a whole naira amount.")
    .min(0, "Transport support cannot be negative.")
    .max(5_000_000, "Transport support amount is too large."),
  transport_support_note: z.string().trim().max(200).nullable().optional(),
});
export type UpdateJobTransportInput = z.infer<typeof updateJobTransportSchema>;


