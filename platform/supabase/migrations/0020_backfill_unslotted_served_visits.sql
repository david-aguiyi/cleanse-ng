-- Cleanse.ng V2 — Backfill operational visit & cleaner earnings for unslotted
-- completed one-off/legacy jobs (e.g., CLN-002 Joyce Deep Cleaning) that had
-- zero rows in invoice_job_visits because visitSlot was omitted on the invoice.

do $$
declare
  v_today date := (now() at time zone 'Africa/Lagos')::date;
  rec record;
  v_slot text;
  v_status text;
  v_served_at timestamptz;
  v_visit_id uuid;
  v_cleaners uuid[];
  v_team_count integer;
  v_pool bigint;
  v_first bigint;
  v_amt bigint;
  v_bps integer;
  v_idx integer;
  v_cid uuid;
begin
  -- 1. Create the operational visit row for any single-visit job missing all visits.
  for rec in
    select
      j.id as job_id,
      j.invoice_number,
      j.service_name,
      j.property_bedrooms,
      j.status as job_status,
      j.sessions_count,
      j.contract_start,
      j.serving_slot,
      j.ended_at,
      j.price_per_clean_naira,
      j.supplies_per_visit_naira,
      j.cleaner_pool_per_clean_naira
    from public.invoice_jobs j
    where j.contract_start is not null
      and coalesce(j.sessions_count, 1) = 1
      and not exists (
        select 1 from public.invoice_job_visits v where v.job_id = j.id
      )
  loop
    if lower(coalesce(rec.serving_slot, '')) ~ '(1pm|2pm|13:|14:|3pm|afternoon|midday|evening)' then
      v_slot := '1pm - 5pm';
    elsif extract(dow from rec.contract_start) = 0 then
      v_slot := '1pm - 5pm';
    else
      v_slot := '8am - 12pm';
    end if;

    if rec.job_status = 'ENDED' and rec.contract_start <= v_today then
      v_status := 'SERVED';
      v_served_at := coalesce(rec.ended_at, now());
    elsif rec.job_status in ('ENDED', 'TERMINATED') then
      v_status := 'CANCELLED';
      v_served_at := null;
    elsif rec.job_status = 'PAUSED' and rec.contract_start >= v_today then
      v_status := 'PAUSED';
      v_served_at := null;
    else
      v_status := 'SCHEDULED';
      v_served_at := null;
    end if;

    insert into public.invoice_job_visits (job_id, visit_date, slot, status, served_at)
    values (rec.job_id, rec.contract_start, v_slot, v_status, v_served_at)
    on conflict (job_id, visit_date, slot) do nothing;
  end loop;

  -- 2. Accrue unpaid 70% earnings for every SERVED visit missing a cleaner_visit_earnings row.
  for rec in
    select
      v.id as visit_id,
      v.visit_date,
      j.id as job_id,
      j.invoice_number,
      j.service_name,
      j.property_bedrooms,
      j.price_per_clean_naira,
      j.supplies_per_visit_naira,
      j.cleaner_pool_per_clean_naira
    from public.invoice_job_visits v
    join public.invoice_jobs j on j.id = v.job_id
    where v.status = 'SERVED'
      and not exists (
        select 1 from public.cleaner_visit_earnings e where e.invoice_visit_id = v.id
      )
  loop
    select array_agg(c.cleaner_id order by c.slot_order asc)
    into v_cleaners
    from public.invoice_job_cleaners c
    where c.job_id = rec.job_id;

    v_team_count := coalesce(array_length(v_cleaners, 1), 0);
    if v_team_count = 0 then
      continue;
    end if;
    if v_team_count > 2 then
      v_team_count := 2;
    end if;

    v_pool := greatest(0, coalesce(rec.cleaner_pool_per_clean_naira, 0));
    v_first := (v_pool + (v_pool % 2)) / 2;

    for v_idx in 1..v_team_count loop
      v_cid := v_cleaners[v_idx];
      if v_team_count = 1 then
        v_bps := 10000;
        v_amt := v_pool;
      elsif v_idx = 1 then
        v_bps := 5000;
        v_amt := v_first;
      else
        v_bps := 5000;
        v_amt := v_pool - v_first;
      end if;

      insert into public.cleaner_visit_earnings (
        source_type,
        invoice_visit_id,
        booking_id,
        cleaner_id,
        job_label,
        earned_on,
        gross_clean_naira,
        supplies_deducted_naira,
        net_pool_naira,
        share_bps,
        amount_naira,
        payout_id
      ) values (
        'INVOICE_VISIT',
        rec.visit_id,
        null,
        v_cid,
        rec.invoice_number || ' · ' || rec.service_name || ' (' || rec.property_bedrooms || 'BR)',
        rec.visit_date,
        greatest(0, coalesce(rec.price_per_clean_naira, 0)),
        greatest(0, coalesce(rec.supplies_per_visit_naira, 0)),
        v_pool,
        v_bps,
        v_amt,
        null
      );
    end loop;
  end loop;
end;
$$;
