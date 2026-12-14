-- Cleanse.ng V2 — Variable Supplies Cost Tracking & Per-Order Profit Margins.
--
-- Regular Cleaning keeps fixed per-visit supplies tiers (₦800 for 1–2BR, ₦1,500 for 3–5BR).
-- Non-regular services (Deep Cleaning, Move-in / Move-out, Post-Fumigation, Custom)
-- have variable supplies costs that start at ₦0 and can be updated & recalculated
-- once the service is done.

alter table public.invoice_jobs
  add column if not exists supplies_is_fixed boolean not null default true,
  add column if not exists supplies_actual_total_naira bigint
    check (supplies_actual_total_naira is null or supplies_actual_total_naira >= 0),
  add column if not exists supplies_finalized_at timestamptz,
  add column if not exists supplies_notes text;

-- Mark existing non-regular jobs as variable supplies so operators can enter
-- actual supplies spent and recalculate cleaner cuts & profit margins.
update public.invoice_jobs
set supplies_is_fixed = false
where lower(btrim(service_name)) not in (
  'residential home cleaning',
  'regular cleaning',
  'regular home cleaning',
  'regular house cleaning',
  'routine cleaning'
);

create index if not exists invoice_jobs_supplies_pending_idx
  on public.invoice_jobs(status, updated_at desc)
  where supplies_is_fixed = false and supplies_actual_total_naira is null;
