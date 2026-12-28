-- Cleanse.ng V2 — Pooled Supplies Spend Ledger & Optional Transport Support per Job.
-- 1. Supplies are no longer deducted per job before the 70% cleaner split; instead
--    every supplies purchase is recorded in public.supplies_expenses and subtracted
--    from Cleanse's overall Net Profit.
-- 2. Optional Transport Support is tracked per job as a Cleanse expense (does not
--    reduce the 70% cleaner pool and is not added to the Payouts Desk).

create table if not exists public.supplies_expenses (
  id uuid primary key default gen_random_uuid(),
  amount_naira bigint not null check (amount_naira >= 0),
  item_description text not null,
  spent_on date not null default current_date,
  month_key text not null check (month_key ~ '^\d{4}-\d{2}$'),
  notes text,
  created_by uuid references public.admin_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists supplies_expenses_spent_on_idx
  on public.supplies_expenses(spent_on desc, created_at desc);

create index if not exists supplies_expenses_month_key_idx
  on public.supplies_expenses(month_key);

alter table public.supplies_expenses enable row level security;
revoke all on public.supplies_expenses from anon, authenticated;

alter table public.invoice_jobs
  add column if not exists transport_support_enabled boolean not null default false,
  add column if not exists transport_support_naira bigint not null default 0
    check (transport_support_naira >= 0),
  add column if not exists transport_support_note text;
