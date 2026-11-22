-- 44_wire_size_auto_off_machine.sql
-- Shift sheet Phase 2:
--  1. Each shift line can hold the WIRE SIZE.
--  2. When a header starts a different roller size, the "Off machine" record (inventory_takedowns) for the size
--     that came off is saved automatically: header, date, size, its wire size and the last batta running.
-- Needs 18 (inventory_takedowns), 29 (shift_entries_live), 40 and 41 (machine_tools, shift_entry_save) first.
--
-- shift_entry_save (migration 41) is NOT changed. The app now saves a RAN line through shift_line_save, which calls
-- shift_entry_save and then stores the wire size and the automatic Off machine record in the same transaction.
-- shift_entry_delete is replaced (same arguments) so deleting a line also removes the record it created.
-- The manual Off machine form keeps working as before.

-- 1. Wire size on a shift line
alter table shift_entries add column if not exists wire_size text;
create or replace view shift_entries_live with (security_invoker = true) as select * from shift_entries where deleted_at is null;

-- 2. An Off machine record made by the shift sheet remembers the line that made it (so edit/delete can undo it)
alter table inventory_takedowns add column if not exists entry_id uuid references shift_entries(id);
create index if not exists inv_td_entry on inventory_takedowns (entry_id) where entry_id is not null;

-- 3. The size before this line on the same header came off: record it (or remove an old automatic record)
create or replace function shift_auto_takedown(p_entry uuid) returns void
language plpgsql security definer set search_path = public as $$
declare e shift_entries; p shift_entries; v_batta text;
begin
  delete from inventory_takedowns where entry_id = p_entry;          -- worked out again on every save
  select * into e from shift_entries where id = p_entry;
  if e.id is null or e.deleted_at is not null or e.status <> 'RAN' or e.roller_id is null then return; end if;
  select * into p from shift_entries x                                -- the header's line just before this one
   where x.factory_id = e.factory_id and x.machine_id = e.machine_id and x.deleted_at is null and x.status = 'RAN'
     and x.id <> e.id and x.roller_id is not null
     and (x.work_date, case x.shift when 'DAY' then 0 else 1 end, x.created_at)
       < (e.work_date, case e.shift when 'DAY' then 0 else 1 end, e.created_at)
   order by x.work_date desc, case x.shift when 'DAY' then 0 else 1 end desc, x.created_at desc
   limit 1;
  if p.id is null or p.roller_id = e.roller_id then return; end if;   -- same size continues: nothing came off
  select nullif(trim(regexp_replace(t.dim_key, '^Batta\s*', '')), '') into v_batta   -- the last Die Top of that size on this header
    from machine_tools t
   where t.machine_id = e.machine_id and t.roller_id = p.roller_id and t.tool_type = 'DIE_TOP'
   order by t.created_at desc limit 1;
  insert into inventory_takedowns (factory_id, roller_id, machine_id, taken_down_on, wire_size, last_batta, note, entry_id)
  values (e.factory_id, p.roller_id, e.machine_id, e.work_date, p.wire_size, v_batta,
          'Recorded by the shift sheet: the header started another size', e.id);
end $$;
revoke all on function shift_auto_takedown(uuid) from public, anon, authenticated;

-- 4. Save a line that RAN: the normal save, then the wire size and the automatic Off machine record
create or replace function shift_line_save(
  p_id uuid, p_factory text, p_date date, p_shift text, p_machine text,
  p_roller uuid, p_operator uuid, p_tools jsonb, p_note text,
  p_weight numeric, p_batch text, p_heat text, p_picks jsonb, p_toolrows jsonb, p_wire text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare res jsonb; v_id uuid; v_wire text := nullif(trim(p_wire), '');
begin
  if v_wire is not null and length(v_wire) > 40 then raise exception 'Wire size can be at most 40 characters'; end if;
  res := shift_entry_save(p_id, p_factory, p_date, p_shift, p_machine, 'RAN', p_roller, p_operator, null, p_tools, p_note,
                          p_weight, p_batch, p_heat, p_picks, p_toolrows);   -- checks sign-in, factory and the shift window
  v_id := (res->>'id')::uuid;
  update shift_entries set wire_size = v_wire where id = v_id;
  perform shift_auto_takedown(v_id);
  return res;
end $$;
revoke all on function shift_line_save(uuid, text, date, text, text, uuid, uuid, jsonb, text, numeric, text, text, jsonb, jsonb, text) from public, anon;
grant execute on function shift_line_save(uuid, text, date, text, text, uuid, uuid, jsonb, text, numeric, text, text, jsonb, jsonb, text) to authenticated;

-- 5. Deleting a line also removes the Off machine record it made (replaces 41's version; same arguments)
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
end $$;

notify pgrst, 'reload schema';

-- Check after running (should list the new column and function):
-- select column_name from information_schema.columns where table_name = 'shift_entries_live' and column_name = 'wire_size';
-- select proname from pg_proc where proname in ('shift_line_save', 'shift_auto_takedown');
