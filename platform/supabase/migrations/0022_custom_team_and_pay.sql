-- Cleanse.ng V2 — Unlimited team size & custom per-worker pay for non-regular
-- cleanings (Deep Cleaning, Move-in / Move-out, Post-Fumigation, Custom).
-- Routine/Regular Cleaning keeps its fixed 1-2 cleaner 70% pool rule.

alter table public.invoice_jobs
  add column if not exists uses_custom_pay boolean not null default false;

do $$
declare
  c_name text;
begin
  for c_name in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname = 'invoice_job_cleaners'
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%slot_order%'
  loop
    execute format('alter table public.invoice_job_cleaners drop constraint %I', c_name);
  end loop;
end;
$$;

alter table public.invoice_job_cleaners
  add constraint invoice_job_cleaners_slot_order_check
  check (slot_order >= 1);

alter table public.invoice_job_cleaners
  add column if not exists custom_pay_naira bigint
  check (custom_pay_naira is null or custom_pay_naira >= 0);
