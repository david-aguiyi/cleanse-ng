-- Cleanse.ng V2 — Marketer & Affiliate Tracking System
-- Tables: marketers, referral_clicks, attributed_leads, commission_payouts

create table if not exists public.marketers (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique not null,
  full_name text not null,
  username text not null unique,
  phone text not null,
  email text not null unique,
  bank_name text,
  bank_account_number text,
  bank_account_name text,
  status text not null default 'active'
    check (status in ('active', 'pending', 'suspended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint marketers_username_format check (username ~ '^[a-z0-9_-]{3,20}$')
);

create table if not exists public.referral_clicks (
  id uuid primary key default gen_random_uuid(),
  marketer_id uuid not null references public.marketers(id) on delete cascade,
  landing_path text,
  created_at timestamptz not null default now()
);

create table if not exists public.attributed_leads (
  id uuid primary key default gen_random_uuid(),
  marketer_id uuid references public.marketers(id) on delete set null,
  client_name text not null,
  client_phone text not null,
  plan_name text,
  attribution_source text not null
    check (attribution_source in ('link', 'code', 'manual_lead', 'qr', 'admin_assigned')),
  booking_status text not null default 'lead'
    check (booking_status in ('lead', 'booked', 'completed', 'cancelled')),
  payment_status text not null default 'unpaid'
    check (payment_status in ('unpaid', 'partial_paid', 'fully_paid', 'refunded')),
  contract_value numeric(12, 2) not null default 0 check (contract_value >= 0),
  amount_paid numeric(12, 2) not null default 0 check (amount_paid >= 0),
  commission_rate numeric(5, 4) not null default 0.2000 check (commission_rate >= 0 and commission_rate <= 1),
  claim_expires_at timestamptz,
  admin_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.commission_payouts (
  id uuid primary key default gen_random_uuid(),
  marketer_id uuid not null references public.marketers(id) on delete restrict,
  lead_id uuid not null unique references public.attributed_leads(id) on delete restrict,
  amount_earned numeric(12, 2) not null default 0 check (amount_earned >= 0),
  payout_status text not null default 'locked'
    check (payout_status in ('locked', 'eligible', 'paid', 'voided')),
  paid_at timestamptz,
  payout_reference text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_attributed_leads_marketer_id on public.attributed_leads(marketer_id);
create index if not exists idx_attributed_leads_client_phone on public.attributed_leads(client_phone);
create index if not exists idx_referral_clicks_marketer_id on public.referral_clicks(marketer_id);
create index if not exists idx_commission_payouts_marketer_id on public.commission_payouts(marketer_id);

-- Row-Level Security: strict isolation (marketers read only their own rows;
-- attributed_leads is never directly readable by marketers so client_phone & admin_notes stay hidden).
alter table public.marketers enable row level security;
alter table public.referral_clicks enable row level security;
alter table public.attributed_leads enable row level security;
alter table public.commission_payouts enable row level security;

drop policy if exists marketers_self_select on public.marketers;
create policy marketers_self_select on public.marketers
  for select using (auth.uid() = auth_user_id);

drop policy if exists commission_payouts_self_select on public.commission_payouts;
create policy commission_payouts_self_select on public.commission_payouts
  for select using (
    exists (
      select 1 from public.marketers m
      where m.id = commission_payouts.marketer_id
        and m.auth_user_id = auth.uid()
    )
  );
