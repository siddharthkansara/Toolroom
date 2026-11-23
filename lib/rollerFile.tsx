'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { supabase } from '@/lib/supabase';
import { SEL, DSEL, dt } from '@/lib/useOrders';
import { FCHIP, mname, sizeParty } from '@/lib/factories';
import { URGENCY } from '@/lib/urgency';
import { TOOL_LABEL, STOCK_ONLY_LABEL, type ToolType, type RollerMaster, type ToolingMaster, type HeaderMachine, type ToolLife, type InventoryStock,
  type OrderFull, type DeliveryFull, type InventoryTakedown, type InventoryRequest, type ShiftEntry } from '@/types/database';

// Owner dashboard: one search box for a roller size (or party). Picking one opens its "roller file": everything the app
// knows about that size + party. Read-only; it only reads tables the owner can already see.

type Roll = Pick<RollerMaster, 'id' | 'roller_size' | 'party_name' | 'factory_id' | 'customer_drg'>;
type Line = Pick<ShiftEntry, 'id' | 'work_date' | 'shift' | 'machine_id' | 'operator_id' | 'rollers_forged' | 'batch_no' | 'heat_no' | 'wire_size' | 'created_at'> & { weight_kg: number | null };
type FileData = {
  rate: { rollers_per_kg: number; set_at: string } | null; tooling: ToolingMaster[]; running: HeaderMachine[]; life: ToolLife[]; lines: Line[]; opName: Record<string, string>;
  used: Record<string, number>; stock: InventoryStock[]; locName: Record<string, string>; orders: OrderFull[]; dels: DeliveryFull[];
  offs: InventoryTakedown[]; reqs: InventoryRequest[] };

const n0 = (n: number) => Math.round(n).toLocaleString('en-IN');
const tn = (t: string) => TOOL_LABEL[t as ToolType] ?? STOCK_ONLY_LABEL[t] ?? (t.startsWith('OTHER:') ? t.slice(6) : t);
const dd = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
const istDay = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const lineOrder = (a: Line, b: Line) => b.work_date.localeCompare(a.work_date) || (b.shift === a.shift ? 0 : b.shift === 'NIGHT' ? 1 : -1) || b.created_at.localeCompare(a.created_at);
const dims = (k: ToolingMaster) => k.tool_type === 'DIE_TOP' ? (k.batta_code ? `Batta ${k.batta_code}` : '') : k.od_dim != null ? `OD ${k.od_dim}${k.tool_type === 'BOTTOM' || k.tool_type === 'FACING_PUNCH' ? '' : k.length_dim != null ? ` × L ${k.length_dim}` : ''}` : '';
const Tag = ({ f }: { f: string }) => <span className={`${FCHIP[f] ?? 'bg-slate-600'} text-white rounded-lg px-2 py-0.5 text-sm font-extrabold`}>{f}</span>;
const th = 'px-3 py-2 whitespace-nowrap font-semibold';
const td = 'px-3 py-2 border-t border-slate-800';
const OPEN_REQ = ['REQUESTED', 'APPROVED', 'IN_TRANSIT'] as const;

async function pageAll<T>(fetchPage: (a: number, b: number) => PromiseLike<{ data: unknown }>): Promise<T[]> {
  let all: T[] = [];
  for (let i = 0; i < 50000; i += 1000) { const { data } = await fetchPage(i, i + 999); const d = (data ?? []) as T[]; all = all.concat(d); if (d.length < 1000) break; }
  return all;
}
const chunks = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

// One folding section of the roller file
function Part({ title, note, open, children }: { title: string; note?: string; open?: boolean; children: ReactNode }) {
  return (<details open={open} className="rounded-xl border border-slate-700 bg-slate-900 group">
    <summary className="cursor-pointer list-none min-h-12 px-4 py-2 flex items-center gap-3 text-lg font-bold">
      <span>{title}</span>{note && <span className="text-sm font-normal text-slate-400">{note}</span>}<span className="ml-auto text-slate-400 group-open:rotate-180">▼</span></summary>
    <div className="px-4 pb-4 space-y-3">{children}</div></details>);
}
const Empty = ({ t }: { t: string }) => <p className="text-slate-500">{t}</p>;
const Stat = ({ label, v, sub }: { label: string; v: string; sub?: string }) => (
  <div className="rounded-lg bg-slate-800 px-4 py-3 min-w-[9rem]"><div className="text-sm text-slate-400">{label}</div><div className="text-2xl font-extrabold text-amber-300">{v}</div>{sub && <div className="text-xs text-slate-400">{sub}</div>}</div>);

