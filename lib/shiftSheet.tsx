'use client';
import { TOOL_LIFE, TRACKED, OUTCOME_LABEL, rowsFromUse, problem, toolPayload, blankPlan, planFromRows, planRows, planProblem, segments, type Plan, type Change, type Off, type Outcome, type TRow, type OnTool, type UseRow } from '@/lib/toolLife';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { rollerLabel, sizeParty, mname, shiftOff } from '@/lib/factories';
import { ProductionTable, UtilGrid } from '@/lib/production';
import { RollerRates } from '@/lib/rollerRates';
import { ToolsUsed } from '@/lib/toolsUsed';
import { ToolLifeReport } from '@/lib/toolLifeReport';
import { Err, enterTo, ring, Toast, useFormErrors, type Errs } from '@/lib/formErrors';
import { TOOL_LABEL, type ToolType,type InventoryStock,type ToolLife, type RollerMaster, type HeaderMachine, type HeaderOperator, type ShiftEntry, type ShiftTool, type ShiftSettings, type ShiftSheet as SheetRow } from '@/types/database';
import { SheetDownload } from '@/lib/sheetDownload';

const inp = 'h-14 rounded-xl bg-slate-900 border-2 border-slate-700 px-3 text-xl w-full';
const lbl = 'block text-sm font-semibold text-slate-300 mb-1';
const btn = 'min-h-14 px-6 rounded-xl bg-green-600 text-white text-xl font-bold disabled:opacity-50';
const btnRed = 'min-h-12 px-5 rounded-xl bg-red-600 text-white text-lg font-bold disabled:opacity-50';
const btn2 = 'min-h-12 px-5 rounded-xl border-2 border-slate-700 bg-slate-900 text-lg font-bold disabled:opacity-50';
const num = (v: string) => Math.round(+v.replace(/,/g, '') || 0);
const tn = (t: string) => TOOL_LABEL[t as ToolType] ?? t;
const TOOLS: ToolType[] = ['DIE_TOP', 'BOTTOM', 'FACING_PUNCH', 'SHORT_PIN'];
const NR_REASONS = ['Breakdown', 'No order', 'No wire', 'No operator', 'Maintenance', 'Size setting', 'No tool', 'Other'];
type Shift = 'DAY' | 'NIGHT';
const rpcData = <T,>(fn: string, args: object) => (supabase.rpc as unknown as (f: string, a: object) => Promise<{ data: T | null; error: { message: string; hint?: string } | null }>).call(supabase, fn, args);

// ---- IST dates and shift windows ----
const ist = () => new Date(Date.now() + 330 * 60000);
const istDay = (offset = 0) => new Date(+ist() + offset * 86400000).toISOString().slice(0, 10);
const defaultShift = (): { date: string; shift: Shift } => {   // the shift most likely being entered right now
  const n = ist(); const m = n.getUTCHours() * 60 + n.getUTCMinutes();
  const d: { date: string; shift: Shift } = m < 11 * 60 + 49 ? { date: istDay(-1), shift: 'NIGHT' } : m < 19 * 60 + 30 ? { date: istDay(), shift: 'DAY' } : { date: istDay(), shift: 'NIGHT' };
  if (!shiftOff(d.date)) return d;
  return d.date === istDay() ? { date: dayBefore(d.date), shift: 'NIGHT' } : { date: istDay(), shift: 'DAY' };   // Sunday is off: on Sunday open Saturday night, on Monday morning open Monday day
};
const at = (date: string, time: string, plusDays = 0) => Date.parse(`${date}T${time.slice(0, 8)}+05:30`) + plusDays * 86400000;
const FALLBACK: ShiftSettings = { id: 1, day_start: '07:30:00', day_deadline: '23:59:59', night_start: '19:30:00', night_deadline: '23:59:59' };
const win = (date: string, shift: Shift, s: ShiftSettings) => shift === 'DAY' ? { starts: at(date, s.day_start), deadline: at(date, s.day_deadline, 1) }   /* both shifts close at the deadline time on the NEXT day (migration 46) */ : { starts: at(date, s.night_start), deadline: at(date, s.night_deadline, 1) };
const fmt = (ms: number | string) => new Date(ms).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

// A line can hold several rows for one tool (one per size): add them up for the count box, and keep the sizes as choices
const sumTools = (rows: ShiftTool[] = []) => { const o: Record<string, number> = {}; rows.forEach(x => { o[x.tool_type] = (o[x.tool_type] ?? 0) + x.qty; }); return Object.fromEntries(Object.entries(o).map(([k, n]) => [k, String(n)])); };
const picksOf = (rows: ShiftTool[] = []) => { const o: Record<string, Record<string, string>> = {}; rows.forEach(x => { (o[x.tool_type] ??= {})[x.dim_key] = String(x.qty); }); return o; };
type Init = { id?: string; picks?: Record<string, Record<string, string>>; toolRows?: Record<string, TRow[]>; roller?: string; operator?: string; tools?: Record<string, string>; note?: string; weight?: string; batch?: string; heat?: string; rate?: string; wire?: string };

// A numbered step of the entry form
function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (<section className="rounded-xl bg-slate-900 p-3 sm:p-4 space-y-3">
    <h5 className="flex items-center gap-2 text-lg font-bold"><span className="w-8 h-8 shrink-0 rounded-full bg-amber-400 text-slate-950 flex items-center justify-center font-extrabold">{n}</span>{title}</h5>
    {children}</section>);
}
// Tool cards: big tap-to-choose buttons (the chosen one is ticked; a worn-out choice shows red)
const OFF_OPTS: [string, string][] = [['WORN_OUT', 'Worn out'], ['REMOVED', 'Taken off, still usable']];
const END_OPTS: [string, string][] = [['ON', 'Still running'], ['WORN_OUT', 'Worn out'], ['REMOVED', 'Taken off, still usable']];
const Choice = ({ opts, val, set, warn }: { opts: [string, string][]; val: string; set: (v: string) => void; warn?: string }) => (
  <div className="flex gap-2 flex-wrap">{opts.map(([o, l]) => <button key={o} aria-pressed={val === o} onClick={() => set(o)}
    className={`min-h-12 px-5 rounded-xl border-2 text-lg font-bold ${val === o ? (o === warn ? 'border-red-500 bg-red-600/20' : 'border-amber-400 bg-amber-400/20') : 'border-slate-700 bg-slate-900'}`}>{val === o ? '✓ ' : ''}{l}</button>)}</div>);
const n2 = (v: number) => Math.round(v * 100) / 100;
const dayBefore = (d: string) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() - 1); return x.toISOString().slice(0, 10); };
const dayAfter = (d: string) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };
const stepDay = (d: string, back: boolean) => { let x = back ? dayBefore(d) : dayAfter(d); while (shiftOff(x)) x = back ? dayBefore(x) : dayAfter(x); return x; };   // the arrows skip days off (Sunday)
const dShort = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short' });
// A save or delete refused because a later line no longer fits carries hint 'open:<date>:<shift>' (migration 49)
const openHint = (h?: string): { date: string; shift: Shift } | null => { const m = /^open:(\d{4}-\d{2}-\d{2}):(DAY|NIGHT)$/.exec(h ?? ''); return m ? { date: m[1], shift: m[2] as Shift } : null; };
const openLabel = (o: { date: string; shift: Shift }) => `Open the ${o.shift === 'DAY' ? 'day' : 'night'} shift of ${dShort(o.date)}`;

