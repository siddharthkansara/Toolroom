-- 51_headers_report_no_sunday.sql
-- Dashboard -> Shift sheet reports -> Headers: Sunday lines are left out (Sundays are off, migration 50), so old
-- Sunday "Not running" shifts no longer pull utilisation down. Same as the Production table and Header utilisation
-- tab, which leave Sundays out in the app (SHIFT_OFF_DAYS in lib/factories.tsx).
-- Needs 25 first. Same arguments and columns as 25's report_headers, so no drop is needed.
-- To count Sundays again later: run 25's report_headers again (or this file without the isodow line).

create or replace function report_headers(p_from date, p_to date, p_factory text default null)
returns table (factory_id text, machine_id text, rollers bigint, ran_shifts bigint, idle_shifts bigint, capacity integer)
language sql stable as $$
  select e.factory_id, e.machine_id,
         coalesce(sum(e.rollers_forged) filter (where e.status = 'RAN'), 0)::bigint,
         (count(distinct (e.work_date, e.shift)) filter (where e.status = 'RAN'))::bigint,
         (count(distinct (e.work_date, e.shift)) filter (where e.status = 'NOT_RUNNING'))::bigint,
         max(h.daily_capacity)
    from shift_entries e
    left join header_machines h on h.id = e.machine_id
   where e.deleted_at is null and e.work_date >= p_from and e.work_date < p_to and (p_factory is null or e.factory_id = p_factory)
     and extract(isodow from e.work_date) <> 7                                   -- Sundays are off
   group by e.factory_id, e.machine_id
   order by e.factory_id, e.machine_id;
$$;
revoke all on function report_headers(date, date, text) from public, anon;
grant execute on function report_headers(date, date, text) to authenticated;

-- check: December without Sundays. "Not running" should be lower than before for headers that had Sunday stops.
-- select * from report_headers('2026-12-01', '2027-01-01', null);
