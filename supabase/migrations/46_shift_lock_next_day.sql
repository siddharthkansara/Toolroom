-- 46_shift_lock_next_day.sql
-- Shift sheet lock moved later. Both shifts of a date stay open until 11:59 pm IST on the NEXT day:
--   Day shift of 3 Dec   -> open from 7:30 am 3 Dec until 11:59 pm 4 Dec (the same day and the whole next day).
--   Night shift of 3 Dec -> open from 7:30 pm 3 Dec until 11:59 pm 4 Dec (the whole next day, when it is filled).
-- Before: day shift closed 7:30 pm the same day, night shift 11:49 am the next morning.
-- Needs 22 first. Same arguments as 22's shift_window, so no drop is needed. Every save, edit, delete and
-- "Mark sheet complete" calls shift_check_open -> shift_window, so this one change moves the lock everywhere.
-- The owner can still edit after the lock, as before. The start times (7:30 am / 7:30 pm) are unchanged.

update shift_settings set day_deadline = '23:59:59', night_deadline = '23:59:59' where id = 1;

create or replace function shift_window(p_date date, p_shift text, out starts timestamptz, out deadline timestamptz)
language plpgsql stable as $$
declare s shift_settings;
begin
  select * into s from shift_settings where id = 1;
  if p_shift = 'DAY' then
    starts := ((p_date + s.day_start)::timestamp) at time zone 'Asia/Kolkata';
    deadline := (((p_date + 1) + s.day_deadline)::timestamp) at time zone 'Asia/Kolkata';      -- next day
  else
    starts := ((p_date + s.night_start)::timestamp) at time zone 'Asia/Kolkata';
    deadline := (((p_date + 1) + s.night_deadline)::timestamp) at time zone 'Asia/Kolkata';    -- next day
  end if;
end $$;

-- Check (should show both deadlines as tomorrow 11:59 pm for today's date):
-- select 'DAY' as shift, deadline at time zone 'Asia/Kolkata' from shift_window(current_date, 'DAY')
-- union all select 'NIGHT', deadline at time zone 'Asia/Kolkata' from shift_window(current_date, 'NIGHT');