// In-app guide for whoever fills the sheet: how Die Top and Bottom changes are entered and why
function ToolGuide() {
  const [open, setOpen] = useState(false);
  const h = 'text-lg font-bold text-amber-300 mt-4';
  const td = 'px-2 py-1.5 border-t border-slate-700 align-top';
  return (<div className="rounded-xl border-2 border-sky-700 bg-slate-900">
    <button onClick={() => setOpen(!open)} aria-expanded={open} className="w-full min-h-12 px-4 py-2 flex items-center gap-2 text-left text-lg font-bold text-sky-400">
      ❓ How to fill Die Top and Bottom <span className="ml-auto text-slate-400">{open ? 'Hide ▲' : 'Show ▼'}</span></button>
    {open && <div className="px-4 pb-4 space-y-2 text-slate-300">
      <p>The sheet records how many kg each Die Top and Bottom forged, so we know how long each tool really lasts. Nobody weighs a tool: ask the operator at what <b>container weight</b> he changed it, and the app does the maths.</p>
      <div className={h}>The idea</div>
      <p>The container starts at <b>0 kg</b> at the start of every shift, and again at 0 kg when the header starts a new roller size. A guess from experience is fine.</p>
      <p>Example: 600 kg forged, Die Top changed at 250 kg and at 450 kg. You type only 250 and 450.</p>
      <div className="overflow-x-auto"><table className="text-left min-w-[420px]"><thead className="text-sm text-slate-400"><tr><th className="px-2 py-1">Die Top</th><th className="px-2 py-1">From</th><th className="px-2 py-1">To</th><th className="px-2 py-1">kg forged with it</th></tr></thead>
        <tbody><tr><td className={td}>Die 1</td><td className={td}>0 kg (start)</td><td className={td}>250 kg</td><td className={td}><b>250 kg</b></td></tr>
          <tr><td className={td}>Die 2</td><td className={td}>250 kg</td><td className={td}>450 kg</td><td className={td}><b>200 kg</b></td></tr>
          <tr><td className={td}>Die 3</td><td className={td}>450 kg</td><td className={td}>600 kg (end)</td><td className={td}><b>150 kg</b></td></tr></tbody></table></div>
      <div className={h}>Three questions for each card</div>
      <ol className="list-decimal pl-6 space-y-1">
        <li><b>Start of the shift.</b> The card shows the tool left running on this header. <b>Kept using it</b>, or <b>Changed it before forging</b> (then say if the old one was worn out or still usable; it gets 0 kg). If nothing was running, a new one is put on at the start.</li>
        <li><b>Changed during the shift?</b> Tap <b>＋ changed during the shift</b> for each change, type the container weight at that time, and say what happened to the one taken off.</li>
        <li><b>End of the shift.</b> The tool on the header now is <b>Still running</b>, <b>Worn out</b> or <b>Taken off</b>. Still running carries it into the next shift.</li></ol>
      <p>Before saving, read <b>What will be recorded</b> on the card. If it does not match what the operator said, fix the weights.</p>
      <div className={h}>Common situations (600 kg shift)</div>
      <ul className="list-disc pl-6 space-y-1">
        <li>Same die all shift: Kept using it · no change · Still running. The die gets 600 kg.</li>
        <li>“Changed at 250”: one change at 250. Old die 250 kg, new die 350 kg.</li>
        <li>“Last shift’s die was bad, I changed it before starting”: Changed it before forging. Old die 0 kg, new die 600 kg.</li>
        <li>“There was no die on when I came”: Changed it before forging, old one taken off.</li>
        <li>“Put a new one on at the very end”: one change at 600. The new die goes into the next shift with 0 kg.</li>
        <li>A die put back on later counts as a new die. Its earlier kg is not added.</li>
        <li>Header did not run: mark it <b>Not running</b>. The die stays on for the next shift.</li></ul>
      <div className={h}>Roller size changed during the shift</div>
      <p>Enter <b>two lines</b>, one for each size. The second size starts again from 0 kg. The die left on from the first size is taken off with 0 kg when you save the second line.</p>
      <p>The app also saves the <b>Off machine</b> record for the first size by itself: header, date, its wire size and the last batta running. Nobody has to fill the Off machine form for it.</p>
      <div className={h}>Wire size</div>
      <p>Each line has a <b>Wire size</b> box next to Batch no. and Heat no. It is filled in from the last line of the same size on the same header. Change it only when a new size starts or the wire changes. It goes into the Off machine record when the size comes off the header.</p>
      <div className={h}>Rules and mistakes to avoid</div>
      <ul className="list-disc pl-6 space-y-1">
        <li><b>Enter shifts in order.</b> The app learns which tool was left running from the shift before. If that shift is missing, you get a warning: enter it first.</li>
        <li>Change weights go up in order, and none can be more than the weight forged in the line.</li>
        <li>Only the latest line of a header can be edited. Check the weights with the operator before saving.</li></ul>
    </div>}
  </div>);
}
const rLabel = (r: RollerMaster) => sizeParty(r);
const lower = (v: string) => v.trim().toLowerCase();

