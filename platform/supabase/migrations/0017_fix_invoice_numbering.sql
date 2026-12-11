-- Cleanse.ng V2 — Eliminate sequence jumps in invoice numbering (`CLN-XXX`).
--
-- Why jumps happened:
-- 1. `invoice_number_seq` (`nextval`) is monotonic in Postgres and never reuses
--    numbers after deleted invoices/drafts, double-submit attempts, or rolled-back inserts.
--
-- What this migration does:
-- 1. Closes any gaps in existing `invoices` (`CLN-XXX`) while preserving the
--    lowest existing DB number (e.g. CLN-003 stays CLN-003 if CLN-001/002 were
--    issued outside DB or earlier; 003, 004, 006, 009 -> 003, 004, 005, 006),
--    and keeps `invoice_jobs.invoice_number` and `cleaner_visit_earnings.job_label`
--    in sync.
-- 2. Updates `next_invoice_number()` so incoming invoices compute `max + 1` under
--    an advisory transaction lock, guaranteeing failed/rolled-back attempts and
--    deleted trailing drafts never skip a number.

do $$
declare
  v_min integer;
  v_max integer := 1;
  rec record;
begin
  -- Find the starting numeric CLN-XXX currently present in `invoices`.
  select min(substring(invoice_number from '^CLN-(\d+)$')::integer)
  into v_min
  from invoices
  where invoice_number ~ '^CLN-\d+$';

  if v_min is not null then
    create temp table _inv_renumber on commit drop as
    select
      id,
      invoice_number as old_num,
      'CLN-' || case
        when new_n < 1000 then lpad(new_n::text, 3, '0')
        else new_n::text
      end as new_num,
      new_n
    from (
      select
        id,
        invoice_number,
        (v_min + row_number() over (
          order by substring(invoice_number from '^CLN-(\d+)$')::integer asc, created_at asc
        ) - 1)::integer as new_n
      from invoices
      where invoice_number ~ '^CLN-\d+$'
    ) ordered;

    if exists (select 1 from _inv_renumber where old_num <> new_num) then
      -- Pass 1: move changed rows to temporary unique tokens so renumbering never hits 23505.
      update invoices i
      set invoice_number = '__RENUM_' || i.id::text
      from _inv_renumber m
      where i.id = m.id
        and m.old_num <> m.new_num;

      -- Pass 2: assign compact sequential numbers.
      update invoices i
      set invoice_number = m.new_num,
          updated_at = now()
      from _inv_renumber m
      where i.id = m.id
        and m.old_num <> m.new_num;

      -- Keep synced operational jobs and earnings ledger labels aligned.
      update invoice_jobs j
      set invoice_number = m.new_num,
          updated_at = now()
      from _inv_renumber m
      where j.invoice_id = m.id
        and m.old_num <> m.new_num;

      update cleaner_visit_earnings e
      set job_label = m.new_num || substr(e.job_label, length(m.old_num) + 1),
          updated_at = now()
      from invoice_job_visits v
      join invoice_jobs j on j.id = v.job_id
      join _inv_renumber m on m.id = j.invoice_id
      where e.invoice_visit_id = v.id
        and m.old_num <> m.new_num
        and e.job_label like (m.old_num || ' · %');
    end if;

    select coalesce(max(new_n), 1) into v_max from _inv_renumber;
  end if;

  perform setval('invoice_number_seq', greatest(v_max, 1), true);
end;
$$;

create or replace function next_invoice_number()
returns text
language plpgsql
volatile
set search_path = public
as $$
declare
  v_next integer;
begin
  perform pg_advisory_xact_lock(hashtext('cleanse_invoice_number_seq'));

  select coalesce(
    max(substring(i.invoice_number from '^CLN-(\d+)$')::integer),
    1
  ) + 1
  into v_next
  from invoices i
  where i.invoice_number ~ '^CLN-\d+$';

  perform setval('invoice_number_seq', greatest(v_next, 1), true);

  return 'CLN-' || case when v_next < 1000 then lpad(v_next::text, 3, '0') else v_next::text end;
end;
$$;
