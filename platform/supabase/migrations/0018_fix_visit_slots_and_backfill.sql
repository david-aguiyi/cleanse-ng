-- Cleanse.ng V2 — Update invoice_job_visits slot check constraint for canonical
-- `8am - 12pm` and `1pm - 5pm` windows, backfill missing scheduled visits rejected
-- by the old constraint, promote due ENDED visits to SERVED, and accrue missing
-- unpaid cleaner_visit_earnings so Payouts Desk reflects every served clean.

-- 1. Replace legacy slot CHECK constraint on invoice_job_visits.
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
      and rel.relname = 'invoice_job_visits'
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%slot%'
  loop
    execute format('alter table public.invoice_job_visits drop constraint %I', c_name);
  end loop;
end;
$$;

alter table public.invoice_job_visits
  add constraint invoice_job_visits_slot_check
  check (slot in ('8am - 12pm', '1pm - 5pm', '8am - 11am', '11am - 2pm', '2pm - 5pm'));

-- 2. Backfill missing visits from invoices.data->'scheduledVisits' and sync ENDED earnings.
do $$
declare
  v_today date := (now() at time zone 'Africa/Lagos')::date;
  rec record;
  v_raw_slot text;
  v_norm_slot text;
  v_date date;
  v_status text;
  v_served_at timestamptz;
  v_cleaners uuid[];
  v_team_count integer;
  v_pool bigint;
  v_first bigint;
  v_amt bigint;
  v_bps integer;
  v_idx integer;
  v_cid uuid;
begin
  for rec in
    select
      j.id as job_id,
      j.invoice_number,
      j.service_name,
      j.property_bedrooms,
      j.status as job_status,
      j.cleaner_pool_per_clean_naira,
      elem,
      i.data->>'visitSlot' as fallback_slot,
      j.serving_slot as job_slot
    from public.invoice_jobs j
    join public.invoices i on i.id = j.invoice_id
    cross join lateral jsonb_array_elements(
      case
        when jsonb_typeof(i.data->'scheduledVisits') = 'array' then i.data->'scheduledVisits'
        else '[]'::jsonb
      end
    ) as elem
    where (elem->>'date') ~ '^\d{4}-\d{2}-\d{2}$'
  loop
    v_date := (rec.elem->>'date')::date;
    v_raw_slot := lower(regexp_replace(
      replace(replace(coalesce(nullif(btrim(rec.elem->>'slot'), ''), rec.fallback_slot, rec.job_slot, '8am - 12pm'), '–', '-'), '—', '-'),
      '\s+', ' ', 'g'
    ));
    if v_raw_slot ~ '(8am|8:00|morning|11am|11:00)' then
      v_norm_slot := '8am - 12pm';
    elsif v_raw_slot ~ '(1pm|13:00|2pm|14:00|3pm|midday|noon|afternoon|evening)' then
      v_norm_slot := '1pm - 5pm';
    else
      v_norm_slot := '8am - 12pm';
    end if;

    -- Skip if this job already has a visit on the same date in an equivalent slot
    -- (preserves historical 8am - 11am / 2pm - 5pm SERVED rows without creating duplicates).
    if exists (
      select 1
      from public.invoice_job_visits existing
      where existing.job_id = rec.job_id
        and existing.visit_date = v_date
        and (
          case
            when lower(existing.slot) ~ '(1pm|2pm|13:|14:|3pm)' then '1pm - 5pm'
            else '8am - 12pm'
          end
        ) = v_norm_slot
    ) then
      continue;
    end if;

    if rec.job_status = 'ENDED' and v_date <= v_today then
      v_status := 'SERVED';
      v_served_at := now();
    elsif rec.job_status in ('ENDED', 'TERMINATED') then
      v_status := 'CANCELLED';
      v_served_at := null;
    elsif rec.job_status = 'PAUSED' and v_date >= v_today then
      v_status := 'PAUSED';
      v_served_at := null;
    else
      v_status := 'SCHEDULED';
      v_served_at := null;
    end if;

    insert into public.invoice_job_visits (job_id, visit_date, slot, status, served_at)
    values (rec.job_id, v_date, v_norm_slot, v_status, v_served_at)
    on conflict (job_id, visit_date, slot) do nothing;
  end loop;

  -- Also mark any existing unserved past/due visits on ENDED jobs as SERVED.
  update public.invoice_job_visits v
  set status = 'SERVED',
      served_at = coalesce(v.served_at, now()),
      updated_at = now()
  from public.invoice_jobs j
  where j.id = v.job_id
    and j.status = 'ENDED'
    and v.status in ('SCHEDULED', 'PAUSED')
    and v.visit_date <= v_today;

  -- Accrue unpaid 70% earnings for every SERVED visit that does not yet have an earnings row.
  for rec in
    select
      v.id as visit_id,
      v.visit_date,
      j.id as job_id,
      j.invoice_number,
      j.service_name,
      j.property_bedrooms,
      j.invoice_total_naira,
      j.sessions_count,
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
      )
      on conflict (invoice_visit_id, cleaner_id) where invoice_visit_id is not null do nothing;
    end loop;
  end loop;
end;
$$;
