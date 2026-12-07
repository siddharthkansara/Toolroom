'use client';
import { RollerSearch } from '@/lib/rollerFile';
import { useCallback, useEffect, useState } from 'react';
import { Minus, Plus, X } from 'lucide-react';
import { supabase, rpc } from '@/lib/supabase';
import { Guard, useAuth } from '@/lib/auth';
import { FACTORIES, mname as mcode, machineId, rollerLabel, sizeParty } from '@/lib/factories';
import { URGENCY } from '@/lib/urgency';
import { groupByRoller, RollerAccordion } from '@/lib/rollerGroups';
import { useOrders, chime, dt, SEL, gkey, uuid } from '@/lib/useOrders';
import { TOOL_LABEL, type HeaderMachine, type ProductionRun, type RollerMaster, type ToolingMaster, type ToolType, type Priority, type OrderFull, type DeliveryFull, type Delivery, type CheckItem } from '@/types/database';
import { InventoryTab } from '@/lib/inventory';
import { checkDone, orderTool } from '@/lib/dimCheck';
import { CheckLines } from '@/lib/checkView';
import { StockReminder, RequestBanner } from '@/lib/stockReminder';
import { ShiftSheet } from '@/lib/shiftSheet';
import { ToolPlanner } from '@/lib/planner';
import { Err, enterTo, ring, useFormErrors } from '@/lib/formErrors';

type Rec = { code: string; od: string; len: string; od2: string; step: string };
type Other = { name: string; dims: string; qty: number; note: string };
const STD: ToolType[] = ['DIE_TOP', 'BOTTOM', 'FACING_PUNCH', 'SHORT_PIN'];
// Detail boxes per tool: each inner array is one line
const LAYOUT: Record<string, [keyof Rec, string][][]> = {
  DIE_TOP: [[['code', 'Batta no.']]],
  BOTTOM: [[['od', 'OD']]], FACING_PUNCH: [[['od', 'OD']]], SHORT_PIN: [] };   // Bottom and Forging Punch: OD only (migration 43)
const PRIO_TXT: Record<Priority, [string, string]> = { BUFFER_NEXT_SHIFT: ['🟡 Normal', 'Next morning, buffer stock'], URGENT: ['🟠 Urgent', 'Needed today'], URGENT_MACHINE_DOWN: ['🔴 Breakdown', 'Machine / line is down'] };
const PRIO_ON: Record<Priority, string> = { BUFFER_NEXT_SHIFT: 'border-slate-400 bg-slate-500/20', URGENT: 'border-amber-500 bg-amber-400/20', URGENT_MACHINE_DOWN: 'border-red-500 bg-red-600/30' };
const ST: Record<string, string> = { QUEUED: 'Queued', ON_LATHE: 'On lathe', IN_TRANSIT: 'Ready to dispatch', RECEIVED: 'Received', HEAT_TREAT: 'Heat treat', READY: 'Ready', CLOSED: 'Closed' };
const ist0 = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d) - 330 * 60000).toISOString();   // midnight IST
  const MON = ['April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December', 'January', 'February', 'March'];
const ACTIVE = ['QUEUED', 'ON_LATHE'];
const COLS = [['QUEUED', 'Queued', 'border-slate-500'], ['ON_LATHE', 'On lathe (10 km)', 'border-blue-500'],
  ['READY', 'Ready to Dispatch', 'border-amber-500'], ['RECEIVED', 'Received (last 7 days)', 'border-green-500']] as const;
const num = (s?: string) => (s ? parseFloat(s) : null);
const actKey = (ids: string[]) => (ids.length > 1 ? 'act:group' : `act:${ids[0]}`);   // where a Delete / Close / Make Urgent error is shown
const big = 'rounded-2xl border-2 text-2xl font-bold p-4 transition-colors';
const on = 'border-amber-400 bg-amber-400/20', off = 'border-slate-700 bg-slate-900';
const mainOn = 'tab-on';   /* main tabs: solid fill, so they stand apart from choices inside a tab (app/globals.css) */
const inp = 'h-14 rounded-xl bg-slate-900 border-2 border-slate-700 px-3 text-xl w-full';
const Lbl = ({ t, children }: { t: string; children: React.ReactNode }) => (<label className="block"><span className="block text-sm font-semibold text-slate-300 mb-1">{t}</span>{children}</label>);
const tname = (o: OrderFull) => (o.tooling ? `${TOOL_LABEL[o.tooling.tool_type]} ${o.batta_code ?? ''}` : o.custom_tool_name || 'Other tool');
const dims = (o: OrderFull) => { const k = orderTool(o); return k ? det(k) : o.custom_dimensions ?? ''; };
const stOf = (o: OrderFull) => o.status === 'CLOSED' ? ((o.qty_made ?? 0) >= o.quantity ? 'Completed' : `Closed (${o.qty_made ?? 0} of ${o.quantity})`)
  : o.status === 'QUEUED' && (o.qty_made ?? 0) > 0 ? 'Partly made' : ST[o.status];
const det = (k: ToolingMaster) => k.tool_type === 'DIE_TOP' ? (k.batta_code ? `Batta ${k.batta_code}` : '')
  : k.tool_type === 'BOTTOM' || k.tool_type === 'FACING_PUNCH' ? `OD ${k.od_dim ?? '—'}` : '';
const Stepper = ({ n, set }: { n: number; set: (v: number) => void }) => (<div className="flex items-center gap-2">
  <button aria-label="Less" onClick={() => set(n <= 1 ? 0 : n - 1)} className="w-16 rounded-xl bg-slate-800"><Minus className="mx-auto"/></button>
  <span className="text-4xl font-bold w-14 text-center">{n}</span>
  <button aria-label="More" onClick={() => set(n === 0 ? 5 : n + 1)} className="w-16 rounded-xl bg-slate-800"><Plus className="mx-auto"/></button></div>);

