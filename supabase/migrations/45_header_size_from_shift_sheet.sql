-- 45_header_size_from_shift_sheet.sql
-- Shift sheet Phase 3: the roller size "running on a header" (header_machines.current_roller_id) now comes from the
-- shift sheet: the size of the header's latest line that RAN. Ordering a tool no longer changes it (app change).
-- Needs 44 first (it replaces 44's shift_line_save and shift_entry_delete; same arguments, so no drop needed).
-- A header with no shift line yet keeps the size it has today.

-- The header's running size = the size of its latest RAN line (left as it is when there is none)
create or replace function shift_header_size(p_machine text) returns void
language plpgsql security definer set search_path = public as $$
declare v_roller uuid;
begin
  select x.roller_id into v_roller from shift_entries x
   where x.machine_id = p_machine and x.deleted_at is null and x.status = 'RAN' and x.roller_id is not null
   order by x.work_date desc, case x.shift when 'DAY' then 0 else 1 end desc, x.created_at desc
   limit 1;
  if v_roller is not null then
    update header_machines set current_roller_id = v_roller where id = p_machine and current_roller_id is distinct from v_roller;
  end if;
end $$;
revoke all on function shift_header_size(text) from public, anon, authenticated;

-- Save a line that RAN (replaces 44's version): + the header's running size
create or replace function shift_line_save(
  p_id uuid, p_factory text, p_date date, p_shift text, p_machine text,
  p_roller uuid, p_operator uuid, p_tools jsonb, p_note text,
  p_weight numeric, p_batch text, p_heat text, p_picks jsonb, p_toolrows jsonb, p_wire text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare res jsonb; v_id uuid; v_old text; v_wire text := nullif(trim(p_wire), '');
begin
  if v_wire is not null and length(v_wire) > 40 then raise exception 'Wire size can be at most 40 characters'; end if;
  if p_id is not null then select machine_id into v_old from shift_entries where id = p_id; end if;   -- an edit may move the line to another header
  res := shift_entry_save(p_id, p_factory, p_date, p_shift, p_machine, 'RAN', p_roller, p_operator, null, p_tools, p_note,
                          p_weight, p_batch, p_heat, p_picks, p_toolrows);   -- checks sign-in, factory and the shift window
  v_id := (res->>'id')::uuid;
  update shift_entries set wire_size = v_wire where id = v_id;
  perform shift_auto_takedown(v_id);
  perform shift_header_size(p_machine);
  if v_old is not null and v_old <> p_machine then perform shift_header_size(v_old); end if;
  return res;
end $$;
revoke all on function shift_line_save(uuid, text, date, text, text, uuid, uuid, jsonb, text, numeric, text, text, jsonb, jsonb, text) from public, anon;
grant execute on function shift_line_save(uuid, text, date, text, text, uuid, uuid, jsonb, text, numeric, text, text, jsonb, jsonb, text) to authenticated;

-- Deleting a line (replaces 44's version): + the header goes back to the size of its line before
create or replace function shift_entry_delete(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare e shift_entries;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select * into e from shift_entries where id = p_id for update;
  if not found then raise exception 'Entry not found'; end if;
  if e.deleted_at is not null then return; end if;
  if not can_write(e.factory_id) then raise exception 'You cannot change data for %', e.factory_id; end if;
  perform shift_check_open(e.work_date, e.shift);
  perform shift_tools_undo(p_id);   -- tool records of this line are rolled back (only the latest line of a machine may be deleted)
  perform shift_return_stock(p_id, 'Entry deleted');
  delete from inventory_takedowns where entry_id = p_id;
  update shift_entries set deleted_at = now(), deleted_by = auth.uid() where id = p_id;
  perform shift_header_size(e.machine_id);
end $$;

-- Bring every header in line with its shift sheet once, now
do $$ declare m record; begin
  for m in select id from header_machines loop perform shift_header_size(m.id); end loop;
end $$;

notify pgrst, 'reload schema';

-- Check after running: each header next to the size of its latest RAN line (the two size columns should match
-- wherever a header has shift lines):
-- select h.id, (select roller_size from roller_master where id = h.current_roller_id) as running_now,
--        (select r.roller_size from shift_entries x join roller_master r on r.id = x.roller_id
--          where x.machine_id = h.id and x.deleted_at is null and x.status = 'RAN'
--          order by x.work_date desc, case x.shift when 'DAY' then 0 else 1 end desc, x.created_at desc limit 1) as last_shift_line
--   from header_machines h order by h.id;