// ---- One line: a header running one roller size ----
function EntryForm({ factory, date, shift, machine, rolls, ops, init, onSaved, onCancel, setMsg, reloadOps, reloadRolls, goShift }: {
  factory: string; date: string; shift: Shift; machine: HeaderMachine; rolls: RollerMaster[]; ops: HeaderOperator[]; init: Init;
  onSaved: () => void; onCancel: () => void; setMsg: (m: string) => void; reloadOps: () => void; reloadRolls: () => void; goShift?: (d: string, s: Shift) => void }) {
  // New line, first of this header in this shift: warn when the shift before has nothing for this header (the tool left running would be wrong)
  const [prevGap, setPrevGap] = useState<{ date: string; shift: Shift; label: string } | null>(null);
  useEffect(() => { if (!TOOL_LIFE || init.id) return;
    let pd = shift === 'DAY' ? dayBefore(date) : date; let ps: Shift = shift === 'DAY' ? 'NIGHT' : 'DAY';
    while (shiftOff(pd)) { pd = dayBefore(pd); ps = 'NIGHT'; }   // skip days off: Monday day follows Saturday night
    const q = () => supabase.from('shift_entries_live').select('id', { count: 'exact', head: true }).eq('factory_id', factory).eq('machine_id', machine.id);
    Promise.all([q().eq('work_date', pd).eq('shift', ps), q().eq('work_date', date).eq('shift', shift), q().lte('work_date', pd)]).then(([prev, here, ever]) => {
      setPrevGap(!prev.count && !here.count && ever.count ? { date: pd, shift: ps, label: `${ps === 'DAY' ? 'day' : 'night'} shift of ${dShort(pd)}` } : null); });
  }, [factory, machine.id, date, shift, init.id]);
  const [rtext, setRtext] = useState(() => { const r = rolls.find(x => x.id === init.roller); return r ? rLabel(r) : ''; }); const [op, setOp] = useState(init.operator ?? '');
  const [t, setT] = useState<Record<string, string>>(init.tools ?? {}); const [note, setNote] = useState(init.note ?? ''); const [wt, setWt] = useState(init.weight ?? '');
  const [batch, setBatch] = useState(init.batch ?? ''); const [heat, setHeat] = useState(init.heat ?? '');
  const [wire, setWire] = useState(init.wire ?? ''); const [wireTyped, setWireTyped] = useState(!!init.id); const [rates, setRates] = useState<Record<string, number>>({});
  useEffect(() => { rpcData<{ roller_id: string; rollers_per_kg: number | null }[]>('roller_rates_list', { p_factory: factory }).then(({ data }) => { const m: Record<string, number> = {}; (data ?? []).forEach(x => { if (x.rollers_per_kg != null) m[x.roller_id] = Number(x.rollers_per_kg); }); setRates(m); }); }, [factory]);
  const [addingSize, setAddingSize] = useState(false); const [newSize, setNewSize] = useState(''); const [newParty, setNewParty] = useState('');
  const [adding, setAdding] = useState(false); const [newOp, setNewOp] = useState(''); const [busy, setBusy] = useState(false);
  const sorted = [...rolls].sort((a, b) => rLabel(a).localeCompare(rLabel(b), undefined, { numeric: true }));
  const bySize = rolls.filter(r => lower(r.roller_size) === lower(rtext));   // a bare size counts only when one party has it
  const exact = rolls.find(r => lower(rLabel(r)) === lower(rtext)) ?? (bySize.length === 1 ? bySize[0] : undefined);   // typed or picked from the list
  const matches = lower(rtext) ? sorted.filter(r => lower(rLabel(r)).includes(lower(rtext))) : [];
  const chosen = exact?.id ?? (matches.length === 1 ? matches[0].id : '');
  const chosenRoll = rolls.find(r => r.id === chosen);
  useEffect(() => {   // wire size: filled in from the last line of the same size on this header, until someone types it
    if (wireTyped || !chosen) return;
    supabase.from('shift_entries_live').select('wire_size').eq('factory_id', factory).eq('machine_id', machine.id).eq('roller_id', chosen).eq('status', 'RAN').not('wire_size', 'is', null)
      .order('work_date', { ascending: false }).order('created_at', { ascending: false }).limit(1)
      .then(({ data }) => setWire(((data ?? []) as unknown as { wire_size: string }[])[0]?.wire_size ?? ''));
  }, [factory, machine.id, chosen, wireTyped]);
    const rate = chosen && init.rate && chosen === init.roller ? Number(init.rate) : chosen ? rates[chosen] : undefined;   // an edited line keeps the rate it was entered with
  const kg = parseFloat(wt.replace(/,/g, '')); const calc = rate && kg > 0 ? Math.round(kg * rate) : null;
    const [stock, setStock] = useState<InventoryStock[]>([]); const [pk, setPk] = useState<Record<string, Record<string, string>>>(init.picks ?? {});
  useEffect(() => { if (!chosen) { setStock([]); return; } supabase.from('inventory_stock').select('*').eq('factory_id', factory).eq('roller_id', chosen).then(({ data }) => setStock((data ?? []) as unknown as InventoryStock[])); }, [factory, chosen]);
  // Sizes in stock for this roller and tool. An entry being edited gets back what it used, so that counts as available too.
  const sizes = (k: string): [string, number][] => { const a: Record<string, number> = {}; stock.filter(x => x.tool_type === k).forEach(x => { a[x.dim_key] = (a[x.dim_key] ?? 0) + Number(x.qty); });
    if (chosen === init.roller) Object.entries(init.picks?.[k] ?? {}).forEach(([d, q]) => { a[d] = (a[d] ?? 0) + num(q); });
    return Object.entries(a).filter(([, n]) => n > 0).sort(([x], [y]) => x.localeCompare(y)); };
const ambiguous = (k: string) => num(t[k] ?? '') > 0 && sizes(k).length > 1 && !(TOOL_LIFE && TRACKED.includes(k));   // only ask when there is a real choice
  const pv = (k: string, d: string) => pk[k]?.[d] ?? '';
  const setPv = (k: string, d: string, v: string) => setPk({ ...pk, [k]: { ...(pk[k] ?? {}), [d]: v } });
  const pickedSum = (k: string) => sizes(k).reduce((a, [d]) => a + num(pv(k, d)), 0);
  const need = (k: string) => Math.min(num(t[k] ?? ''), sizes(k).reduce((a, [, n]) => a + n, 0));   // stock that cannot cover the count is recorded as short
  
    // Tool life: the tools already on this machine, and the rows of this line (an edited line starts from what was saved)
  const [onTools, setOnTools] = useState<Record<string, OnTool>>({}); const [loadedOn, setLoadedOn] = useState(false);
  // One plan per tracked tool type: the tool at the start, the changes by container weight, and the tool at the end
  const [plans, setPlans] = useState<Record<string, Plan>>(() => Object.fromEntries(Object.entries(init.toolRows ?? {}).map(([tt, rs]) => [tt, planFromRows(rs)])));
  useEffect(() => { if (!TOOL_LIFE) return; setLoadedOn(false);
    supabase.from('tool_life').select('*').eq('factory_id', factory).eq('machine_id', machine.id).eq('status', 'ON').then(({ data }) => {
      const o: Record<string, OnTool> = {};
      ((data ?? []) as unknown as ToolLife[]).forEach(x => { o[x.tool_type] = { id: x.id, roller_id: x.roller_id, dim_key: x.dim_key, kg: Number(x.kg), rollers: Number(x.rollers) }; });
      setOnTools(o); setLoadedOn(true); }); }, [factory, machine.id]);
  useEffect(() => { if (!TOOL_LIFE || !loadedOn) return;
    setPlans(cur => { const n = { ...cur }; TRACKED.forEach(tt => { if (!n[tt]) n[tt] = blankPlan(onTools[tt]?.id ?? null); }); return n; }); }, [loadedOn, onTools]);
  const setPlan = (tt: string, patch: Partial<Plan>) => setPlans({ ...plans, [tt]: { ...(plans[tt] ?? blankPlan(null)), ...patch } });
  const setChange = (tt: string, i: number, patch: Partial<Change>) => { const p = plans[tt]; if (p) setPlan(tt, { changes: p.changes.map((c, j) => j === i ? { ...c, ...patch } : c) }); };
  // The tool left on the machine is for another roller size: it must come off with 0 kg (the size changed on this header)
  const otherSize = (tt: string) => { const p = plans[tt]; const on = onTools[tt]; return !!(p?.prev && on && on.id === p.prev && chosen && on.roller_id !== chosen); };
  const effPlan = (tt: string): Plan | null => { const p = plans[tt]; return !p ? null : otherSize(tt) ? { ...p, start: 'CHANGED' } : p; };
  const effRows = (tt: string): TRow[] => { const p = effPlan(tt); return p && kg > 0 ? planRows(p, kg) : []; };
    const addSize = async () => {   // any roller size can be entered, even if no tools were ever ordered for it
    const name = newSize.trim().replace(/\s+/g, ' '); const party = newParty.trim().replace(/\s+/g, ' ');
    if (!name) put('newsize', 'Type the roller size.');
    if (!party) put('newparty', 'Type the party name. The same size can be for different parties.');
    if (!name || !party) return;
    const close = () => { setAddingSize(false); setNewSize(''); setNewParty(''); };
    const have = rolls.find(r => lower(r.roller_size) === lower(name) && lower(r.party_name ?? '') === lower(party));
    if (have) { setRtext(rLabel(have)); close(); put('info:roller', `“${rLabel(have)}” is already in the list, so it is now selected.`); return; }
    const { data, error } = await supabase.from('roller_master').insert({ roller_size: name, party_name: party, factory_id: factory }).select('*').maybeSingle();
    if (error) { put('newsize', error.code === '23505' ? 'This size for this party already exists. Search for it in the list.' : `Could not add: ${error.message}`); return; }
    put('info:roller', `Added roller size “${name} · ${party}” and selected it.`); close(); reloadRolls();
    if (data) setRtext(`${name} · ${party}`);
  };
  const addOp = async () => {
    if (!newOp.trim()) { put('newop', 'Type the operator’s name.'); return; }
    const { data, error } = await supabase.from('header_operators').insert({ factory_id: factory, name: newOp.trim() }).select('*').maybeSingle();
    if (error) { put('newop', error.code === '23505' ? 'That operator is already in the list.' : `Could not save: ${error.message}`); return; }
    put('info:op', `Added operator “${newOp.trim()}” and selected them.`); setNewOp(''); setAdding(false); reloadOps();
    if (data) setOp((data as unknown as HeaderOperator).id);
  };
    const { errs, fail, put, root, onFieldChange } = useFormErrors();
  const [openAt, setOpenAt] = useState<{ date: string; shift: Shift } | null>(null);   // the later line to fix first
  const nFix = Object.keys(errs).filter(k => k !== 'form').length;
  const save = async () => {
    setOpenAt(null);
    const E: Errs = {};   // every problem is collected, so all of them show at once, each next to its own box
    if (!chosen) E.roller = rtext.trim() && matches.length > 1 ? 'More than one size matches. Pick one from the list.' : rtext.trim() ? 'No roller size matches. Check it, or add it as a new size.' : 'Choose the roller size.';
    else if (!rate) E.roller = 'Rollers per kg is not set for this roller size. Ask the owner to set it.';
    if (!op) E.op = 'Choose the operator, or add a new one.';
    if (!(kg > 0)) E.weight = 'Enter the weight of the rollers forged, in kg.';
    if (!batch.trim()) E.batch = 'Enter the batch number.';
    if (!heat.trim()) E.heat = 'Enter the heat number.';
    if (wire.trim().length > 40) E.wire = 'Wire size can be at most 40 characters.';
    const tools: Record<string, number> = {}; TOOLS.forEach(k => { if (TOOL_LIFE && TRACKED.includes(k)) return; const q = num(t[k] ?? ''); if (q > 0) tools[k] = q; });
    for (const k of TOOLS) {
      if (!ambiguous(k)) continue;
      const over = sizes(k).find(([d, n]) => num(pv(k, d)) > n);
      if (over) E[`pick:${k}`] = `Only ${over[1]} of that ${tn(k)} size in stock.`;
      else if (pickedSum(k) !== need(k)) E[`pick:${k}`] = `Choose which size of ${tn(k)} was used. The numbers must add up to ${need(k)}.`;
    }
    if (TOOL_LIFE && kg > 0) {
      for (const tt of TRACKED) {
        const pl = effPlan(tt); if (!pl) { E[`tool:${tt}`] = `Still loading the ${tn(tt)} on this machine. Try again in a moment.`; continue; }
        const rows = effRows(tt); const why = planProblem(pl, kg) || problem(tn(tt), rows, kg, onTools[tt], chosen);
        if (why) E[`tool:${tt}`] = why;
        else if (rows.some(r => !r.tool_id && r.dim_key === null && sizes(tt).length > 1)) E[`tool:${tt}`] = `Choose the size of the new ${tn(tt)}.`;
      }
    }
    if (Object.keys(E).length) { fail(E); return; }
    fail({});
    const picks: Record<string, { dim_key: string; qty: number }[]> = {};
    TOOLS.forEach(k => { if (ambiguous(k)) picks[k] = sizes(k).map(([d]) => ({ dim_key: d, qty: num(pv(k, d)) })).filter(x => x.qty > 0); });
    setBusy(true);
    // shift_line_save = the normal save + the wire size + the automatic Off machine record when the header changed size (migration 44)
    const { data, error } = await rpcData<{ id: string; short: Record<string, number> }>('shift_line_save', { p_id: init.id ?? null, p_factory: factory, p_date: date, p_shift: shift, p_machine: machine.id, p_roller: chosen, p_operator: op, p_tools: tools, p_note: note, p_weight: kg, p_batch: batch.trim(), p_heat: heat.trim(), p_picks: picks, p_toolrows: TOOL_LIFE ? TRACKED.flatMap(tt => toolPayload(tt, effRows(tt))) : null, p_wire: wire.trim() || null });
    setBusy(false);
        if (error) { fail({ form: `Could not save: ${error.message}` }); setOpenAt(openHint(error.hint)); return; }
    const short = Object.entries(data?.short ?? {});
    setMsg(short.length ? `Saved. Stock was short for ${short.map(([k, q]) => `${tn(k)} (${q})`).join(', ')}. Please check your stock.` : 'Saved.');
    window.dispatchEvent(new Event('stock-check')); onSaved();
  };
  const opName = ops.find(o => o.id === op)?.name;
  const toolWords = TOOL_LIFE ? TRACKED.map(tt => { const p = effPlan(tt); if (!p) return ''; const n = p.changes.length;
    return `${tn(tt)}${n ? ` changed ${n === 1 ? 'once' : `${n} times`},` : ''} ${p.end === 'ON' ? 'still running' : p.end === 'WORN_OUT' ? 'worn out' : 'taken off'} at the end`; }).filter(Boolean) : [];
  const summary = [mname(machine.id), chosenRoll ? chosenRoll.roller_size : 'no roller size yet', opName ?? 'no operator yet', kg > 0 ? `${kg} kg` : 'no weight yet'].join(' · ') + (calc != null ? ` = ${calc.toLocaleString('en-IN')} rollers` : '') + (toolWords.length ? ` · ${toolWords.join(' · ')}` : '');
  const others = TOOLS.filter(k => !(TOOL_LIFE && TRACKED.includes(k)));
  return (<div ref={root} onChange={onFieldChange} onKeyDown={enterTo(save, busy)} className="rounded-xl bg-slate-800 p-3 space-y-3">
    <h4 className="text-xl font-extrabold">{init.id ? 'Edit entry' : 'New entry'} · {mname(machine.id)}</h4>

    <Step n={1} title="What ran">
      <div className="grid sm:grid-cols-2 gap-3">
        <div data-k="roller"><label className="block"><span className={lbl}>Roller size</span>
          <input list={`sizes-${machine.id}`} className={inp + ring(errs, 'roller')} placeholder="Type to search, then pick" value={rtext} onChange={e => setRtext(e.target.value)}/></label>
          <datalist id={`sizes-${machine.id}`}>{sorted.map(r => <option key={r.id} value={rLabel(r)}/>)}</datalist>
          {chosenRoll ? <div className="mt-1 text-sm font-semibold text-green-400">✓ {rLabel(chosenRoll)}</div>
            : rtext.trim() && <div className="mt-1 text-sm text-amber-300">{matches.length > 1 ? `${matches.length} sizes match. Pick one from the list.` : 'No size matches.'}</div>}
          <Err errs={errs} k="roller"/><Err errs={errs} k="info:roller" tone="info"/>
          <button className="mt-1 text-amber-300 font-bold underline min-h-10" onClick={() => setAddingSize(!addingSize)}>+ New roller size</button></div>
        <div data-k="op"><label className="block"><span className={lbl}>Operator</span><select className={inp + ring(errs, 'op')} value={op} onChange={e => setOp(e.target.value)}><option value="">Choose operator</option>{ops.filter(o => o.active || o.id === op).map(o => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>
          <Err errs={errs} k="op"/><Err errs={errs} k="info:op" tone="info"/>
          <button className="mt-1 text-amber-300 font-bold underline min-h-10" onClick={() => setAdding(!adding)}>+ New operator</button></div></div>
      {addingSize && <div className="space-y-2" onKeyDown={enterTo(addSize)}><div className="flex gap-2 flex-wrap items-start"><label className="block flex-1 min-w-[12rem]" data-k="newsize"><span className={lbl}>New roller size</span><input className={inp + ring(errs, 'newsize')} value={newSize} onChange={e => setNewSize(e.target.value)}/><Err errs={errs} k="newsize"/></label>
        <label className="block flex-1 min-w-[12rem]" data-k="newparty"><span className={lbl}>Party name</span><input list={`parties-${machine.id}`} className={inp + ring(errs, 'newparty')} value={newParty} onChange={e => setNewParty(e.target.value)}/><Err errs={errs} k="newparty"/></label>
        <datalist id={`parties-${machine.id}`}>{Array.from(new Set(rolls.map(r => r.party_name).filter((p): p is string => !!p))).sort().map(p => <option key={p} value={p}/>)}</datalist>
        <button className={btn + ' mt-6'} onClick={addSize}>Add</button></div>
        {newSize.trim() && rolls.some(r => lower(r.roller_size) === lower(newSize)) && <p className="text-amber-300 text-sm font-semibold">This size is already in the list for: {rolls.filter(r => lower(r.roller_size) === lower(newSize)).map(r => r.party_name || 'no party name').join(', ')}. Add it again only for a different party.</p>}</div>}
      {adding && <div className="flex gap-2 flex-wrap items-end" onKeyDown={enterTo(addOp)}><label className="block flex-1 min-w-[12rem]" data-k="newop"><span className={lbl}>New operator’s name</span><input className={inp + ring(errs, 'newop')} value={newOp} onChange={e => setNewOp(e.target.value)}/><Err errs={errs} k="newop"/></label><button className={btn} onClick={addOp}>Add</button></div>}
    </Step>

    <Step n={2} title="How much">
      <div className="flex gap-4 flex-wrap items-end">
        <label className="block w-48" data-k="weight"><span className={lbl}>Weight forged (kg)</span><input inputMode="decimal" className={inp + ring(errs, 'weight')} value={wt} onChange={e => setWt(e.target.value)}/></label>
        <div className="pb-3 text-lg">{calc != null ? <><span className="text-slate-400">= </span><b className="text-2xl text-amber-300">{calc.toLocaleString('en-IN')}</b> rollers <span className="text-sm text-slate-400">({rate} per kg)</span></>
          : !chosen ? <span className="text-slate-400">Choose the roller size to see the roller count</span>
          : !rate ? <span className="font-bold text-red-400">Rollers per kg not set for this size. Ask the owner.</span>
          : <span className="text-slate-400">Enter the weight to see the roller count</span>}</div></div>
      <Err errs={errs} k="weight"/>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-w-3xl">
        <label className="block" data-k="batch"><span className={lbl}>Batch no.</span><input autoCapitalize="characters" className={inp + ring(errs, 'batch')} value={batch} onChange={e => setBatch(e.target.value)}/><Err errs={errs} k="batch"/></label>
        <label className="block" data-k="heat"><span className={lbl}>Heat no.</span><input autoCapitalize="characters" className={inp + ring(errs, 'heat')} value={heat} onChange={e => setHeat(e.target.value)}/><Err errs={errs} k="heat"/></label>
        <label className="block" data-k="wire"><span className={lbl}>Wire size</span><input className={inp + ring(errs, 'wire')} value={wire} onChange={e => { setWire(e.target.value); setWireTyped(true); }}/><Err errs={errs} k="wire"/></label></div>
    </Step>

    <Step n={3} title="Tools">
      {TOOL_LIFE && <>{prevGap && <div className="rounded-lg bg-amber-400/10 border border-amber-500 px-3 py-2 space-y-2">
          <div className="text-amber-300 font-semibold">⚠ The {prevGap.label} for {mname(machine.id)} is not entered yet. Enter it first, so the tool left running on this header is right. If the header did not run, mark it “Not running” there.</div>
          {goShift && <button className={btn2} onClick={() => goShift(prevGap.date, prevGap.shift)}>Open the {prevGap.label}</button>}</div>}
        <ToolGuide/></>}
      {TOOL_LIFE && TRACKED.map(tt => {
        const on = onTools[tt]; const p = effPlan(tt); const forced = otherSize(tt);
        const msg = kg > 0 && p ? (planProblem(p, kg) || problem(tn(tt), effRows(tt), kg, on, chosen)) : '';
        const sizePick = (val: string | null, set: (v: string | null) => void, what: string) => sizes(tt).length > 1
          ? <label className="block max-w-md"><span className={lbl}>Size of the {what}</span><select className={inp} value={val === null ? '__none' : val} onChange={e => set(e.target.value === '__none' ? null : e.target.value)}><option value="__none">Choose the size</option>{sizes(tt).map(([d, n]) => <option key={d} value={d}>{d || '(no size recorded)'} · {n} in stock</option>)}</select></label>
          : <div className="text-sm text-slate-400">Size: {val ?? (sizes(tt)[0] ? (sizes(tt)[0][0] || '(no size recorded)') : 'no stock recorded')}</div>;
        const segs = p && kg > 0 && !planProblem(p, kg) ? segments(p, kg) : [];
        return (<div key={tt} data-k={`tool:${tt}`} className="rounded-xl border border-slate-700 p-3 space-y-4">
          <div className="font-bold text-amber-300 text-xl">{tn(tt)}</div>
          {!p ? <div className="text-slate-400">Loading the tools on this machine…</div> : <>
            <div className="space-y-2"><div className="font-bold">① Start of the shift</div>
              {p.prev ? <>
                <div className="text-sky-400">{on && on.id === p.prev ? `Left running on this header: ${on.dim_key || 'size not recorded'} · ${on.kg} kg and ${on.rollers.toLocaleString('en-IN')} rollers so far` : `The ${tn(tt)} that was on this header`}</div>
                {forced ? <div className="rounded-lg bg-amber-400/10 border border-amber-500 px-3 py-2 text-amber-300 font-semibold">It was for size {rolls.find(r => r.id === on?.roller_id)?.roller_size ?? 'another size'}. It is taken off now with 0 kg, and a new one goes on for this size.</div>
                  : <Choice opts={[['KEPT', 'Kept using it'], ['CHANGED', 'Changed it before forging']]} val={p.start} set={v => setPlan(tt, { start: v as Plan['start'] })}/>}
                {p.start === 'CHANGED' || forced ? <>
                  <div><div className={lbl}>The old {tn(tt)} was</div><Choice opts={OFF_OPTS} val={p.startOld} set={v => setPlan(tt, { startOld: v as Off })} warn="WORN_OUT"/></div>
                  {sizePick(p.firstDim, v => setPlan(tt, { firstDim: v }), `new ${tn(tt)}`)}</> : null}
              </> : <><div className="font-semibold">No {tn(tt)} was running, so a new one was put on at the start.</div>{sizePick(p.firstDim, v => setPlan(tt, { firstDim: v }), `new ${tn(tt)}`)}</>}</div>

            <div className="space-y-2"><div className="font-bold">② Changed during the shift?</div>
              {!p.changes.length && <div className="text-sm text-slate-400">No change. If the operator changed it, tap the button and enter the container weight at that time.</div>}
              {p.changes.map((c, i) => (<div key={i} className="rounded-lg bg-slate-800 p-3 space-y-2">
                <div className="flex gap-3 flex-wrap items-end">
                  <label className="block w-56"><span className={lbl}>Change {i + 1}: container weight (kg)</span><input inputMode="decimal" className={inp} value={c.at} onChange={e => setChange(tt, i, { at: e.target.value })}/></label>
                  <div><div className={lbl}>The {tn(tt)} taken off was</div><Choice opts={OFF_OPTS} val={c.old} set={v => setChange(tt, i, { old: v as Off })} warn="WORN_OUT"/></div></div>
                {sizePick(c.dim, v => setChange(tt, i, { dim: v }), `new ${tn(tt)}`)}
                <button className="text-red-400 font-bold underline min-h-10" onClick={() => setPlan(tt, { changes: p.changes.filter((_, j) => j !== i) })}>Remove this change</button></div>))}
              <button className={btn2} onClick={() => setPlan(tt, { changes: [...p.changes, { at: '', old: 'WORN_OUT', dim: null }] })}>＋ {tn(tt)} changed during the shift</button></div>

            <div className="space-y-2"><div className="font-bold">③ End of the shift: the {tn(tt)} on the header is</div>
              <Choice opts={END_OPTS} val={p.end} set={v => setPlan(tt, { end: v as Outcome })} warn="WORN_OUT"/></div>

            {segs.length > 0 && <div className="rounded-lg bg-slate-800 px-3 py-2 space-y-1"><div className="text-sm font-semibold text-slate-300">What will be recorded</div>
              {segs.map((g, i) => { const k = n2(g.to - g.from); const oldOff = i === 0 && !!p.prev && (p.start === 'CHANGED' || forced); const no = i + 1 - (p.prev && (p.start === 'CHANGED' || forced) ? 1 : 0);
                return <div key={i} className="text-sky-400">{oldOff ? `Old ${tn(tt)}: 0 kg in this shift` : `${tn(tt)} ${no}${g.before ? ' (from before)' : ''}: ${n2(g.from)} → ${n2(g.to)} kg = ${k} kg${rate ? ` ≈ ${Math.round(k * rate).toLocaleString('en-IN')} rollers` : ''}`} · {OUTCOME_LABEL[g.outcome]}</div>; })}</div>}
          </>}
          {msg && !errs[`tool:${tt}`] && <div className="text-red-400 text-sm font-semibold">{msg}</div>}
          <Err errs={errs} k={`tool:${tt}`}/>
        </div>);
      })}
      <div><div className="text-sm font-semibold text-slate-300 mb-1">{TOOL_LIFE ? 'Other tools worn out in this line' : 'Tools worn out in this line'}</div>
        <div className="flex gap-3 flex-wrap">{others.map(k => <label key={k} className="block w-36"><span className="block text-sm text-slate-400 mb-1">{tn(k)}</span><input inputMode="numeric" className={inp} placeholder="0" value={t[k] ?? ''} onChange={e => setT({ ...t, [k]: e.target.value })}/></label>)}</div></div>
      {TOOLS.filter(ambiguous).map(k => (<div key={k} data-k={`pick:${k}`} className="rounded-xl border border-slate-700 p-3 space-y-2">
        <div className="font-bold text-amber-300">Which size of {tn(k)} was used? <span className="font-normal text-slate-300">Chosen {pickedSum(k)} of {need(k)}</span></div>
        <Err errs={errs} k={`pick:${k}`}/>
        {sizes(k).map(([d, n]) => (<div key={d} className="flex items-center gap-2 flex-wrap">
          <span className="flex-1 min-w-[12rem]"><span className="block">{d || '(no size recorded)'}</span><span className="block text-sm text-slate-400">{n} in stock</span></span>
          <button className={btn2} onClick={() => setPv(k, d, String(Math.max(0, Math.min(n, need(k) - (pickedSum(k) - num(pv(k, d)))))))}>All</button>
          <input aria-label={`${tn(k)} ${d || 'size'} used`} inputMode="numeric" className={`${inp} !w-24`} value={pv(k, d)} onChange={e => setPv(k, d, e.target.value)}/></div>))}
      </div>))}
    </Step>

    <Step n={4} title="Remarks (optional)">
      <input aria-label="Remarks" className={inp} placeholder="Anything the owner should know" value={note} onChange={e => setNote(e.target.value)}/>
    </Step>

    <div className="rounded-xl border-2 border-slate-700 bg-slate-900 p-3 space-y-3">
      <div className="text-lg"><span className="text-slate-400">Check: </span><b>{summary}</b></div>
      <Err errs={errs} k="form"/>
      {openAt && goShift && <button className={btn2} onClick={() => goShift(openAt.date, openAt.shift)}>{openLabel(openAt)}</button>}
      {nFix > 0 && <div className="text-red-400 font-bold">⚠ Not saved yet. Please fix the {nFix} {nFix === 1 ? 'box' : 'boxes'} marked in red above.</div>}
      <div className="flex gap-2 flex-wrap"><button className={btn} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save entry'}</button><button className={btn2} onClick={onCancel}>Cancel</button></div></div>
  </div>);
}

// ---- The Shift Sheet screen ----
// ---- Total of both shifts for one date (read only) ----
function DayTotal({ factory, date, machines, rolls, ops, pick }: { factory: string; date: string; machines: HeaderMachine[]; rolls: RollerMaster[]; ops: HeaderOperator[]; pick: (s: Shift) => void }) {
  const [rows, setRows] = useState<ShiftEntry[]>([]); const [sheets, setSheets] = useState<SheetRow[]>([]); const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true; setReady(false);
    Promise.all([
      supabase.from('shift_entries_live').select('*').eq('factory_id', factory).eq('work_date', date).order('created_at'),
      supabase.from('shift_sheets').select('*').eq('factory_id', factory).eq('work_date', date)]).then(([e, s]) => {
      if (!live) return;
      setRows((e.data ?? []) as unknown as ShiftEntry[]); setSheets((s.data ?? []) as unknown as SheetRow[]); setReady(true);
    });
    return () => { live = false; };
  }, [factory, date]);
  const sizeOf = new Map(rolls.map(r => [r.id, r.roller_size])); const opName = new Map(ops.map(o => [o.id, o.name]));
  const n0 = (v: number) => v.toLocaleString('en-IN'); const kgOf = (l: ShiftEntry[]) => l.reduce((a, e) => a + Number(e.weight_kg ?? 0), 0);
  const rollOf = (l: ShiftEntry[]) => l.reduce((a, e) => a + e.rollers_forged, 0);
  const of = (sh: Shift, m?: string) => rows.filter(e => e.shift === sh && (!m || e.machine_id === m));
  /* Utilisation = rollers ÷ header capacity; one shift is half the daily capacity (same as Records → Production table). A header without a capacity is left out. */
  const capOf = new Map(machines.map(m => [m.id, m.daily_capacity ?? 0]));
  const util = (l: ShiftEntry[], shifts: number) => { const caps = machines.filter(m => capOf.get(m.id)); const ids = new Set(caps.map(m => m.id));
    const cap = caps.reduce((a, m) => a + (m.daily_capacity as number), 0) / 2 * shifts; return cap > 0 ? rollOf(l.filter(e => ids.has(e.machine_id))) / cap * 100 : null; };
  const U = ({ v }: { v: number | null }) => v == null ? <span className="text-slate-500">—</span> : <span className={`font-bold ${v >= 85 ? 'text-green-400' : v >= 60 ? 'text-amber-300' : 'text-red-400'}`}>{v.toFixed(1)}%</span>;
  const td = 'px-3 py-2 align-top whitespace-nowrap';
  const box = (sh: Shift, title: string) => { const l = of(sh); const done = sheets.find(s => s.shift === sh)?.completed_at;
    return (<div className="rounded-xl bg-slate-900 border border-slate-800 p-4 space-y-1">
      <div className="text-lg font-bold text-slate-300">{title}</div>
      <div><b className="text-3xl text-amber-300">{n0(rollOf(l))}</b> <span className="text-xl">rollers</span> <span className="text-slate-400">· {n0(kgOf(l))} kg</span></div>
      <div className="text-lg">Utilisation <U v={util(l, 1)}/></div>
      <div className={`text-sm font-semibold ${done ? 'text-green-400' : 'text-slate-400'}`}>{done ? `✔ Sheet complete · ${fmt(done)}` : 'Sheet not complete yet'}</div>
      <button className="text-amber-300 font-bold underline min-h-10" onClick={() => pick(sh)}>Open the {sh === 'DAY' ? 'day' : 'night'} sheet</button></div>); };
  /* one table row per sheet line; a shift with no line gets a "No entry" row */
  const lineRow = (m: HeaderMachine, sh: Shift, e: ShiftEntry | null, first: boolean, span: number) => { const cap = capOf.get(m.id) ?? 0;
    return (<tr key={`${m.id}${sh}${e?.id ?? 'none'}`} className="border-t border-slate-800">
      {first && <td rowSpan={span} className={td + ' font-extrabold text-xl border-r border-slate-800'}>{mname(m.id)}</td>}
      <td className={td}>{sh === 'DAY' ? '☀ Day' : '🌙 Night'}</td>
      {!e ? <><td colSpan={5} className={td + ' text-amber-300 font-semibold'}>No entry</td><td className={td}>—</td><td className={td}>—</td><td className={td}><U v={null}/></td></>
        : e.status === 'NOT_RUNNING' ? <><td colSpan={5} className={td + ' text-slate-400'}>Not running{e.note ? `: ${e.note}` : ''}</td><td className={td}>0</td><td className={td}>—</td><td className={td}><U v={cap ? 0 : null}/></td></>
        : <><td className={td + ' font-bold'}>{rollerLabel(factory, sizeOf.get(e.roller_id ?? '') ?? '—')}</td><td className={td}>{e.operator_id ? opName.get(e.operator_id) ?? 'Operator' : 'No operator'}</td>
          <td className={td}>{e.batch_no || '—'}</td><td className={td}>{e.heat_no || '—'}</td><td className={td}>{e.wire_size || '—'}</td>
          <td className={td + ' font-bold'}>{n0(e.rollers_forged)}</td><td className={td}>{e.weight_kg != null ? n0(Number(e.weight_kg)) : '—'}</td><td className={td}><U v={cap ? e.rollers_forged / (cap / 2) * 100 : null}/></td></>}</tr>); };
  const totalRow = (label: string, l: ShiftEntry[], u: number | null, strong: boolean) => (<tr className={`border-t-2 border-slate-700 bg-slate-800 ${strong ? 'font-extrabold text-xl' : 'font-bold'}`}>
    <td colSpan={7} className={td}>{label}</td><td className={td + ' text-amber-300'}>{n0(rollOf(l))}</td><td className={td}>{n0(kgOf(l))}</td><td className={td}><U v={u}/></td></tr>);
  if (!ready) return <p className="text-slate-400 text-lg py-6 text-center">Loading…</p>;
  return (<div className="space-y-4">
    <div className="grid sm:grid-cols-3 gap-3">
      {box('DAY', '☀ Day shift')}{box('NIGHT', '🌙 Night shift')}
      <div className="rounded-xl bg-slate-900 border-2 border-amber-400 p-4 space-y-1"><div className="text-lg font-bold text-slate-300">Σ Both shifts</div>
        <div><b className="text-3xl text-amber-300">{n0(rollOf(rows))}</b> <span className="text-xl">rollers</span> <span className="text-slate-400">· {n0(kgOf(rows))} kg</span></div>
        <div className="text-lg">Utilisation <U v={util(rows, 2)}/></div></div></div>
    <div className="overflow-x-auto rounded-xl border border-slate-800"><table className="w-full min-w-[1000px] text-left text-lg">
      <thead className="bg-slate-800 text-sm text-slate-300"><tr>{['Header', 'Shift', 'Roller size', 'Operator', 'Batch no', 'Heat no', 'Wire', 'Rollers', 'Kg', 'Utilisation'].map(h => <th key={h} className={td}>{h}</th>)}</tr></thead>
      <tbody>{machines.map(m => { const d = of('DAY', m.id); const n = of('NIGHT', m.id); const span = Math.max(d.length, 1) + Math.max(n.length, 1) + 1; const cap = capOf.get(m.id) ?? 0;
        const lines: [Shift, ShiftEntry | null][] = [...(d.length ? d.map(e => ['DAY', e] as [Shift, ShiftEntry]) : [['DAY', null] as [Shift, null]]), ...(n.length ? n.map(e => ['NIGHT', e] as [Shift, ShiftEntry]) : [['NIGHT', null] as [Shift, null]])];
        return [...lines.map(([sh, e], i) => lineRow(m, sh, e, i === 0, span)),
          <tr key={m.id + 'tot'} className="border-t border-slate-700 bg-slate-950/40 font-bold"><td colSpan={6} className={td + ' text-slate-300'}>{mname(m.id)} · both shifts</td>
            <td className={td + ' text-amber-300'}>{n0(rollOf([...d, ...n]))}</td><td className={td}>{n0(kgOf([...d, ...n]))}</td><td className={td}><U v={cap ? rollOf([...d, ...n]) / cap * 100 : null}/></td></tr>]; })}
        {totalRow('☀ Day shift total', of('DAY'), util(of('DAY'), 1), false)}
        {totalRow('🌙 Night shift total', of('NIGHT'), util(of('NIGHT'), 1), false)}
        {totalRow('Σ Both shifts total', rows, util(rows, 2), true)}</tbody></table></div>
    <p className="text-sm text-slate-400">Utilisation = rollers made ÷ the header’s capacity (one shift is half its daily capacity). A header that did not run counts as 0% in the totals. “—” means no capacity is set for that header.</p>
  </div>);
}