export function RollerSearch({ fsel }: { fsel: string | null }) {
  const [rolls, setRolls] = useState<Roll[]>([]); const [q, setQ] = useState(''); const [pick, setPick] = useState<Roll | null>(null); const [all, setAll] = useState(false);
  const [data, setData] = useState<FileData | null>(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  useEffect(() => { pageAll<Roll>((a, b) => supabase.from('roller_master').select('id, roller_size, party_name, factory_id, customer_drg').range(a, b)).then(setRolls); }, []);

  const s = q.trim().toLowerCase();
  const scope = rolls.filter(r => all || !fsel || r.factory_id === fsel);
  const hits = s ? scope.filter(r => sizeParty(r).toLowerCase().includes(s)).sort((a, b) => sizeParty(a).localeCompare(sizeParty(b), undefined, { numeric: true }) || a.factory_id.localeCompare(b.factory_id)) : [];
  const same = pick ? rolls.filter(r => r.roller_size.toLowerCase() === pick.roller_size.toLowerCase() && (r.party_name ?? '').toLowerCase() === (pick.party_name ?? '').toLowerCase()) : [];
  const sameKey = same.map(r => r.id).sort().join(',');   // plain text, safe in the effect list

  useEffect(() => {
    if (!pick) { setData(null); return; }
    let on = true; setBusy(true); setErr('');
    (async () => {
      try {
        const rid = pick.id; const ids = sameKey.split(','); const facs = Array.from(new Set(same.map(r => r.factory_id)));
        const reqQ = supabase.from('inventory_requests').select('*').eq('roller_size', pick.roller_size).in('status', OPEN_REQ).order('requested_at', { ascending: false });
        const [rate, tooling, running, life, lines, ops, stock, locs, orders, offs, reqs] = await Promise.all([
          (supabase.rpc as unknown as (f: string, a: object) => Promise<{ data: unknown; error: { message: string } | null }>).call(supabase, 'roller_rate_history_of', { p_roller: rid }),
          supabase.from('tooling_master').select('*').eq('roller_id', rid),
          supabase.from('header_machines').select('*').eq('current_roller_id', rid),
          supabase.from('tool_life').select('*').eq('roller_id', rid),
          pageAll<Line>((a, b) => supabase.from('shift_entries_live').select('id, work_date, shift, machine_id, operator_id, rollers_forged, weight_kg, batch_no, heat_no, wire_size, created_at').eq('roller_id', rid).eq('status', 'RAN').range(a, b)),
          supabase.from('header_operators').select('id, name').eq('factory_id', pick.factory_id),
          supabase.from('inventory_stock').select('*').in('roller_id', ids),
          supabase.from('inventory_locations').select('id, name').in('factory_id', facs),
          supabase.from('tool_orders').select(SEL).eq('roller_id', rid).order('created_at', { ascending: false }).limit(80),
          supabase.from('inventory_takedowns').select('*').eq('roller_id', rid).order('taken_down_on', { ascending: false }).order('created_at', { ascending: false }).limit(10),
          pick.party_name ? reqQ.eq('party_name', pick.party_name) : reqQ.is('party_name', null)]);
        const bad = [tooling, running, life, ops, stock, locs, orders, offs, reqs].find(x => x.error);   /* rate is optional: a login that cannot read it just sees 'not set' */ if (bad?.error) throw new Error(bad.error.message);
        const ord = (orders.data ?? []) as unknown as OrderFull[];
        let dels: DeliveryFull[] = [];
        for (const c of chunks(ord.map(o => o.id), 60)) { const { data } = await supabase.from('deliveries').select(DSEL).in('order_id', c); dels = dels.concat((data ?? []) as unknown as DeliveryFull[]); }
        const used: Record<string, number> = {};   // tools recorded as used on the shift sheet, all time
        for (const c of chunks(lines.map(l => l.id), 150)) { const { data } = await supabase.from('shift_tools').select('tool_type, qty').in('entry_id', c); ((data ?? []) as unknown as { tool_type: string; qty: number }[]).forEach(x => { used[x.tool_type] = (used[x.tool_type] ?? 0) + x.qty; }); }
        if (!on) return;
        const rh = ((rate.error ? [] : rate.data ?? []) as unknown as { rollers_per_kg: number; set_at: string }[]).slice().sort((a, b) => b.set_at.localeCompare(a.set_at));
        setData({ rate: rh[0] ?? null, tooling: (tooling.data ?? []) as unknown as ToolingMaster[], running: (running.data ?? []) as unknown as HeaderMachine[],
          life: (life.data ?? []) as unknown as ToolLife[], lines: [...lines].sort(lineOrder), opName: Object.fromEntries(((ops.data ?? []) as unknown as { id: string; name: string }[]).map(o => [o.id, o.name])),
          used, stock: (stock.data ?? []) as unknown as InventoryStock[], locName: Object.fromEntries(((locs.data ?? []) as unknown as { id: string; name: string }[]).map(l => [l.id, l.name])),
          orders: ord, dels, offs: (offs.data ?? []) as unknown as InventoryTakedown[], reqs: (reqs.data ?? []) as unknown as InventoryRequest[] });
      } catch (e) { if (on) setErr(e instanceof Error ? e.message : String(e)); }
      if (on) setBusy(false);
    })();
    return () => { on = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pick?.id, sameKey]);

  return (<section className="rounded-2xl border-2 border-sky-700 bg-slate-900 p-4 space-y-3">
    <div className="flex gap-3 flex-wrap items-end">
      <label className="block flex-1 min-w-[16rem]"><span className="block text-sm font-semibold text-slate-300 mb-1">🔎 Search roller size or party</span>
        <input className="h-14 rounded-xl bg-slate-900 border-2 border-slate-700 px-3 text-xl w-full" placeholder="e.g. 31309 or texspin" value={q} onChange={e => { setQ(e.target.value); setPick(null); }}/></label>
      {fsel && <button onClick={() => setAll(!all)} className={`min-h-14 px-4 rounded-xl border-2 font-bold ${all ? 'border-amber-400 bg-amber-400/20' : 'border-slate-700 bg-slate-900'}`}>{all ? '✓ All factories' : `Only ${fsel} · show all factories`}</button>}
      {(q || pick) && <button onClick={() => { setQ(''); setPick(null); }} className="min-h-14 px-4 rounded-xl border-2 border-slate-700 bg-slate-900 font-bold">✖ Clear</button>}</div>

    {s && !pick && (hits.length ? <div className="flex gap-2 flex-wrap">{hits.slice(0, 30).map(r => <button key={r.id} onClick={() => setPick(r)} className="min-h-12 px-4 rounded-xl border-2 border-slate-700 bg-slate-800 text-left flex items-center gap-2"><Tag f={r.factory_id}/><span className="text-lg font-bold">{sizeParty(r)}</span></button>)}
      {hits.length > 30 && <span className="self-center text-slate-400">+ {hits.length - 30} more. Type more of the size to narrow it down.</span>}</div>
      : <p className="text-slate-400">No roller size or party matches “{q.trim()}”{fsel && !all ? ` in ${fsel}` : ''}.</p>)}

    {pick && <RollerFile r={pick} same={same} data={data} busy={busy} err={err}/>}
  </section>);
}

function RollerFile({ r, same, data, busy, err }: { r: Roll; same: Roll[]; data: FileData | null; busy: boolean; err: string }) {
  if (busy || !data) return <div className="space-y-2"><Head r={r}/>{err ? <p className="text-red-400 font-semibold">Could not load: {err}</p> : <p className="text-slate-400">Loading everything about this size…</p>}</div>;
  if (err) return <div className="space-y-2"><Head r={r}/><p className="text-red-400 font-semibold">Could not load: {err}</p></div>;
  const today = istDay(); const month = today.slice(0, 7); const fyStart = `${+today.slice(5, 7) >= 4 ? today.slice(0, 4) : +today.slice(0, 4) - 1}-04-01`;
  const L = data.lines; const sum = (ls: Line[]) => ls.reduce((a, l) => a + l.rollers_forged, 0); const kg = (ls: Line[]) => ls.reduce((a, l) => a + Number(l.weight_kg ?? 0), 0);
  const total = sum(L); const tMonth = sum(L.filter(l => l.work_date.startsWith(month))); const tFy = sum(L.filter(l => l.work_date >= fyStart));
  const byHead = Object.entries(L.reduce((a, l) => { a[l.machine_id] = (a[l.machine_id] ?? 0) + l.rollers_forged; return a; }, {} as Record<string, number>)).sort((a, b) => b[1] - a[1]);
  const onNow = data.life.filter(t => t.status === 'ON');
  const ended = data.life.filter(t => t.status !== 'ON');
  const lifeBy = ['DIE_TOP', 'BOTTOM'].map(tt => { const ts = ended.filter(t => t.tool_type === tt); const rs = ts.map(t => Number(t.rollers));
    return { tt, n: ts.length, avg: rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : 0, best: rs.length ? Math.max(...rs) : 0, worst: rs.length ? Math.min(...rs) : 0 }; });
  const facOf = new Map(same.map(x => [x.id, x.factory_id]));
  const stockBy = Object.entries(data.stock.reduce((a, x) => { const f = facOf.get(x.roller_id) ?? x.factory_id; (a[f] ??= []).push(x); return a; }, {} as Record<string, InventoryStock[]>))
    .sort(([a], [b]) => (a === r.factory_id ? -1 : b === r.factory_id ? 1 : a.localeCompare(b)));
  const queued = data.orders.filter(o => o.status === 'QUEUED'); const lathe = data.orders.filter(o => o.status === 'ON_LATHE');
  const ready = data.dels.filter(d => d.status === 'READY'); const recd = data.dels.filter(d => d.status === 'RECEIVED').sort((a, b) => (b.received_at ?? '').localeCompare(a.received_at ?? '')).slice(0, 5);
  const nm = (o: OrderFull) => (o.tooling ? TOOL_LABEL[o.tooling.tool_type] : o.custom_tool_name || 'Other tool');
  const rem = (o: OrderFull) => Math.max(0, o.quantity - (o.qty_made ?? 0));
  const last = L[0]; const first = L[L.length - 1];

  return (<div className="space-y-3">
    <Head r={r}/>
    <div className="flex gap-3 flex-wrap">
      <Stat label="Rollers forged this month" v={n0(tMonth)}/>
      <Stat label="This financial year" v={n0(tFy)} sub={`from 1 Apr ${fyStart.slice(0, 4)}`}/>
      <Stat label="All time" v={n0(total)} sub={L.length ? `${n0(kg(L))} kg · ${L.length} shift lines` : 'no shift lines yet'}/>
      <Stat label="Tools in stock" v={n0(data.stock.filter(x => facOf.get(x.roller_id) === r.factory_id).reduce((a, x) => a + x.qty, 0))} sub={`at ${r.factory_id}`}/>
      <Stat label="Tools to make at CNC" v={n0([...queued, ...lathe].reduce((a, o) => a + rem(o), 0))} sub={lathe.length ? 'one is on the lathe now' : `${queued.length} order lines waiting`}/></div>

    <Part title="Basics" open>
      <div className="grid sm:grid-cols-2 gap-x-6 gap-y-1 text-slate-300">
        <div>Rollers per kg: <b className="text-slate-100">{data.rate ? data.rate.rollers_per_kg : 'not set'}</b>{data.rate && <span className="text-slate-400 text-sm"> · set {dt(data.rate.set_at)}</span>}</div>
        <div>Customer drawing: <b className="text-slate-100">{r.customer_drg || '—'}</b></div>
        <div className="sm:col-span-2">Default tool sizes: {data.tooling.filter(k => dims(k)).map(k => `${TOOL_LABEL[k.tool_type]} ${dims(k)}`).join(' · ') || 'none recorded'}</div>
        {same.length > 1 && <div className="sm:col-span-2">Also used at: {same.filter(x => x.id !== r.id).map(x => x.factory_id).join(', ')}</div>}</div></Part>

    <Part title="Running now" note={data.running.length ? `on ${data.running.map(h => mname(h.id)).join(', ')}` : 'not running'} open>
      {!data.running.length ? <Empty t={`No header is running this size now${last ? `. Last forged ${dd(last.work_date)} (${last.shift === 'DAY' ? 'day' : 'night'} shift) on ${mname(last.machine_id)}.` : '.'}`}/>
        : <p className="text-slate-300">Running on <b className="text-slate-100">{data.running.map(h => mname(h.id)).join(', ')}</b>{last ? ` · last shift line ${dd(last.work_date)}, ${last.shift === 'DAY' ? 'day' : 'night'}` : ''}.</p>}
      {onNow.length > 0 && <div className="space-y-1">{onNow.map(t => <div key={t.id} className="text-sky-400">{tn(t.tool_type)} on {mname(t.machine_id)}{t.dim_key ? ` (${t.dim_key})` : ''}: {n0(Number(t.kg))} kg and {n0(Number(t.rollers))} rollers so far, put on {dd(t.mounted_on)}</div>)}</div>}</Part>

    <Part title="Rollers forged" note={`${n0(total)} all time`}>
      {!L.length ? <Empty t="No shift sheet lines for this size yet."/> : <>
        <p className="text-slate-300">First forged {dd(first.work_date)} · last forged {dd(last.work_date)}. By header: {byHead.map(([m, n]) => `${mname(m)} ${n0(n)}`).join(' · ')}</p>
        <div className="overflow-x-auto rounded-xl border border-slate-800"><table className="w-full min-w-[760px] text-left"><thead className="bg-slate-800 text-slate-300 text-sm"><tr>{['Date', 'Shift', 'Header', 'Operator', 'kg', 'Rollers', 'Batch', 'Heat', 'Wire'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{L.slice(0, 10).map(l => <tr key={l.id}><td className={td + ' whitespace-nowrap'}>{dd(l.work_date)}</td><td className={td}>{l.shift === 'DAY' ? 'Day' : 'Night'}</td><td className={td}>{mname(l.machine_id)}</td><td className={td}>{data.opName[l.operator_id ?? ''] ?? '—'}</td>
            <td className={td}>{l.weight_kg != null ? n0(Number(l.weight_kg)) : '—'}</td><td className={td + ' font-bold'}>{n0(l.rollers_forged)}</td><td className={td}>{l.batch_no ?? '—'}</td><td className={td}>{l.heat_no ?? '—'}</td><td className={td}>{l.wire_size ?? '—'}</td></tr>)}</tbody></table></div>
        {L.length > 10 && <p className="text-xs text-slate-500">Showing the last 10 of {L.length} lines. All of them are in Shifts → Production table.</p>}</>}</Part>

    <Part title="Tools in stock" note={stockBy.length ? stockBy.map(([f, xs]) => `${f} ${n0(xs.reduce((a, x) => a + x.qty, 0))}`).join(' · ') : 'none'}>
      {!stockBy.length ? <Empty t="Nothing in stock for this size and party, at any factory."/> : stockBy.map(([f, xs]) => (
        <div key={f} className="space-y-1"><div className="flex items-center gap-2"><Tag f={f}/>{f !== r.factory_id && <span className="text-sm text-slate-400">another factory</span>}</div>
          <div className="overflow-x-auto rounded-xl border border-slate-800"><table className="w-full min-w-[560px] text-left"><thead className="bg-slate-800 text-slate-300 text-sm"><tr>{['Tool', 'Size', 'Condition', 'Location', 'Pcs'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{[...xs].sort((a, b) => a.tool_type.localeCompare(b.tool_type) || a.dim_key.localeCompare(b.dim_key)).map((x, i) => <tr key={i}><td className={td + ' font-bold'}>{tn(x.tool_type)}</td><td className={td}>{x.dim_key || '—'}</td><td className={td}>{x.state === 'HARD' ? 'Hard' : 'Soft'}</td>
              <td className={td}>{x.location_id ? data.locName[x.location_id] ?? 'Location' : 'Not placed'}</td><td className={td + ' font-extrabold'}>{n0(x.qty)}</td></tr>)}</tbody></table></div></div>))}</Part>

    <Part title="CNC and lathe" note={`${queued.length} waiting · ${lathe.length} on lathe · ${ready.length} at CNC`}>
      {!queued.length && !lathe.length && !ready.length && !recd.length ? <Empty t="No tool orders for this size."/> : <div className="space-y-2">
        {lathe.map(o => <div key={o.id} className="rounded-lg bg-blue-600/20 border border-blue-600 px-3 py-2"><b>⚙ On the lathe now:</b> {nm(o)} · {n0(rem(o))} pcs{o.started_lathe_at ? ` · started ${dt(o.started_lathe_at)}` : ''}</div>)}
        {queued.map(o => <div key={o.id} className="flex items-center gap-2 flex-wrap text-slate-300"><span className={`${URGENCY[o.priority].chip} rounded-md px-2 py-0.5 text-sm font-bold`}>{URGENCY[o.priority].short}</span><b className="text-slate-100">{nm(o)}</b> · {n0(rem(o))} of {n0(o.quantity)} pcs to make · {mname(o.machine_id)} · ordered {dt(o.created_at)}</div>)}
        {ready.map(d => <div key={d.id} className="text-slate-300"><span className="bg-slate-700 text-slate-100 rounded-md px-2 py-0.5 text-sm font-bold mr-2">At CNC</span>{d.ord ? nm(d.ord) : 'Tool'} · {n0(d.qty_made)} pcs made {dt(d.made_at)}, not yet received</div>)}
        {recd.length > 0 && <div className="text-sm text-slate-400">Recently received: {recd.map(d => `${d.ord ? nm(d.ord) : 'Tool'} ${n0(d.qty_received ?? d.qty_made)} pcs (${d.received_at ? dt(d.received_at) : ''})`).join(' · ')}</div>}</div>}</Part>

    <Part title="Tool life" note={lifeBy.filter(x => x.n).map(x => `${tn(x.tt)} ≈ ${n0(x.avg)} rollers each`).join(' · ') || 'no finished tools yet'}>
      <div className="flex gap-3 flex-wrap">{lifeBy.map(x => <Stat key={x.tt} label={`${tn(x.tt)}: rollers per tool`} v={x.n ? n0(x.avg) : '—'} sub={x.n ? `${x.n} finished · best ${n0(x.best)} · worst ${n0(x.worst)}` : 'no finished tools yet'}/>)}</div>
      {total > 0 && Object.keys(data.used).length > 0 && <p className="text-slate-300">Tools used per 10,000 rollers (all time): {Object.entries(data.used).map(([k, qn]) => `${tn(k)} ${(qn / total * 10000).toFixed(1)}`).join(' · ')}</p>}
      <p className="text-xs text-slate-500">Rollers per tool counts tools that are finished (worn out or taken off), from the shift sheet tool cards. Full detail: Shifts → Tool life.</p></Part>

    <Part title="Off machine history" note={data.offs.length ? `last ${dd(data.offs[0].taken_down_on)}` : 'none'}>
      {!data.offs.length ? <Empty t="No Off machine records for this size."/> : <div className="space-y-1">{data.offs.map(o => <div key={o.id} className="text-slate-300">{dd(o.taken_down_on)}{o.machine_id ? ` · ${mname(o.machine_id)}` : ''}{o.wire_size ? ` · Wire ${o.wire_size}` : ''}{o.last_batta ? ` · Last batta ${o.last_batta}` : ''}{o.extra_batta ? ` + ${o.extra_batta}` : ''}{o.entry_id ? ' · from shift sheet' : ''}{o.note && !o.entry_id ? ` · ${o.note}` : ''}</div>)}</div>}</Part>

    <Part title="Requests between factories" note={data.reqs.length ? `${data.reqs.length} open` : 'none open'}>
      {!data.reqs.length ? <Empty t="No open stock requests for this size."/> : <div className="space-y-1">{data.reqs.map(x => <div key={x.id} className="text-slate-300">{x.requester_factory} asked {x.source_factory} for {n0(x.qty_requested)} {tn(x.tool_type)} ({x.state === 'HARD' ? 'hard' : 'soft'}{x.dim_key ? `, ${x.dim_key}` : ''}) · <b className="text-slate-100">{x.status === 'IN_TRANSIT' ? 'on the way' : x.status === 'APPROVED' ? 'approved' : 'waiting for an answer'}</b> · {dt(x.requested_at)}</div>)}</div>}</Part>
  </div>);
}

function Head({ r }: { r: Roll }) {
  return <div className="flex items-center gap-3 flex-wrap"><Tag f={r.factory_id}/><span className="text-2xl font-extrabold">{r.roller_size}</span>{r.party_name && <span className="text-xl text-slate-300">· {r.party_name}</span>}</div>;
}
