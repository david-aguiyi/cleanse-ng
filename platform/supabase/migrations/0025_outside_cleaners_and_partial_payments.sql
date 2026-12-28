-- Cleanse.ng V2 — Outside Cleaners (non-routine cleans + Payouts Desk) & 50% Partial Payment Tracking.
-- 1. Allows external / day-hire workers on Deep, Move-in/Move-out, Post-Fumigation, and Custom cleans
--    without requiring a phone number or /pro portal login, while linking cleanly to cleaner_visit_earnings
--    and cleaner_payouts.
-- 2. Tracks client payment stage (UNPAID | DEPOSIT_PAID | FULLY_PAID), deposit %, amount paid, and
--    remaining balance to request on invoice_jobs.

alter table public.cleaners
  add column if not exists is_external boolean not null default false;

alter table public.cleaners
  alter column phone_e164 drop not null;

create index if not exists cleaners_external_name_idx
  on public.cleaners (lower(btrim(full_name)))
  where is_external = true;

alter table public.invoice_jobs
  add column if not exists client_payment_status text not null default 'UNPAID'
    check (client_payment_status in ('UNPAID', 'DEPOSIT_PAID', 'FULLY_PAID')),
  add column if not exists deposit_pct integer not null default 100
    check (deposit_pct between 1 and 100),
  add column if not exists amount_paid_naira bigint not null default 0
    check (amount_paid_naira >= 0),
  add column if not exists balance_due_naira bigint not null default 0
    check (balance_due_naira >= 0),
  add column if not exists deposit_paid_at timestamptz,
  add column if not exists fully_paid_at timestamptz;

create index if not exists invoice_jobs_payment_status_idx
  on public.invoice_jobs (client_payment_status, status);