function EnterSheet({ factory, isOwner }: { factory: string; isOwner: boolean }) {
  const d0 = defaultShift();
  const [date, setDate] = useState(d0.date); const [shift, setShift] = useState<Shift>(d0.shift); const [both, setBoth] = useState(false);
  const [machines, setMachines] = useState<HeaderMachine[]>([]); const [rolls, setRolls] = useState<RollerMaster[]>([]); const [ops, setOps] = useState<HeaderOperator[]>([]);
  const [entries, setEntries] = useState<ShiftEntry[]>([]); const [tools, setTools] = useState<Record<string, ShiftTool[]>>({}); const [toolUse, setToolUse] = useState<Record<string, UseRow[]>>({});
  const [sheet, setSheet] = useState<SheetRow | null>(null); const [settings, setSettings] = useState<ShiftSettings>(FALLBACK);
  const [defs, setDefs] = useState<Record<string, { roller?: string; operator?: string }>>({});
    const [form, setForm] = useState<{ machine: string; init: Init } | null>(null); const [msg, setMsg] = useState(''); const [del, setDel] = useState(''); const [delOpen, setDelOpen] = useState<{ date: string; shift: Shift } | null>(null); const [busy, setBusy] = useState(false); const [nr, setNr] = useState<string | null>(null); const [nrText, setNrText] = useState(''); const pe = useFormErrors();
  const loadOps = useCallback(async () => {
    const { data } = await supabase.from('header_operators').select('*').eq('factory_id', factory).order('name');
    setOps((data ?? []) as unknown as HeaderOperator[]);
  }, [factory]);
  const loadRolls = useCallback(async () => {
    const { data } = await supabase.from('roller_master').select('*').eq('factory_id', factory);
    setRolls(((data ?? []) as unknown as RollerMaster[]).sort((a, b) => a.roller_size.localeCompare(b.roller_size, undefined, { numeric: true })));
  }, [factory]);
  const load = useCallback(async () => {
    if (!factory) return;
    const [m, r, e, sh, st, rc] = await Promise.all([
      supabase.from('header_machines').select('*').eq('factory_id', factory),
      supabase.from('roller_master').select('*').eq('factory_id', factory),
      supabase.from('shift_entries_live').select('*').eq('factory_id', factory).eq('work_date', date).eq('shift', shift).order('created_at'),
      supabase.from('shift_sheets').select('*').eq('factory_id', factory).eq('work_date', date).eq('shift', shift).maybeSingle(),
      supabase.from('shift_settings').select('*').eq('id', 1).maybeSingle(),
      supabase.from('shift_entries_live').select('machine_id, roller_id, operator_id, created_at').eq('factory_id', factory).eq('status', 'RAN').order('created_at', { ascending: false }).limit(150)]);
    setMachines(((m.data ?? []) as unknown as HeaderMachine[]).sort((a, b) => mname(a.id).localeCompare(mname(b.id), undefined, { numeric: true })));
    setRolls(((r.data ?? []) as unknown as RollerMaster[]).sort((a, b) => a.roller_size.localeCompare(b.roller_size, undefined, { numeric: true })));
    const ent = (e.data ?? []) as unknown as ShiftEntry[]; setEntries(ent);
    setSheet((sh.data as unknown as SheetRow | null) ?? null); if (st.data) setSettings(st.data as unknown as ShiftSettings);
    const d: Record<string, { roller?: string; operator?: string }> = {};
    ((rc.data ?? []) as unknown as { machine_id: string; roller_id: string | null; operator_id: string | null }[]).forEach(x => { if (!d[x.machine_id]) d[x.machine_id] = { roller: x.roller_id ?? undefined, operator: x.operator_id ?? undefined }; });
    setDefs(d);
    const tl: Record<string, ShiftTool[]> = {};
    if (ent.length) { const { data } = await supabase.from('shift_tools').select('*').in('entry_id', ent.map(x => x.id)); ((data ?? []) as unknown as ShiftTool[]).forEach(x => (tl[x.entry_id] ??= []).push(x)); }
        setTools(tl);
    const tu: Record<string, UseRow[]> = {};
    if (TOOL_LIFE && ent.length) {
      const { data } = await supabase.from('shift_tool_use').select('*, tool:machine_tools(id, roller_id, dim_key, mounted_entry_id)').in('entry_id', ent.map(x => x.id)).order('seq');
      ((data ?? []) as unknown as UseRow[]).forEach(x => (tu[x.entry_id] ??= []).push(x));
    }
    setToolUse(tu);
  }, [factory, date, shift]);
   useEffect(() => { setForm(null); setDel(''); setDelOpen(null); setMsg(''); setNr(null); load(); }, [load]);
  useEffect(() => { loadOps(); }, [loadOps]);
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(''), 7000); return () => clearTimeout(t); }, [msg]);

    const sizeOf = new Map(rolls.map(r => [r.id, r.roller_size])); const partyOf = new Map(rolls.map(r => [r.id, r.party_name])); const opName = new Map(ops.map(o => [o.id, o.name]));
  const w = win(date, shift, settings); const nowMs = Date.now();
  const notStarted = nowMs < w.starts; const open = nowMs <= w.deadline; const canEdit = !notStarted && (open || isOwner);
  const total = entries.reduce((a, e) => a + e.rollers_forged, 0);
  const done = machines.filter(m => entries.some(e => e.machine_id === m.id)).length; const allDone = machines.length > 0 && done === machines.length;

  const after = () => { setForm(null); setDel(''); load(); };
  const notRunning = async (m: HeaderMachine, reason: string) => {
    if (!reason.trim()) { pe.fail({ [`nr:${m.id}`]: 'Please tap a reason above, or type one.' }); return; }
    setBusy(true);
    const { error } = await rpcData('shift_entry_save', { p_id: null, p_factory: factory, p_date: date, p_shift: shift, p_machine: m.id, p_status: 'NOT_RUNNING', p_roller: null, p_operator: null, p_rollers: 0, p_tools: {}, p_note: reason.trim() });
    setBusy(false);
        if (error) { pe.fail({ [`nr:${m.id}`]: `Could not save: ${error.message}` }); return; }
    pe.fail({}); setNr(null); setNrText('');
    setMsg(`${mname(m.id)} marked not running.`); window.dispatchEvent(new Event('stock-check')); after();
  };
  const remove = async (id: string) => {
        pe.fail({}); setDelOpen(null); setBusy(true); const { error } = await rpcData('shift_entry_delete', { p_id: id }); setBusy(false);
    if (error) { pe.fail({ [`del:${id}`]: `Could not delete: ${error.message}` }); setDelOpen(openHint(error.hint)); return; }
    setMsg('Entry deleted. Any tools it used went back to stock.'); window.dispatchEvent(new Event('stock-check')); after();
  };
  const complete = async (yes: boolean) => {
    setBusy(true); const { error } = await rpcData('shift_sheet_complete', { p_factory: factory, p_date: date, p_shift: shift, p_complete: yes }); setBusy(false);
        if (error) { pe.fail({ sheet: `Could not save: ${error.message}` }); return; }
    pe.fail({}); setMsg(yes ? 'Shift sheet marked complete. Thank you.' : 'Shift sheet reopened.'); window.dispatchEvent(new Event('stock-check')); load();
  };
  
  const openForm = (m: HeaderMachine, e?: ShiftEntry) => setForm({ machine: m.id, init: e
  ? { id: e.id, roller: e.roller_id ?? undefined, operator: e.operator_id ?? undefined, weight: e.weight_kg != null ? String(e.weight_kg) : '', batch: e.batch_no ?? '', heat: e.heat_no ?? '', wire: e.wire_size ?? '', rate: e.rollers_per_kg != null ? String(e.rollers_per_kg) : undefined, note: e.note ?? '', tools: sumTools(tools[e.id]), picks: picksOf(tools[e.id]), toolRows: rowsFromUse(toolUse[e.id], e.id) }
  : { roller: defs[m.id]?.roller ?? m.current_roller_id ?? undefined, operator: defs[m.id]?.operator } /* the header's last shift line first */ });

  
  return (<div ref={pe.root} onChange={pe.onFieldChange} className="space-y-5">
    <h2 className="text-2xl font-bold">Shift Sheet · {factory}</h2>
    <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
      <div><span className={lbl}>Date the shift started</span><div className="flex gap-2">
        <button title="Previous day" aria-label="Previous day" onClick={() => setDate(stepDay(date, true))} className="h-14 w-14 shrink-0 rounded-xl border-2 border-slate-700 bg-slate-900 text-2xl font-bold">◀</button>
        <input type="date" className={inp + ' min-w-0'} value={date} onChange={e => e.target.value && setDate(e.target.value)}/>
        <button title="Next day" aria-label="Next day" disabled={date >= istDay()} onClick={() => setDate(stepDay(date, false))} className="h-14 w-14 shrink-0 rounded-xl border-2 border-slate-700 bg-slate-900 text-2xl font-bold disabled:opacity-40">▶</button></div></div>
      <button onClick={() => { setShift('DAY'); setBoth(false); }} className={`min-h-14 rounded-xl border-2 text-lg font-bold ${!both && shift === 'DAY' ? 'border-amber-400 bg-amber-400/20' : 'border-slate-700 bg-slate-900'}`}>☀ Day · 7:30 am – 7:30 pm</button>
      <button onClick={() => { setShift('NIGHT'); setBoth(false); }} className={`min-h-14 rounded-xl border-2 text-lg font-bold ${!both && shift === 'NIGHT' ? 'border-amber-400 bg-amber-400/20' : 'border-slate-700 bg-slate-900'}`}>🌙 Night · 7:30 pm – 7:30 am</button>
      <button onClick={() => setBoth(true)} className={`min-h-14 rounded-xl border-2 text-lg font-bold ${both ? 'border-amber-400 bg-amber-400/20' : 'border-slate-700 bg-slate-900'}`}>Σ Total · both shifts</button></div>
    {both && !shiftOff(date) ? <DayTotal factory={factory} date={date} machines={machines} rolls={rolls} ops={ops} pick={s => { setShift(s); setBoth(false); }}/> : <>
    {!shiftOff(date) && <p className={`text-sm font-semibold ${notStarted || (!open && !isOwner) ? 'text-red-400' : 'text-slate-400'}`}>
      {notStarted ? 'This shift has not started yet.' : open ? `Entries open until ${fmt(w.deadline)}.` : isOwner ? `Entry window closed ${fmt(w.deadline)}. You can still edit as owner.` : `🔒 Locked. Entry closed ${fmt(w.deadline)}. Ask the owner to correct it.`}</p>}
    <Toast msg={msg} tone={msg.includes('Stock was short') ? 'warn' : undefined}/>

    {shiftOff(date) ? <div className="rounded-xl bg-slate-900 border-2 border-amber-400 p-6 space-y-2"><div className="text-2xl font-bold text-amber-300">Sunday is off</div>
      <p className="text-lg text-slate-300">There is no shift sheet for Sundays, day or night. Pick another date above.</p></div> : <>
    <div className="rounded-xl bg-slate-900 border border-slate-800 p-4 space-y-3">
      <div className="flex flex-wrap gap-x-8 gap-y-1 text-xl"><span><b className="text-3xl text-amber-300">{total.toLocaleString('en-IN')}</b> rollers this shift</span><span className="text-slate-300">{done} of {machines.length} headers done</span></div>
      {sheet?.completed_at
        ? <div className="flex gap-3 items-center flex-wrap"><span className="text-green-400 text-xl font-bold">✔ Sheet complete · {fmt(sheet.completed_at)}</span>{canEdit && <button className={btn2} disabled={busy} onClick={() => complete(false)}>Reopen</button>}</div>
        : <div className="space-y-1"><button className={btn} disabled={busy || !allDone || !canEdit} onClick={() => complete(true)}>✔ Mark sheet complete</button>
            {!allDone && machines.length > 0 && <p className="text-slate-400 text-sm">Every header needs an entry or “Not running” first ({machines.length - done} left).</p>}
            <Err errs={pe.errs} k="sheet"/></div>}</div>

    <div className="space-y-3">{machines.map(m => { const list = entries.filter(e => e.machine_id === m.id); const showForm = form?.machine === m.id;
      return (<div key={m.id} className="rounded-2xl border-2 border-slate-700 bg-slate-900 p-4 space-y-3">
        <div className="flex items-center gap-3 flex-wrap"><span className="text-2xl font-extrabold">{mname(m.id)}</span>
          <span className={`rounded-lg px-2 py-0.5 text-sm font-extrabold ${list.length ? 'bg-green-600 text-white' : 'bg-amber-500 text-slate-950'}`}>{list.length ? '✔ entered' : 'nothing yet'}</span>
                   {canEdit && !showForm && nr !== m.id && <div className="ml-auto flex gap-2 flex-wrap"><button className={btn2} disabled={busy} onClick={() => openForm(m)}>＋ Add entry</button>{!list.length && <button className={btn2} disabled={busy} onClick={() => { setNr(m.id); setNrText(''); setForm(null); }}>Not running</button>}</div>}</div>
        {list.map(e => <div key={e.id} className="rounded-xl bg-slate-800 px-3 py-2 space-y-1">
                   {e.status === 'NOT_RUNNING' ? <div><div className="font-bold text-slate-300">Not running this shift</div>{e.note && <div className="text-amber-300 text-sm font-semibold">Reason: {e.note}</div>}</div>
                        : <><div className="flex items-center gap-2 flex-wrap"><span className="text-lg font-extrabold">{rollerLabel(factory, sizeOf.get(e.roller_id ?? '') ?? '—')}</span>{partyOf.get(e.roller_id ?? '') && <span className="text-slate-400 text-sm">{partyOf.get(e.roller_id ?? '')}</span>}<span className="ml-auto text-xl font-extrabold text-amber-300">{e.rollers_forged.toLocaleString('en-IN')} rollers{e.weight_kg != null ? ` · ${Number(e.weight_kg).toLocaleString('en-IN')} kg` : ''}<span className="text-slate-300"> · {e.operator_id ? opName.get(e.operator_id) ?? 'Operator' : 'No operator'}</span></span></div>
                            {(e.batch_no || e.heat_no) && <div className="text-slate-300 text-sm">Batch {e.batch_no ?? '—'} · Heat {e.heat_no ?? '—'}{e.wire_size ? ` · Wire ${e.wire_size}` : ''}{e.rollers_per_kg != null ? ` · ${e.rollers_per_kg} rollers per kg` : ''}</div>}
              {(tools[e.id]?.length ?? 0) > 0 && <div className="text-slate-300">Tools used: {tools[e.id].map(x => `${tn(x.tool_type)}${x.dim_key ? ` (${x.dim_key})` : ''} × ${x.qty}`).join(' · ')}</div>}
                            {(toolUse[e.id]?.length ?? 0) > 0 && <div className="space-y-0.5">{toolUse[e.id].map((u, i, all) => { const from = n2(all.filter((x, j) => j < i && x.tool_type === u.tool_type).reduce((a, x) => a + Number(x.kg), 0)); const k = Number(u.kg);
                return (<div key={u.tool_type + u.seq} className="text-sm text-sky-400">
                {tn(u.tool_type)}{u.tool?.dim_key ? ` (${u.tool.dim_key})` : ''}: {k === 0 ? '0 kg, taken off before forging' : `${from}–${n2(from + k)} kg = ${k} kg`}{k > 0 && e.rollers_per_kg != null ? ` · ${Math.round(k * e.rollers_per_kg).toLocaleString('en-IN')} rollers` : ''} · {OUTCOME_LABEL[u.outcome]}{u.tool && u.tool.mounted_entry_id !== e.id ? ' · from before' : ''}</div>); })}</div>}
              {Object.keys(e.short ?? {}).length > 0 && <div className="text-amber-300 text-sm font-semibold">⚠ Stock was short: {Object.entries(e.short).map(([k, q]) => `${tn(k)} (${q})`).join(', ')}</div>}
                            {e.note && <div className="text-slate-400 text-sm">Remarks: {e.note}</div>}</>}
          {canEdit && <div className="flex gap-2 flex-wrap pt-1">
            {e.status === 'RAN' && <button className={btn2} disabled={busy} onClick={() => openForm(m, e)}>Edit</button>}
            {del === e.id ? <><button className={btnRed} disabled={busy} onClick={() => remove(e.id)}>Yes, delete</button><button className={btn2} onClick={() => setDel('')}>Keep</button></> : <button className={btn2} onClick={() => setDel(e.id)}>Delete</button>}</div>}
                      <Err errs={pe.errs} k={`del:${e.id}`}/>
          {delOpen && pe.errs[`del:${e.id}`] && <button className={btn2} onClick={() => { setDate(delOpen.date); setShift(delOpen.shift); }}>{openLabel(delOpen)}</button>}
        </div>)}
                {nr === m.id && <div className="rounded-xl bg-slate-800 p-3 space-y-3">
          <div className="text-lg font-bold">Why is {mname(m.id)} not running?</div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">{NR_REASONS.map(r => <button key={r} onClick={() => setNrText(r === 'Other' ? '' : r)} className={`min-h-12 rounded-xl border-2 text-lg font-bold ${nrText === r ? 'border-amber-400 bg-amber-400/20' : 'border-slate-700 bg-slate-900'}`}>{r}</button>)}</div>
          <label className="block" data-k={`nr:${m.id}`} onKeyDown={enterTo(() => notRunning(m, nrText), busy)}><span className={lbl}>Remarks (tap a reason above, or type)</span><input className={inp + ring(pe.errs, `nr:${m.id}`)} value={nrText} onChange={e => setNrText(e.target.value)}/><Err errs={pe.errs} k={`nr:${m.id}`}/></label>
          <div className="flex gap-2 flex-wrap"><button className={btn} disabled={busy} onClick={() => notRunning(m, nrText)}>Save</button><button className={btn2} onClick={() => setNr(null)}>Cancel</button></div></div>}
        {showForm && form && <EntryForm key={form.init.id ?? 'new'} factory={factory} date={date} shift={shift} machine={m} rolls={rolls} ops={ops} init={form.init} onSaved={after} onCancel={() => setForm(null)} setMsg={setMsg} goShift={(d, sh) => { setDate(d); setShift(sh); }} reloadOps={loadOps} reloadRolls={loadRolls}/>}
      </div>); })}
      {!machines.length && <p className="text-slate-500 text-center py-6">No header machines found for {factory}.</p>}</div></>}</>}
  </div>);
}

