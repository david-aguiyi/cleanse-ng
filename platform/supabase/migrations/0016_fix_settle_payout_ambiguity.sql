-- Cleanse.ng V2 — fix ambiguous column reference in settle_cleaner_payout.
-- The function's OUT column `payout_id` collided with `cleaner_visit_earnings.payout_id`
-- inside `where payout_id is null` (SQLSTATE 42702: column reference "payout_id" is ambiguous).
-- Qualify every table column so Postgres never confuses table columns with OUT parameters.

create or replace function settle_cleaner_payout(
  p_cleaner_id uuid,
  p_admin_id uuid,
  p_period_key text,
  p_cutoff_date date,
  p_idempotency_key uuid,
  p_reference_note text default null
)
returns table (
  payout_id uuid,
  total_amount_naira bigint,
  earning_count integer,
  bank_name text,
  account_number text,
  account_name text,
  period_key text,
  cutoff_date date,
  settled_at timestamptz,
  already_settled boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing cleaner_payouts%rowtype;
  v_bank cleaner_bank_accounts%rowtype;
  v_ids uuid[];
  v_total bigint;
  v_count integer;
  v_payout cleaner_payouts%rowtype;
begin
  -- Serialize concurrent settlement attempts for this cleaner.
  perform c.id
  from cleaners c
  where c.id = p_cleaner_id
  for update;

  if not found then
    raise exception 'CLEANER_NOT_FOUND';
  end if;

  -- Idempotent retry safety.
  select * into v_existing
  from cleaner_payouts cp
  where cp.idempotency_key = p_idempotency_key;

  if found then
    return query select
      v_existing.id,
      v_existing.total_amount_naira,
      v_existing.earning_count,
      v_existing.bank_name,
      v_existing.account_number,
      v_existing.account_name,
      v_existing.period_key,
      v_existing.cutoff_date,
      v_existing.settled_at,
      true;
    return;
  end if;

  select * into v_bank
  from cleaner_bank_accounts cba
  where cba.cleaner_id = p_cleaner_id;

  if not found then
    raise exception 'BANK_ACCOUNT_MISSING';
  end if;

  select
    array_agg(locked_rows.id),
    coalesce(sum(locked_rows.amount_naira), 0),
    count(*)::integer
  into v_ids, v_total, v_count
  from (
    select cve.id, cve.amount_naira
    from cleaner_visit_earnings cve
    where cve.cleaner_id = p_cleaner_id
      and cve.payout_id is null
      and cve.earned_on <= p_cutoff_date
    for update
  ) locked_rows;

  if coalesce(v_count, 0) = 0 or coalesce(v_total, 0) <= 0 then
    raise exception 'NOTHING_TO_PAY';
  end if;

  insert into cleaner_payouts (
    cleaner_id,
    period_key,
    cutoff_date,
    total_amount_naira,
    earning_count,
    bank_name,
    account_number,
    account_name,
    reference_note,
    idempotency_key,
    settled_by_admin_id
  ) values (
    p_cleaner_id,
    p_period_key,
    p_cutoff_date,
    v_total,
    v_count,
    v_bank.bank_name,
    v_bank.account_number,
    v_bank.account_name,
    nullif(btrim(coalesce(p_reference_note, '')), ''),
    p_idempotency_key,
    p_admin_id
  )
  returning * into v_payout;

  update cleaner_visit_earnings cve
  set payout_id = v_payout.id,
      updated_at = now()
  where cve.id = any(v_ids)
    and cve.payout_id is null;

  return query select
    v_payout.id,
    v_payout.total_amount_naira,
    v_payout.earning_count,
    v_payout.bank_name,
    v_payout.account_number,
    v_payout.account_name,
    v_payout.period_key,
    v_payout.cutoff_date,
    v_payout.settled_at,
    false;
end;
$$;