function Kiosk() {
  const [tab, setTab] = useState<'new' | 'track' | 'all' | 'stock' | 'sheet' | 'plan' | 'roller'>('new');

  const [invStart, setInvStart] = useState<'stock' | 'req'>('stock');

  const [machines, setMachines] = useState<HeaderMachine[]>([]);
  const [rollers, setRollers] = useState<RollerMaster[]>([]);
  const [runs, setRuns] = useState<ProductionRun[]>([]);
  const [tools, setTools] = useState<ToolingMaster[]>([]);
  const [mid, setMid] = useState<string | null>(null);
  const [rid, setRid] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [form, setForm] = useState(false);
  const [fname, setFname] = useState(''); const [drg, setDrg] = useState(''); const [party, setParty] = useState('');
  const [tf, setTf] = useState<Record<string, Rec>>({});
  const [rq, setRq] = useState<number | null>(null);
  const [qtys, setQtys] = useState<Partial<Record<ToolType, number>>>({});
  const [notes, setNotes] = useState<Partial<Record<ToolType, string>>>({});
  const [others, setOthers] = useState<Other[]>([]);
  const [prio, setPrio] = useState<Priority | null>(null);
  const [filter, setFilter] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false); const [mname, setMname] = useState('');
  const [sq, setSq] = useState(''); const [year, setYear] = useState<OrderFull[]>([]); const [open, setOpen] = useState<string | null>(null); const [view, setView] = useState<string | null>(null); const [openG, setOpenG] = useState<Record<string, boolean>>({}); const [recv, setRecv] = useState<{ id: string; qty: number } | null>(null);
    const [rchk, setRchk] = useState<{ items: CheckItem[]; match: boolean | null; note: string }>({ items: [], match: null, note: '' });
  const { role, factory: myFactory } = useAuth();
  const [ofac, setOfac] = useState<string>('NIC');   // owner can switch factory; toolroom users are fixed to theirs
  const factory = role === 'owner' ? ofac : myFactory ?? '';
  const all = useOrders(); const reload = all.reload;
  const fe = useFormErrors();   // messages shown next to the box or button they belong to
  const orders = all.orders.filter(o => o.factory_id === factory);
  const deliveries = all.deliveries.filter(d => d.ord?.factory_id === factory);

  const load = useCallback(async () => {
    const [m, r, p, t] = await Promise.all([supabase.from('header_machines').select('*').eq('factory_id', factory).order('id'),
      supabase.from('roller_master').select('*').eq('factory_id', factory).order('roller_size'),
      supabase.from('production_runs').select('*').eq('status', 'ACTIVE'), supabase.from('tooling_master').select('*')]);
    setMachines(m.data ?? []); setRollers(r.data ?? []); setRuns(p.data ?? []); setTools(t.data ?? []);
  }, [factory]);
  useEffect(() => { load(); }, [load]);

  const roller = rollers.find(r => r.id === rid);
  const has = (t: ToolType) => tools.find(x => x.roller_id === rid && x.tool_type === t);
  const qq = q.trim().toLowerCase();
  const shown = rollers.filter(r => sizeParty(r).toLowerCase().includes(qq)).sort((a, b) => sizeParty(a).localeCompare(sizeParty(b), undefined, { numeric: true }));
  const canNew = !!qq;   // the same size can be added again for another party (migration 42)
  const sameSize = (sz: string) => rollers.filter(r => r.id !== rid && r.roller_size.toLowerCase() === sz.trim().toLowerCase()).map(r => r.party_name || 'no party name');
  const mine = orders.filter(o => o.machine_id === mid && Date.now() - +new Date(o.created_at) < 7 * 864e5);
  const pending = (t: ToolType) => mine.filter(o => ACTIVE.includes(o.status) && o.tooling?.tool_type === t && o.roller_id === rid).reduce((a, o) => a + o.quantity - (o.qty_made ?? 0), 0);
  const picked = STD.filter(t => (qtys[t] ?? 0) > 0), otherPicked = others.filter(o => o.qty > 0);
  const lines = picked.length + otherPicked.length;
  
  const nowIST = new Date(Date.now() + 330 * 60000);
const fy0 = nowIST.getUTCMonth() >= 3 ? nowIST.getUTCFullYear() : nowIST.getUTCFullYear() - 1;   // current financial year
const [fy, setFy] = useState(fy0);
const [per, setPer] = useState<string>(String((nowIST.getUTCMonth() + 9) % 12));   // '0'..'11' = Apr..Mar, 'y' = whole year, 'c' = custom dates
const [dFrom, setDFrom] = useState(''); const [dTo, setDTo] = useState('');
const [dels, setDels] = useState<Record<string, Delivery[]>>({});
let pStart = '', pEnd = '';
if (per === 'y') { pStart = ist0(fy, 3, 1); pEnd = ist0(fy + 1, 3, 1); }
else if (per === 'c') { if (dFrom && dTo && dFrom <= dTo) { const [a, b, c] = dFrom.split('-').map(Number), [x, y, z] = dTo.split('-').map(Number); pStart = ist0(a, b - 1, c); pEnd = ist0(x, y - 1, z + 1); } }
else { const i = +per, cm = (i + 3) % 12, cy = i < 9 ? fy : fy + 1; pStart = ist0(cy, cm, 1); pEnd = ist0(cy, cm + 1, 1); }

  useEffect(() => {
  if (tab !== 'all') return;
  if (!pStart) { setYear(p => (p.length ? [] : p)); setDels(p => (Object.keys(p).length ? {} : p)); return; }
  (async () => {
    let all: OrderFull[] = [];
    for (let i = 0; ; i += 1000) {
      const { data } = await supabase.from('tool_orders').select(SEL).gte('created_at', pStart).lt('created_at', pEnd).eq('factory_id', factory).order('created_at', { ascending: false }).range(i, i + 999);
      if (!data?.length) break; all = all.concat(data as unknown as OrderFull[]); if (data.length < 1000) break;
    }
    const m: Record<string, Delivery[]> = {};
    for (let i = 0; i < all.length; i += 100) {
      const { data } = await supabase.from('deliveries').select('*').in('order_id', all.slice(i, i + 100).map(o => o.id));
      (data as unknown as Delivery[] | null)?.forEach(d => (m[d.order_id] ??= []).push(d));
    }
    setYear(all); setDels(m);
  })();
}, [tab, all.orders, all.deliveries, factory, pStart, pEnd]);
  const kindOf = (o: OrderFull) => (o.tooling ? TOOL_LABEL[o.tooling.tool_type] : o.custom_tool_name || 'Other tool');
  const dy = (d: string) => new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
  
  const sqq = sq.trim().toLowerCase();