// ---- Records: the sheet as a table for any month, with totals and header utilisation ----
function Records({ factory }: { factory: string }) {
  const now = ist(); const months = Array.from({ length: 24 }, (_, i) => { const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)); return { v: d.toISOString().slice(0, 10), t: d.toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }) }; });
  const [m, setM] = useState(months[0].v); const [view, setView] = useState<'tools' | 'table' | 'util' | 'life'>('tools');
  const next = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 1)).toISOString().slice(0, 10);   // first day of the next month
  return (<div className="space-y-4">
    <h2 className="text-2xl font-bold">Shift records · {factory}</h2>
    <div className={`grid ${TOOL_LIFE ? 'sm:grid-cols-5' : 'sm:grid-cols-4'} gap-3 items-end`}>
      <label className="block"><span className={lbl}>Month</span><select className={inp} value={m} onChange={e => setM(e.target.value)}>{months.map(x => <option key={x.v} value={x.v}>{x.t}</option>)}</select></label>
            <button onClick={() => setView('tools')} className={`min-h-14 rounded-xl border-2 text-lg font-bold ${view === 'tools' ? 'border-amber-400 bg-amber-400/20' : 'border-slate-700 bg-slate-900'}`}>🔧 Tools used</button>
      <button onClick={() => setView('table')} className={`min-h-14 rounded-xl border-2 text-lg font-bold ${view === 'table' ? 'border-amber-400 bg-amber-400/20' : 'border-slate-700 bg-slate-900'}`}>📋 Production table</button>
      <button onClick={() => setView('util')} className={`min-h-14 rounded-xl border-2 text-lg font-bold ${view === 'util' ? 'border-amber-400 bg-amber-400/20' : 'border-slate-700 bg-slate-900'}`}>📊 Header utilisation</button>
      {TOOL_LIFE && <button onClick={() => setView('life')} className={`min-h-14 rounded-xl border-2 text-lg font-bold ${view === 'life' ? 'border-amber-400 bg-amber-400/20' : 'border-slate-700 bg-slate-900'}`}>🛠 Tool life</button>}</div>
            <SheetDownload factory={factory} from={m} to={next}/>
        {view === 'life' && TOOL_LIFE ? <ToolLifeReport factory={factory} from={m} to={next}/> : view === 'tools' ? <ToolsUsed factory={factory} from={m} to={next}/> : view === 'table' ? <ProductionTable factory={factory} from={m} to={next}/> : <UtilGrid factory={factory} from={m} to={next}/>}
  </div>);
}

export function ShiftSheet({ factory, isOwner }: { factory: string; isOwner: boolean }) {
  const [sub, setSub] = useState<'enter' | 'records' | 'rates'>('enter');
  const tabs: [typeof sub, string][] = [['enter', '📝 Enter sheet'], ['records', '📊 Records']];
  if (isOwner) tabs.push(['rates', '⚖ Rollers per kg']);
  return (<div className="space-y-4">
    <div className={`grid gap-2 ${isOwner ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-2'}`}>{tabs.map(([v, l]) => <button key={v} onClick={() => setSub(v)} className={`min-h-14 rounded-xl border-2 text-lg font-bold ${sub === v ? 'border-amber-400 bg-amber-400/20' : 'border-slate-700 bg-slate-900'}`}>{l}</button>)}</div>
    {sub === 'enter' ? <EnterSheet factory={factory} isOwner={isOwner}/> : sub === 'records' ? <Records factory={factory}/> : <RollerRates factory={factory}/>}
  </div>);
}