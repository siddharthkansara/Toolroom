-- 50_sunday_off.sql
-- Sundays are off on the shift sheet (temporary). A shift whose date is a Sunday (the Day shift of Sunday and the
-- Night shift that starts Sunday evening) cannot be saved, edited, deleted or marked complete, by anyone, owner too.
-- Utilisation and the other reports only count shifts that have entries, so with no Sunday entries Sundays
-- drop out of every figure by themselves.
-- Every save, edit, delete and "Mark sheet complete" already calls shift_check_open, so this one change covers all of them.
-- Needs 22 and 46 first. Same arguments as 22's shift_check_open, so no drop is needed.
--
-- To switch Sundays back on later: run this file again with the "Sunday is off" line removed.
-- In the app, set SHIFT_OFF_DAYS = [] in lib/factories.tsx.

create or replace function shift_check_open(p_date date, p_shift text) returns void
language plpgsql stable as $$
declare w record;
begin
  if extract(isodow from p_date) = 7 then raise exception 'Sunday is off. There is no shift sheet for Sundays.'; end if;   -- Sunday is off
  select * into w from shift_window(p_date, p_shift);
  if now() < w.starts then raise exception 'That shift has not started yet'; end if;
  if now() > w.deadline and my_role() is distinct from 'owner' then
    raise exception 'This shift is locked (entry closed %). Ask the owner to correct it.', to_char(w.deadline at time zone 'Asia/Kolkata', 'DD Mon HH12:MI AM');
  end if;
end $$;

-- check 1: should say "Sunday is off" (20 Dec 2026 is a Sunday). Run it alone; it is meant to fail.
-- select shift_check_open('2026-12-20', 'DAY');

-- check 2: Sunday lines already in the database (test data). These still show in reports until removed.
-- select factory_id, work_date, shift, count(*) from shift_entries
--  where deleted_at is null and extract(isodow from work_date) = 7 group by 1, 2, 3 order by 2;