const rows = year.filter(o => !sqq || sizeParty(o.roller).toLowerCase().includes(sqq));
const sum = (f: (o: OrderFull) => number) => rows.reduce((a, o) => a + f(o), 0);
const allTotals: Record<string, number> = {};
rows.forEach(o => { allTotals[kindOf(o)] = (allTotals[kindOf(o)] ?? 0) + o.quantity; });
const periodLabel = per === 'y' ? `FY ${fy}-${String(fy + 1).slice(2)}` : per === 'c' ? (dFrom && dTo ? `${dFrom} to ${dTo}` : 'pick both dates') : `${MON[+per]} ${+per < 9 ? fy : fy + 1}`;
  const recvOn = (o: OrderFull) => { const r = (dels[o.id] ?? []).filter(d => d.status === 'RECEIVED' && d.received_at).map(d => d.received_at as string).sort(); return r.length ? r[r.length - 1] : null; };
  const atCnc = (o: OrderFull) => (dels[o.id] ?? []).filter(d => d.status === 'READY').reduce((a, d) => a + d.qty_made, 0);
  const viewItems = view ? orders.filter(o => gkey(o) === view).sort((a, b) => a.slip_no - b.slip_no) : [];
  const batches = Object.values(mine.reduce((a, o) => { (a[gkey(o)] ??= []).push(o); return a; }, {} as Record<string, OrderFull[]>));
  const reset = () => { setQtys({}); setNotes({}); setOthers([]); setPrio(null); };

  function pickMachine(id: string) { setMid(id); setRid(machines.find(m => m.id === id)?.current_roller_id ?? null); setQ(''); setForm(false); setRq(null); reset(); }
  async function addMachine() {
    const code = mname.trim().toUpperCase(); if (!code) return fe.fail({ mach: 'Type the machine code, e.g. HD-22.' }); const id = machineId(factory, code);
    const { error } = await supabase.from('header_machines').insert({ id, factory_id: factory, code });
    if (error) return fe.fail({ mach: error.code === '23505' ? 'That machine is already in the list.' : 'Could not add machine: ' + error.message });
    fe.fail({});
    await load(); setAdding(false); setMname(''); setMid(id); setRid(null); setQ(''); setForm(false); setRq(null); reset();
  }
  async function del(ids: string[]) {   // only rows still QUEUED are removed (checked in the database too)
    if (!confirm('Delete this from the order? This cannot be undone.')) return;
    const { error } = await supabase.from('tool_orders').delete().in('id', ids).eq('status', 'QUEUED');
    fe.fail(error ? { [actKey(ids)]: 'Could not delete: ' + error.message } : {}); reload();
  }
  function openNew() { setRid(null); setFname(q.trim()); setDrg(''); setParty(''); setTf({}); reset(); setForm(true); }
  function openEdit() {
    const t: Record<string, Rec> = {};
    STD.forEach(x => { const k = has(x); if (k) t[x] = { code: k.batta_code ?? '', od: k.od_dim?.toString() ?? '', len: k.length_dim?.toString() ?? '', od2: k.od2_dim?.toString() ?? '', step: k.step_depth_dim?.toString() ?? '' }; });
    setTf(t); setFname(roller?.roller_size ?? ''); setDrg(roller?.customer_drg ?? ''); setParty(roller?.party_name ?? ''); setForm(true);
  }
  const setF = (t: string, k: keyof Rec, v: string) => setTf({ ...tf, [t]: { ...(tf[t] ?? { code: '', od: '', len: '', od2: '', step: '' }), [k]: v } });

  async function saveForm() {   // ignore repeat taps while a save is running
    if (busy) return; setBusy(true);
    try { await saveFormInner(); } finally { setBusy(false); }
  }
  async function saveFormInner() {
    const E: Record<string, string> = {};
    if (!fname.trim()) E.fname = 'Enter the roller size.';
    if (!rid && !party.trim()) E.party = 'Enter the party name. The same size can be for different parties.';
    fe.fail(E); if (Object.keys(E).length) return;
    const rec = { roller_size: fname.trim(), customer_drg: drg.trim() || null, party_name: party.trim().replace(/\s+/g, ' ') || null, factory_id: factory };
    let id = rid;
    if (!id) {
      const { data, error } = await supabase.from('roller_master').insert(rec).select().single();
      if (data) id = data.id;
      else if (error?.code === '23505') {   // this size + party already exists (e.g. an earlier save went through): use it instead of failing
        const look = supabase.from('roller_master').select('id').eq('factory_id', factory).eq('roller_size', rec.roller_size);   // match the party too, never another party's record
        const { data: ex } = await (rec.party_name ? look.eq('party_name', rec.party_name) : look.is('party_name', null)).maybeSingle();
        if (!ex) return fe.fail({ rform: 'Could not save: ' + error.message });
        id = ex.id;
        await supabase.from('roller_master').update(rec).eq('id', id);
      } else return fe.fail({ rform: 'Could not save: ' + error?.message });
    } else {
      const { error } = await supabase.from('roller_master').update(rec).eq('id', id);
      if (error) return fe.fail({ rform: error.code === '23505' ? 'This roller size for this party is already in the list.' : 'Could not save: ' + error.message });
    }
    const { data: cur } = await supabase.from('tooling_master').select('id, tool_type').eq('roller_id', id!);   // fresh, not the page's cached list
    for (const t of STD) {   // every tool gets a row (Forging Pin has no details but must exist to be ordered)
      const f = tf[t];
      const row = { batta_code: f?.code || null, od_dim: num(f?.od), length_dim: null, od2_dim: null, step_depth_dim: null };   // only OD is kept now
      const ex = cur?.find(x => x.tool_type === t);
      if (ex) await supabase.from('tooling_master').update(row).eq('id', ex.id);
      else await supabase.from('tooling_master').insert({ roller_id: id!, tool_type: t, ...row });
    }
    await load(); reload(); setRid(id); setQ(''); setForm(false);
  }

  async function send() {
    if (!mid || !rid || !prio || !lines || busy) return;
    if (picked.some(t => !has(t))) { openEdit(); fe.fail({ 'info:rform': 'Add the tool details for this roller size and tap Save. Then send the order.' }); return; }
    fe.fail({});
    setBusy(true);
    // Ordering does not change the size running on the header: the shift sheet sets that (migration 45).
    // A production run record is still opened when the order is for a different size than the header's active run.
    const run = runs.find(r => r.machine_id === mid);
    let runId = run?.id ?? null;
    if (run?.roller_id !== rid) {
      await supabase.from('production_runs').update({ status: 'COMPLETED', ended_at: new Date().toISOString() }).eq('machine_id', mid).eq('status', 'ACTIVE');
      const { data } = await supabase.from('production_runs').insert({ machine_id: mid, roller_id: rid }).select().single();
      runId = data?.id ?? null;
    }
    const gid = uuid();
    const base = { order_group: gid, factory_id: factory, machine_id: mid, run_id: runId, roller_id: rid, roller_qty: rq, priority: prio };
    const rows = [...picked.map(t => ({ ...base, quantity: qtys[t]!, tooling_id: has(t)!.id, notes: notes[t]?.trim() || null })),
      ...otherPicked.map(o => ({ ...base, quantity: o.qty, custom_tool_name: o.name || null, custom_dimensions: o.dims || null, notes: o.note.trim() || null }))];
    const { error } = await supabase.from('tool_orders').insert(rows);
    setBusy(false);
    if (error) return fe.fail({ send: 'Order not sent: ' + error.message });
    chime(); setSent(true); load();
    setTimeout(() => { setSent(false); reset(); setView(gid); }, 1800);
  }
    const startReceive = (d: DeliveryFull) => {   // open the receive box; the checklist copies the lines the CNC checked
    setRecv({ id: d.id, qty: d.qty_made });
    setRchk({ items: (d.cnc_check?.items ?? []).map(i => ({ ...i, v: '' })), match: null, note: '' });
  };
    const chkOk = rchk.items.length > 0 && checkDone(rchk.items) && rchk.match !== null && (rchk.match || rchk.note.trim() !== '');
  async function confirmReceived() {   // plant confirms the quantity received for one batch
    if (!recv) return;
        if (!chkOk) { fe.fail({ [`recv:${recv.id}`]: 'Measure and write each dimension, then choose Matches or Doesn\'t match (with a note).' }); return; }
    const p_check = rchk.items.length ? { items: rchk.items.map(i => ({ ...i, v: i.v.trim() })), match: rchk.match, note: rchk.note.trim() || null } : null;
    const { error } = await rpc('receive_delivery', { p_delivery: recv.id, p_qty: recv.qty, p_check });
    if (error) { fe.fail({ [`recv:${recv.id}`]: 'Could not save: ' + error.message }); return; }   // keep the box open so nothing typed is lost
    fe.fail({}); setRecv(null); reload();
  }
  async function closeRest(o: OrderFull) {   // toolroom closes the balance; the order stays on record at what was delivered
    if (!confirm(`Close the remaining ${o.quantity - (o.qty_made ?? 0)} pcs of ${tname(o)}? It will count as ${o.qty_made ?? 0} delivered.`)) return;
    const { error } = await rpc('close_order', { p_order: o.id });
    fe.fail(error ? { [actKey([o.id])]: 'Could not close: ' + error.message } : {}); reload();
  }

    async function raise(ids: string[], to: Priority) {   // only tools still QUEUED, and only upwards (checked in the database too)
    if (!confirm(`Change ${ids.length > 1 ? `these ${ids.length} tools` : 'this tool'} to ${URGENCY[to].label}?`)) return;
    const { error } = await rpc('order_set_priority', { p_ids: ids, p_priority: to });
    fe.fail(error ? { [actKey(ids)]: 'Could not change: ' + error.message } : {}); reload();
  }
  const raiseBtns = (ids: string[], cur: Priority, cls = 'min-h-11', what = '') => cur === 'URGENT_MACHINE_DOWN' ? null : (<div className="flex gap-2 mt-2">
    {cur === 'BUFFER_NEXT_SHIFT' && <button onClick={() => raise(ids, 'URGENT')} className={`flex-1 rounded-lg bg-amber-500 text-slate-950 font-bold ${cls}`}>⬆ Make Urgent{what}</button>}
    <button onClick={() => raise(ids, 'URGENT_MACHINE_DOWN')} className={`flex-1 rounded-lg bg-red-600 text-white font-bold ${cls}`}>⬆ Make Breakdown{what}</button></div>);

  const orderItem = (o: OrderFull, st: string) => (<div key={o.id} className={`rounded-lg bg-slate-900 p-3 ${o.priority !== 'BUFFER_NEXT_SHIFT' ? `border-l-4 ${URGENCY[o.priority].border}` : ''}`}>
    <div className="text-lg font-bold">{tname(o)} × {o.quantity}{(o.qty_made ?? 0) > 0 ? ` · made ${o.qty_made}, ${o.quantity - o.qty_made!} to go` : ''}</div>
    <div className="text-slate-300">{dims(o)}</div>
    <div className="text-sm text-slate-400">Header {mcode(o.machine_id)} · {URGENCY[o.priority].short}</div>
    <div className="text-xs text-slate-500">Slip #{o.slip_no} · ordered {dt(o.created_at)}</div>
    {o.notes && <div className="text-sm text-amber-400 mt-1">📝 {o.notes}</div>}
    <div className="flex gap-2 mt-2">
      {st === 'QUEUED' && !o.qty_made && <button onClick={() => del([o.id])} className="flex-1 rounded-lg bg-red-800 font-bold">🗑 Delete</button>}
            {st === 'QUEUED' && (o.qty_made ?? 0) > 0 && <button onClick={() => closeRest(o)} className="flex-1 rounded-lg bg-amber-700 font-bold">Close remaining</button>}</div>
    {st === 'QUEUED' && raiseBtns([o.id], o.priority)}<Err errs={fe.errs} k={actKey([o.id])}/></div>);
  const batchItem = (d: DeliveryFull, st: string) => { const o = d.ord!; return (<div key={d.id} className="rounded-lg bg-slate-900 p-3">
    <div className="text-lg font-bold">{tname(o)} · batch of {d.qty_made}{st === 'RECEIVED' ? ` · got ${d.qty_received}` : ''}</div>
    <div className="text-slate-300">{dims(o)}</div>
    <div className="text-sm text-slate-400">Header {mcode(o.machine_id)} · order {o.quantity}, made so far {o.qty_made ?? 0}</div>
    <div className="text-xs text-slate-500">{st === 'READY' ? 'Made' : 'Received'} {dt(st === 'READY' ? d.made_at : d.received_at ?? d.made_at)}</div>
    {d.note && <div className="text-sm text-amber-400 mt-1">📝 CNC: {d.note}</div>}
        <CheckLines d={d}/>
    {st === 'READY' && (recv?.id === d.id
      ? <div className="mt-2 rounded-lg bg-slate-800 p-3 text-center space-y-2" onKeyDown={enterTo(confirmReceived)}>
          <div>How many did you receive? <span className="text-slate-400">(CNC sent {d.qty_made})</span></div>
          <div className="flex items-center justify-center gap-3">
            <button aria-label="Less" onClick={() => setRecv({ id: d.id, qty: Math.max(0, recv.qty - 1) })} className="w-16 rounded-xl bg-slate-700"><Minus className="mx-auto"/></button>
            <span className="text-5xl font-bold w-20">{recv.qty}</span>
            <button aria-label="More" onClick={() => setRecv({ id: d.id, qty: recv.qty + 1 })} className="w-16 rounded-xl bg-slate-700"><Plus className="mx-auto"/></button></div>
                    {rchk.items.length > 0 ? <div className="rounded-lg bg-slate-900 p-3 text-left space-y-2">
              <div className="font-bold text-amber-300">Check the dimensions yourself before it goes to stock</div>
                            {rchk.items.map((l, n) => (
                <div key={n} className="rounded-lg bg-slate-800 p-2 space-y-1">
                  <div className="flex items-baseline justify-between gap-2 flex-wrap">
                    <span className="font-bold text-lg">{l.k} <span className="text-sm font-normal text-slate-400">{l.spec ? `spec ${l.spec}` : 'no spec'}</span></span>
                    <span className="text-sky-400">CNC wrote: <b>{d.cnc_check?.items[n]?.v || '—'}</b></span></div>
                  <input aria-label={`${l.k} measured`} inputMode={/^[\d.]+$/.test(l.spec) ? 'decimal' : 'text'} className={inp} placeholder="you measured" value={l.v} onChange={e => setRchk({ ...rchk, items: rchk.items.map((x, i) => i === n ? { ...x, v: e.target.value } : x) })}/>
                </div>))}
              <div className="flex gap-2">
                <button onClick={() => setRchk({ ...rchk, match: true })} className={`flex-1 h-12 rounded-lg font-bold ${rchk.match === true ? 'bg-green-600 text-white' : 'bg-slate-700'}`}>✔ Matches</button>
                <button onClick={() => setRchk({ ...rchk, match: false })} className={`flex-1 h-12 rounded-lg font-bold ${rchk.match === false ? 'bg-red-700 text-white' : 'bg-slate-700'}`}>✖ Doesn't match</button></div>
              {rchk.match === false && <input aria-label="Mismatch note" className={inp + (rchk.note.trim() ? '' : ' !border-amber-500')} placeholder="What is different? (required)" value={rchk.note} onChange={e => setRchk({ ...rchk, note: e.target.value })}/>}
            </div> : <div className="text-sm text-red-400 font-semibold">This batch has no CNC dimension check, so it cannot be received. Tell the owner.</div>}
          {!chkOk && rchk.items.length > 0 && <div className="text-sm text-amber-300 font-semibold text-left">{!checkDone(rchk.items) ? 'Write what you measured in every box above.' : rchk.match === null ? 'Tap Matches or Doesn\'t match.' : 'Write what is different, then confirm.'}</div>}
          <Err errs={fe.errs} k={`recv:${d.id}`}/>
          <div className="flex gap-2"><button onClick={confirmReceived} disabled={!chkOk} className="flex-1 rounded-lg bg-green-600 disabled:bg-slate-700 disabled:text-slate-400 font-bold">✔ Confirm received</button>
            <button onClick={() => { setRecv(null); fe.fail({}); }} className="px-4 rounded-lg bg-slate-700">Cancel</button></div></div>
      : <button onClick={() => startReceive(d)} className="mt-2 w-full rounded-lg bg-green-600 font-bold">✔ Received in plant</button>)}</div>); };
  return (<div ref={fe.root} onChange={fe.onFieldChange} className="p-4 max-w-7xl 2xl:max-w-[1536px] mx-auto">
    <header className="flex items-center justify-between mb-4">
      <div className="flex items-center gap-2 flex-wrap"><h1 className="text-xl text-slate-400">Toolroom ·</h1>
        {role === 'owner' ? FACTORIES.map(f => <button key={f} onClick={() => { setOfac(f); setMid(null); setRid(null); setQ(''); setForm(false); reset(); }} className={`px-5 min-h-12 rounded-xl border-2 text-lg font-bold ${factory === f ? on : off}`}>{f}</button>)
          : <span className="text-2xl font-extrabold text-amber-400">{factory}</span>}</div>
    </header>
              {role !== 'owner' && tab !== 'sheet' && <StockReminder factory={factory} onOpen={() => setTab('sheet')} />}
    {role !== 'owner' && tab !== 'stock' && <RequestBanner factory={factory} onOpen={() => { setInvStart('req'); setTab('stock'); }} />}
        <div className="tab-row grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 mb-5">
      <button className={`${big} h-20 leading-tight lg:text-xl px-2 ${tab === 'new' ? mainOn : off}`} onClick={() => setTab('new')}>➕ New Order</button>
      <button className={`${big} h-20 leading-tight lg:text-xl px-2 ${tab === 'track' ? mainOn : off}`} onClick={() => setTab('track')}>📍 Where is my tool?</button>
      <button className={`${big} h-20 leading-tight lg:text-xl px-2 ${tab === 'all' ? mainOn : off}`} onClick={() => setTab('all')}>📋 All Orders</button>
      <button className={`${big} h-20 leading-tight lg:text-xl px-2 ${tab === 'stock' ? mainOn : off}`} onClick={() => { setInvStart('stock'); setTab('stock'); }}>📦 Inventory</button>
            <button className={`${big} h-20 leading-tight lg:text-xl px-2 ${tab === 'sheet' ? mainOn : off}`} onClick={() => setTab('sheet')}>📝 Shift Sheet</button>
                  <button className={`${big} h-20 leading-tight lg:text-xl px-2 ${tab === 'plan' ? mainOn : off}`} onClick={() => setTab('plan')}>🧮 Tool Plan</button>
      <button className={`${big} h-20 leading-tight lg:text-xl px-2 ${tab === 'roller' ? mainOn : off}`} onClick={() => setTab('roller')}>🔎 Roller search</button>
    </div>

    {tab === 'new' ? (<div className="grid lg:grid-cols-3 gap-6"><div className="lg:col-span-2 space-y-6">
      <section><h2 className="text-lg text-slate-400 mb-2">1. Header machine · {factory}</h2>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">{machines.map(m =>
          <button key={m.id} onClick={() => pickMachine(m.id)} className={`${big} h-24 ${mid === m.id ? on : off}`}>{m.code}</button>)}
          <button onClick={() => setAdding(!adding)} className={`${big} h-24 border-dashed border-green-600 text-green-400`}>➕ Add machine</button></div>
        {!machines.length && <p className="text-slate-500 mt-2">No header machines for {factory} yet. Tap Add machine.</p>}
        {adding && <div className="mt-3" data-k="mach" onKeyDown={enterTo(addMachine)}><div className="flex gap-2"><input className={inp + ring(fe.errs, 'mach')} placeholder="New machine code, e.g. HD-22" value={mname} onChange={e => setMname(e.target.value)}/>
          <button onClick={addMachine} className="px-8 rounded-xl bg-green-600 text-xl font-bold">Save</button></div><Err errs={fe.errs} k="mach"/></div>}</section>

      {mid && <section><h2 className="text-lg text-slate-400 mb-2">2. Roller size</h2>
        <Lbl t="Roller size: type, or pick below"><input className={inp} placeholder="e.g. 31309" value={q} onChange={e => { setQ(e.target.value); setForm(false); }}/></Lbl>
        <div className="flex flex-wrap gap-2 mt-3">
          {shown.map(r => <button key={r.id} onClick={() => { setRid(r.id); setQ(''); setForm(false); reset(); }} className={`${big} py-3 px-6 ${rid === r.id && !qq ? on : off}`}>{sizeParty(r)}</button>)}
          {canNew && <button onClick={openNew} className={`${big} py-3 px-6 border-green-500 bg-green-600/20`}>➕ New size “{q.trim()}”{shown.length ? ' for another party' : ''}</button>}</div>
        {roller && !form && <div className="mt-3 bg-slate-900 rounded-xl p-4 border border-slate-800">
          <div className="flex justify-between items-start gap-2"><div><div className="text-xl font-bold">{rollerLabel(factory, roller.roller_size)} <span className="text-slate-400 font-normal">Drg: {roller.customer_drg ?? '—'}</span></div>
            <div className="text-slate-400">Party: {roller.party_name ?? '—'}</div></div>
            <button onClick={openEdit} className="px-4 rounded-xl bg-slate-800 min-h-12 text-base">✏️ Edit details</button></div>
          <div className="grid sm:grid-cols-2 gap-1 mt-2 text-slate-300">{STD.filter(t => t !== 'SHORT_PIN').map(t => { const k = has(t);
            return <div key={t}>{TOOL_LABEL[t]}: {k ? det(k) || '—' : <span className="text-slate-500">not added</span>}</div>; })}</div></div>}
        {form && <div className="mt-3 bg-slate-900 rounded-xl p-4 border-2 border-green-600 space-y-3" onKeyDown={enterTo(saveForm, busy)}>
          <div className="text-xl font-bold">{rid ? `Edit roller details · ${factory}` : `New roller size for ${factory}: enter details`}</div>
          <Err errs={fe.errs} k="info:rform" tone="info"/>
          <div className="grid md:grid-cols-3 gap-2">
            <div data-k="fname"><Lbl t="Roller size"><input className={inp + ring(fe.errs, 'fname')} value={fname} onChange={e => setFname(e.target.value)}/></Lbl><Err errs={fe.errs} k="fname"/></div>
            <Lbl t="Drawing no."><input className={inp} value={drg} onChange={e => setDrg(e.target.value)}/></Lbl>
            <div data-k="party"><Lbl t="Party name"><input list="party-names" className={inp + ring(fe.errs, 'party')} value={party} onChange={e => setParty(e.target.value)}/></Lbl><Err errs={fe.errs} k="party"/>
              <datalist id="party-names">{Array.from(new Set(rollers.map(r => r.party_name).filter((p): p is string => !!p))).sort().map(p => <option key={p} value={p}/>)}</datalist></div></div>
          {sameSize(fname).length > 0 && <p className="text-amber-300 text-sm font-semibold">This size is already in the list for: {sameSize(fname).join(', ')}. Use it only for a different party.</p>}
          {STD.map(t => <div key={t} className="rounded-xl border border-slate-700 p-3"><div className="mb-2 font-semibold text-lg">{TOOL_LABEL[t]}</div>
            {LAYOUT[t].map((row, i) => <div key={i} className={`grid gap-2 mb-2 ${row.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>{row.map(([k, p]) =>
              <Lbl key={k} t={p}><input className={inp} inputMode={k === 'code' ? 'text' : 'decimal'} value={tf[t]?.[k] ?? ''} onChange={e => setF(t, k, e.target.value)}/></Lbl>)}</div>)}</div>)}
          <Err errs={fe.errs} k="rform"/>
          <div className="flex gap-3"><button onClick={saveForm} disabled={busy} className="flex-1 rounded-xl bg-green-600 disabled:bg-slate-700 text-xl font-bold">{busy ? 'Saving…' : '💾 Save'}</button>
            <button onClick={() => { setForm(false); fe.fail({}); }} className="px-6 rounded-xl bg-slate-800 text-xl">Cancel</button></div></div>}
      </section>}

      {mid && rid && !form && <section><h2 className="text-lg text-slate-400 mb-2">3. Rollers to forge (optional)</h2>
        <div className="flex flex-wrap gap-2 items-end">{[25000, 50000, 100000, 200000].map(n =>
          <button key={n} onClick={() => setRq(n)} className={`${big} py-3 px-5 ${rq === n ? on : off}`}>{n.toLocaleString('en-IN')}</button>)}
          <Lbl t="Other quantity"><input className={`${inp} !w-48`} inputMode="numeric" value={rq ?? ''} onChange={e => setRq(e.target.value ? parseInt(e.target.value.replace(/\D/g, '')) || null : null)}/></Lbl></div></section>}

      {mid && rid && !form && <section><h2 className="text-lg text-slate-400 mb-2">4. Tools needed: set quantity</h2>
        <div className="space-y-2">{STD.map(t => { const k = has(t), n = qtys[t] ?? 0, p = pending(t);
          return <div key={t} className={`flex flex-wrap items-center gap-3 rounded-xl p-3 border-2 ${n ? on : off}`}>
            <div className="flex-1"><div className="text-xl font-bold">{TOOL_LABEL[t]}</div>
              <div className="text-sm text-slate-400">{k ? det(k) : '+ details not added (tap Edit details)'}{p ? ` · ⚠ Already ordered · ${p} pcs pending` : ''}</div></div>
            <Stepper n={n} set={v => setQtys({ ...qtys, [t]: v })}/>
            {n > 0 && <div className="w-full"><Lbl t="Note to operator (optional)"><input className={inp} placeholder="e.g. die is slightly short" value={notes[t] ?? ''} onChange={e => setNotes({ ...notes, [t]: e.target.value })}/></Lbl></div>}</div>; })}
          {others.map((o, i) => <div key={i} className={`flex flex-wrap items-center gap-3 rounded-xl p-3 border-2 ${on}`}>
            <div className="flex-1 grid grid-cols-2 gap-2"><Lbl t="Tool name"><input className={inp} value={o.name} onChange={e => setOthers(others.map((x, j) => j === i ? { ...x, name: e.target.value } : x))}/></Lbl>
              <Lbl t="Size (OD x L ...)"><input className={inp} value={o.dims} onChange={e => setOthers(others.map((x, j) => j === i ? { ...x, dims: e.target.value } : x))}/></Lbl></div>
            <Stepper n={o.qty} set={v => setOthers(others.map((x, j) => j === i ? { ...x, qty: v } : x))}/>
            <button aria-label="Remove" onClick={() => setOthers(others.filter((_, j) => j !== i))} className="w-14 rounded-xl bg-red-900/50"><X className="mx-auto"/></button>
            <div className="w-full"><Lbl t="Note to operator (optional)"><input className={inp} placeholder="e.g. die is slightly short" value={o.note} onChange={e => setOthers(others.map((x, j) => j === i ? { ...x, note: e.target.value } : x))}/></Lbl></div></div>)}
          <button onClick={() => setOthers([...others, { name: '', dims: '', qty: 5, note: '' }])} className="px-5 rounded-xl bg-slate-800 text-lg">+ Other tool</button></div></section>}

      {lines > 0 && !form && <section>
        <h2 className="text-lg text-slate-400 mb-2">5. Priority</h2>
        <div className="grid grid-cols-3 gap-3">{(['BUFFER_NEXT_SHIFT', 'URGENT', 'URGENT_MACHINE_DOWN'] as Priority[]).map(p =>
          <button key={p} onClick={() => setPrio(p)} className={`${big} h-28 text-xl ${prio === p ? PRIO_ON[p] : off}`}>{PRIO_TXT[p][0]}<div className="text-sm font-normal text-slate-400">{PRIO_TXT[p][1]}</div></button>)}</div>
        <Err errs={fe.errs} k="send"/>
        <button disabled={!prio || busy} onClick={send} className="mt-4 w-full h-24 rounded-2xl bg-green-600 disabled:bg-slate-800 disabled:text-slate-500 text-3xl font-extrabold">
          {sent ? '✅ Order sent!' : `✅ SEND ORDER (${lines} tools)`}</button></section>}
    </div>

    <aside className="bg-slate-900 rounded-xl p-4 border border-slate-800 h-fit lg:sticky lg:top-4">
      <h2 className="text-xl font-bold mb-2">{mid ? `${mcode(mid)} orders` : 'Select a machine'} <span className="text-sm text-slate-500 font-normal">last 7 days</span></h2>
      {mid && !mine.length && <p className="text-slate-500">No orders yet.</p>}
      <div className="space-y-2 max-h-[70vh] overflow-y-auto">{batches.map(b => { const k = gkey(b[0]); return <button key={k} onClick={() => setView(k)} className="w-full text-left rounded-lg bg-slate-800 p-3 min-h-16 active:bg-slate-700">
        <div className="flex justify-between gap-2"><span className="font-bold text-lg">{rollerLabel(b[0].factory_id, sizeParty(b[0].roller))}</span><span className="text-sm text-slate-400">{dt(b[0].created_at)}</span></div>
        <div className="text-slate-300">{b.map(o => `${kindOf(o)} ×${o.quantity}`).join(', ')}</div>
        <div className="text-xs text-amber-400">{[...new Set(b.map(o => stOf(o)))].join(' · ')} · tap to view</div></button>; })}</div>
    </aside></div>) : tab === 'all' ? (<div className="space-y-4">
  <div className="grid sm:grid-cols-3 gap-3">
    <label className="block"><span className="block text-sm font-semibold text-slate-300 mb-1">Financial year</span>
      <select className={inp} value={fy} onChange={e => setFy(+e.target.value)}>{[fy0 - 2, fy0 - 1, fy0].map(y => <option key={y} value={y}>FY {y}-{String(y + 1).slice(2)} (Apr {y} – Mar {y + 1})</option>)}</select></label>
    <label className="block"><span className="block text-sm font-semibold text-slate-300 mb-1">Month</span>
      <select className={inp} value={per} onChange={e => setPer(e.target.value)}>
        {MON.map((m, i) => <option key={i} value={String(i)}>{m} {i < 9 ? fy : fy + 1}</option>)}
        <option value="y">Whole financial year</option><option value="c">Between two dates…</option></select></label>
    <label className="block"><span className="block text-sm font-semibold text-slate-300 mb-1">Roller size</span>
      <input className={inp} placeholder="Type to search" value={sq} onChange={e => setSq(e.target.value)}/></label>
  </div>
  {per === 'c' && <div className="grid grid-cols-2 gap-3">
    <label className="block"><span className="block text-sm font-semibold text-slate-300 mb-1">From date</span><input type="date" className={inp} value={dFrom} onChange={e => setDFrom(e.target.value)}/></label>
    <label className="block"><span className="block text-sm font-semibold text-slate-300 mb-1">To date</span><input type="date" className={inp} value={dTo} onChange={e => setDTo(e.target.value)}/></label></div>}
  <div className="bg-slate-900 rounded-xl p-4 border border-slate-800">
    <div className="text-slate-400 mb-1">Tools ordered · {periodLabel}{sq.trim() ? ` · size “${sq.trim()}”` : ' · all roller sizes'} · {rows.length} line{rows.length === 1 ? '' : 's'}</div>
    <div className="flex flex-wrap gap-x-6 gap-y-1 text-xl">{Object.entries(allTotals).map(([k, n]) => <span key={k}><b className="text-3xl text-amber-300">{n}</b> {k}</span>)}
      {!rows.length && <span className="text-slate-500">No orders found.</span>}</div></div>
  <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900">
    <table className="w-full text-left min-w-[760px]">
      <thead className="bg-slate-800 text-slate-300 text-sm"><tr>{['Ordered on', 'Roller size', 'Tool', 'Ordered', 'Made', 'Received','Received on', 'Status'].map(h => <th key={h} className="px-3 py-2 whitespace-nowrap">{h}</th>)}</tr></thead>
      <tbody>{rows.map(o => <tr key={o.id} className="border-t border-slate-800">
        <td className="px-3 py-2 whitespace-nowrap">{dy(o.created_at)}</td>
        <td className="px-3 py-2 font-bold whitespace-nowrap">{rollerLabel(factory, sizeParty(o.roller))}</td>
        <td className="px-3 py-2"><div className="font-semibold">{kindOf(o)}</div>{dims(o) && <div className="text-sm text-slate-400">{dims(o)}</div>}</td>
        <td className="px-3 py-2 font-bold">{o.quantity}</td>
        <td className="px-3 py-2">{o.qty_made ?? 0}</td>
        <td className="px-3 py-2">{o.qty_received ?? '—'}</td>
        <td className="px-3 py-2 whitespace-nowrap">{recvOn(o) ? dy(recvOn(o)!) : '—'}</td>
        <td className="px-3 py-2 whitespace-nowrap">{stOf(o)}{atCnc(o) > 0 && <div className="text-amber-300 text-sm font-semibold">📦 {atCnc(o)} made, waiting at CNC</div>}</td></tr>)}
        {!rows.length && <tr><td colSpan={8} className="px-3 py-6 text-center text-slate-500">No orders found for this period.</td></tr>}</tbody>
      {rows.length > 0 && <tfoot className="border-t-2 border-slate-700 font-extrabold"><tr><td className="px-3 py-2" colSpan={3}>Total</td>
        <td className="px-3 py-2">{sum(o => o.quantity)}</td><td className="px-3 py-2">{sum(o => o.qty_made ?? 0)}</td><td className="px-3 py-2">{sum(o => o.qty_received ?? 0)}</td><td/>
        <td className="px-3 py-2 text-amber-300 text-sm">{sum(atCnc) > 0 ? `📦 ${sum(atCnc)} waiting at CNC` : ''}</td></tr></tfoot>}
    </table></div>
</div>) : tab === 'roller' ? (<RollerSearch fsel={null} />) : tab === 'plan' ? (<ToolPlanner fsel={factory} />) : tab === 'sheet' ? (<ShiftSheet factory={factory} isOwner={role === 'owner'} />) : tab === 'stock' ? (<InventoryTab factory={factory} startView={invStart} />) : (<div>
      <div className="flex gap-2 overflow-x-auto pb-3">{[null, ...machines.map(m => m.id)].map(id =>
        <button key={id ?? 'all'} onClick={() => setFilter(id)} className={`px-6 rounded-full border-2 text-xl whitespace-nowrap ${filter === id ? on : off}`}>{id ? mcode(id) : 'All'}</button>)}</div>
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">{COLS.map(([st, label, bc]) => {
        const isOrd = st === 'QUEUED' || st === 'ON_LATHE';
        const olist = isOrd ? orders.filter(o => o.status === st && (!filter || o.machine_id === filter)) : [];
        const dlist = isOrd ? [] : deliveries.filter(d => d.status === st && d.ord && (!filter || d.ord.machine_id === filter) && (st === 'READY' || Date.now() - +new Date(d.received_at ?? d.made_at) < 7 * 864e5));
        return <div key={st} className={`border-t-4 ${bc} bg-slate-900 rounded-xl p-3 min-h-40`}>
          <h3 className="text-xl font-bold mb-2">{label} <span className="text-slate-500">{olist.length + dlist.length}</span></h3>
          {isOrd
            ? <RollerAccordion scope={st} open={openG} setOpen={setOpenG} pcs={o => o.quantity - (o.qty_made ?? 0)}
                groups={groupByRoller(olist, o => ({ factory: o.factory_id, size: sizeParty(o.roller), at: o.created_at }))} render={o => orderItem(o, st)}/>
            : <RollerAccordion scope={st} open={openG} setOpen={setOpenG} pcs={d => d.qty_made}
                groups={groupByRoller(dlist, d => ({ factory: d.factory_id, size: sizeParty(d.ord!.roller), at: d.made_at }))} render={d => batchItem(d, st)}/>}
              </div>; })}</div>
    </div>)}
  {viewItems.length > 0 && (() => { const f = viewItems[0]; const queued = viewItems.filter(o => o.status === 'QUEUED' && !o.qty_made); return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4" onClick={() => setView(null)}>
      <div className="bg-slate-900 border border-slate-700 rounded-2xl p-5 w-full max-w-xl max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex justify-between items-start gap-3"><div>
          <div className="text-2xl font-bold">{rollerLabel(f.factory_id, f.roller?.roller_size ?? '—')} <span className="text-slate-400 text-base font-normal">Drg {f.roller?.customer_drg ?? '—'}</span></div>
          <div className="text-slate-400">{f.roller?.party_name ? `Party: ${f.roller.party_name} · ` : ''}{mcode(f.machine_id)}</div>
          <div className="text-slate-400 text-sm">Ordered {dt(f.created_at)}{f.roller_qty ? ` · ${f.roller_qty.toLocaleString('en-IN')} rollers to forge` : ''}</div></div>
          <button aria-label="Close" onClick={() => setView(null)} className="w-14 rounded-xl bg-slate-800"><X className="mx-auto"/></button></div>
        <div className="mt-4 space-y-2">{viewItems.map(o => <div key={o.id} className="rounded-xl bg-slate-800 p-3">
          <div className="flex items-center gap-3"><div className="flex-1"><div className="text-lg font-bold">{tname(o)} × {o.quantity}</div>
            <div className="text-slate-300 text-sm">{dims(o)}</div><div className="text-sm text-slate-400">Header {mcode(o.machine_id)} · {URGENCY[o.priority].short}</div>
            <div className="text-sm text-slate-400">{stOf(o)}{(o.qty_made ?? 0) > 0 ? ` · made ${o.qty_made} · remaining ${Math.max(0, o.quantity - o.qty_made!)}` : ''}</div>{o.notes && <div className="text-sm text-amber-400">📝 {o.notes}</div>}</div>
            {o.status === 'QUEUED' && !o.qty_made && <button onClick={() => del([o.id])} className="px-4 rounded-xl bg-red-800 min-h-12">🗑 Delete</button>}
                        {o.status === 'QUEUED' && (o.qty_made ?? 0) > 0 && <button onClick={() => closeRest(o)} className="px-4 rounded-xl bg-amber-700 min-h-12">Close remaining</button>}</div>
          {o.status === 'QUEUED' && raiseBtns([o.id], o.priority, 'min-h-12')}<Err errs={fe.errs} k={actKey([o.id])}/>
          {deliveries.filter(d => d.order_id === o.id).sort((a, b) => +new Date(a.made_at) - +new Date(b.made_at)).map((d, i) =>
            <div key={d.id} className="text-sm text-slate-300 mt-1">Batch {i + 1}: made {d.qty_made} · {dt(d.made_at)} · {d.status === 'RECEIVED' ? `received ${d.qty_received}` : 'at CNC, not received yet'}{d.note ? ` · 📝 ${d.note}` : ''}<CheckLines d={d}/></div>)}</div>)}</div>
                {(() => { const w = viewItems.filter(o => o.status === 'QUEUED'); return w.length > 1 ? raiseBtns(w.map(o => o.id), w.some(o => o.priority === 'BUFFER_NEXT_SHIFT') ? 'BUFFER_NEXT_SHIFT' : w.some(o => o.priority === 'URGENT') ? 'URGENT' : 'URGENT_MACHINE_DOWN', 'min-h-14', ' (whole order)') : null; })()}
        {queued.length > 1 && <button onClick={() => del(queued.map(o => o.id))} className="mt-3 w-full rounded-xl bg-red-900 min-h-14 text-lg">🗑 Delete all waiting tools in this order</button>}
        <Err errs={fe.errs} k="act:group"/>
        <p className="text-xs text-slate-500 mt-3">Only tools still waiting in the queue can be deleted. Once a tool is on the lathe, ask the CNC operator to stop the job.</p>
      </div></div>); })()}
  </div>);
}

export default function Page() { return <Guard allow={['toolroom', 'owner']}><Kiosk/></Guard>; }
