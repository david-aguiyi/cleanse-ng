-- Cleanse.ng V2 — Fixed Regular Supplies are per 4-visit plan kit (₦800 / ₦1,500
-- for 1–4 visits, doubling to 2× for 5–8 visits / twice-weekly), rather than
-- multiplied per visit. Recalculates fixed regular jobs and any UNPAID
-- cleaner_visit_earnings while preserving already-settled (paid) receipts.

do $$
declare
  rec record;
  v_sessions integer;
  v_packs integer;
  v_base_tier bigint;
  v_supplies_total bigint;
  v_supplies_per_visit bigint;
  v_net_base bigint;
  v_pool bigint;
  v_first bigint;
  v_earn record;
  v_idx integer;
  v_amt bigint;
begin
  for rec in
    select
      j.id as job_id,
      j.property_bedrooms,
      j.sessions_count,
      j.price_per_clean_naira
    from public.invoice_jobs j
    where j.supplies_is_fixed = true
  loop
    v_sessions := greatest(1, coalesce(rec.sessions_count, 1));
    v_packs := greatest(1, ceil(v_sessions::numeric / 4)::integer);
    v_base_tier := case when coalesce(rec.property_bedrooms, 1) <= 2 then 800 else 1500 end;
    v_supplies_total := v_base_tier * v_packs;
    v_supplies_per_visit := round(v_supplies_total::numeric / v_sessions)::bigint;
    v_net_base := greatest(0, coalesce(rec.price_per_clean_naira, 0) - v_supplies_per_visit);
    v_pool := round((v_net_base * 7000)::numeric / 10000)::bigint;

    update public.invoice_jobs
    set supplies_per_visit_naira = v_supplies_per_visit,
        cleaner_pool_per_clean_naira = v_pool,
        updated_at = now()
    where id = rec.job_id;

    -- Recalculate any UNPAID cleaner_visit_earnings for this job's visits.
    for v_earn in
      select
        e.id as earning_id,
        e.invoice_visit_id,
        e.share_bps
      from public.cleaner_visit_earnings e
      join public.invoice_job_visits v on v.id = e.invoice_visit_id
      where v.job_id = rec.job_id
        and e.payout_id is null
      order by e.invoice_visit_id, e.id
    loop
      v_first := round(v_pool::numeric / 2)::bigint;
      if v_earn.share_bps = 10000 then
        v_amt := v_pool;
      else
        select count(*)
        into v_idx
        from public.cleaner_visit_earnings e2
        where e2.invoice_visit_id = v_earn.invoice_visit_id
          and e2.id <= v_earn.earning_id;

        if v_idx <= 1 then
          v_amt := v_first;
        else
          v_amt := v_pool - v_first;
        end if;
      end if;

      update public.cleaner_visit_earnings
      set supplies_deducted_naira = v_supplies_per_visit,
          net_pool_naira = v_pool,
          amount_naira = v_amt,
          updated_at = now()
      where id = v_earn.earning_id;
    end loop;
  end loop;
end;
$$;
