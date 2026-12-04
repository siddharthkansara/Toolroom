-- 47_roller_size_delete.sql
-- Owner only: delete a roller size (roller_master row) from the Rollers per kg screen, but ONLY when nothing uses it yet.
-- Used means any of: a tool order, stock (inventory moves), an open stock request, a shift sheet line, an Off machine
-- record, tool life (machine_tools), a production run, monthly production, or a header showing it as running now.
-- If it is used, nothing is deleted and the message says where. If not, its rollers per kg history and its tool
-- dimensions (tooling_master) are deleted with it, all in one go.
-- New function only; nothing else changes. Needs 42 (party names) first.

create or replace function roller_size_delete(p_roller uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r roller_master; v_used text[] := '{}';
begin
  if auth.uid() is null or my_role() is distinct from 'owner' then raise exception 'Only the owner can delete a roller size'; end if;
  select * into r from roller_master where id = p_roller;
  if not found then raise exception 'This roller size is not in the list any more. Refresh the page.'; end if;

  if exists (select 1 from tool_orders where roller_id = p_roller
             or tooling_id in (select id from tooling_master where roller_id = p_roller)) then v_used := v_used || 'tool orders'; end if;
  if exists (select 1 from inventory_moves where roller_id = p_roller) then v_used := v_used || 'stock'; end if;
  if exists (select 1 from inventory_requests where roller_size = r.roller_size and coalesce(party_name, '') = coalesce(r.party_name, '')
             and r.factory_id in (source_factory, requester_factory) and status in ('REQUESTED', 'APPROVED', 'IN_TRANSIT')) then v_used := v_used || 'open stock requests'; end if;
  if exists (select 1 from shift_entries where roller_id = p_roller) then v_used := v_used || 'shift sheet lines'; end if;
  if exists (select 1 from inventory_takedowns where roller_id = p_roller) then v_used := v_used || 'Off machine records'; end if;
  if exists (select 1 from machine_tools where roller_id = p_roller) then v_used := v_used || 'tool life'; end if;
  if exists (select 1 from production_runs where roller_id = p_roller) then v_used := v_used || 'production runs'; end if;
  if exists (select 1 from monthly_production where roller_id = p_roller) then v_used := v_used || 'monthly production'; end if;
  if exists (select 1 from header_machines where current_roller_id = p_roller) then v_used := v_used || 'a header running it now'; end if;

  if array_length(v_used, 1) > 0 then
    raise exception '% · % is already used in %, so it cannot be deleted. You can still edit its name or party.',
      r.roller_size, coalesce(r.party_name, 'no party'), array_to_string(v_used, ', ');
  end if;

  delete from roller_rate_history where roller_id = p_roller;
  delete from tooling_master where roller_id = p_roller;
  delete from roller_master where id = p_roller;
end $$;
revoke all on function roller_size_delete(uuid) from public, anon;
grant execute on function roller_size_delete(uuid) to authenticated;

-- Check (should list the function once):
-- select proname, pg_get_function_identity_arguments(oid) from pg_proc where proname = 'roller_size_delete';
