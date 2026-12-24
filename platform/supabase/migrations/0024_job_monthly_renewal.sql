-- Cleanse.ng V2 — Monthly Recurring Routine Cleaning Renewal & Auto-Renew.
-- Tracks auto_renew opt-in per monthly job and prevents duplicate renewals
-- via a unique index on renewed_from_job_id.

alter table public.invoice_jobs
  add column if not exists auto_renew boolean not null default false,
  add column if not exists renewed_from_job_id uuid references public.invoice_jobs(id) on delete set null,
  add column if not exists renewed_to_job_id uuid references public.invoice_jobs(id) on delete set null,
  add column if not exists renewed_at timestamptz;

create unique index if not exists invoice_jobs_renewed_from_uidx
  on public.invoice_jobs(renewed_from_job_id)
  where renewed_from_job_id is not null;

create index if not exists invoice_jobs_auto_renew_due_idx
  on public.invoice_jobs(status, auto_renew, contract_end)
  where auto_renew = true and renewed_to_job_id is null;
