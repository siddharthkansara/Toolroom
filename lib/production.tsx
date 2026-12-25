'use client';
import { useEffect, useState, type ReactElement } from 'react';
import { supabase, rpc } from '@/lib/supabase';
import { mname, FACTORIES, shiftOff } from '@/lib/factories';
import { Err, enterTo, ring, useFormErrors, type Errs } from '@/lib/formErrors';
import { analyse, GoingOn, BEST } from '@/lib/utilInsights';
import { RunSplit } from '@/lib/runningSplit';


type Line = { work_date: string; shift: 'DAY' | 'NIGHT'; factory_id: string; machine_id: string; status: string; operator_name: string | null; roller_size: string | null; rollers: number; weight_kg: number | null; note: string | null; party_name: string | null; batch_no: string | null; heat_no: string | null; rollers_per_kg: number | null };
type DayRow = { work_date: string; shift: 'DAY' | 'NIGHT'; rollers: number; weight_kg: number | null; rollers_cap: number; capacity: number };
type Head = { id: string; factory_id: string; daily_capacity: number | null };

const rpcData = <T,>(fn: string, args: object) => (supabase.rpc as unknown as (f: string, a: object) => Promise<{ data: T | null; error: { message: string } | null }>).call(supabase, fn, args);
const n0 = (n: number) => Math.round(n).toLocaleString('en-IN');
const kg = (w: number | null | undefined) => (w ? w.toLocaleString('en-IN', { maximumFractionDigits: 1 }) : '—');
const pct = (a: number, b: number) => (b > 0 ? (a / b) * 100 : null);
const P = ({ v }: { v: number | null }) => v == null ? <span className="text-slate-500">—</span> : <span className={v >= 85 ? 'text-green-400 font-bold' : v >= 60 ? 'text-amber-300 font-bold' : 'text-red-400 font-bold'}>{v.toFixed(1)}%</span>;
const dayLabel = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
const spanDays = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
const nat = (a: string, b: string) => mname(a).localeCompare(mname(b), undefined, { numeric: true });
const th = 'px-2 py-2 whitespace-nowrap'; const td = 'px-2 py-2 whitespace-nowrap';
const sel = 'h-14 rounded-xl bg-slate-900 border-2 border-slate-700 px-3 text-xl w-full';

function useHeads(factory: string) {
  const [h, setH] = useState<Head[]>([]);
  useEffect(() => { (async () => {
    const { data } = await supabase.from('header_machines').select('id, factory_id, daily_capacity').eq('factory_id', factory);
    setH((data ?? []) as unknown as Head[]);
  })(); }, [factory]);
  return h;
}
function useRpc<T>(fn: string, factory: string, from: string, to: string, on: boolean) {
  const [data, setData] = useState<T[]>([]); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  useEffect(() => {
    if (!on) return; let ok = true;
    (async () => {
      setBusy(true); setErr('');
      const r = await rpcData<T[]>(fn, { p_from: from, p_to: to, p_factory: factory });
      if (!ok) return; setBusy(false);
      if (r.error) { setErr(r.error.message); return; }
      setData(r.data ?? []);
    })();
    return () => { ok = false; };
  }, [fn, factory, from, to, on]);
  return { data, busy, err };
}

// ---- Production table: date wise, with shift totals, day totals and a period total at the end ----
// from / to are dates (YYYY-MM-DD), to is exclusive. Utilisation = rollers / (header capacity); a shift is half a day.
export function ProductionTable({ factory, from, to }: { factory: string; from: string; to: string }) {
  const long = spanDays(from, to) > 62;
  const [mode, setMode] = useState<'lines' | 'days'>(long ? 'days' : 'lines');
  useEffect(() => { setMode(long ? 'days' : 'lines'); }, [long]);
  const heads = useHeads(factory); const capOf = new Map(heads.map(h => [h.id, h.daily_capacity]));
  const sc = heads.reduce((a, h) => a + (h.daily_capacity ?? 0), 0) / 2;       // capacity of all headers for one shift
  const L = useRpc<Line>('report_lines', factory, from, to, mode === 'lines'); const D = useRpc<DayRow>('report_util_days', factory, from, to, mode === 'days');
  const LL = L.data.filter(x => !shiftOff(x.work_date)), DD = D.data.filter(x => !shiftOff(x.work_date));   // Sundays (days off) are not counted
  const busy = mode === 'lines' ? L.busy : D.busy; const err = mode === 'lines' ? L.err : D.err;
    const [fOp, setFOp] = useState(''); const [fSize, setFSize] = useState(''); const [fHd, setFHd] = useState('');
  useEffect(() => { setFOp(''); setFSize(''); setFHd(''); }, [factory, from, to]);
  const uniq = (v: (string | null)[]) => Array.from(new Set(v.filter((x): x is string => !!x)));
  const opts = { op: uniq(LL.map(x => x.operator_name)).sort(), size: uniq(LL.map(x => x.roller_size)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), hd: uniq(LL.map(x => x.machine_id)).sort(nat) };
  const filt = !!(fOp || fSize || fHd);
  const LD = LL.filter(x => (!fOp || x.operator_name === fOp) && (!fSize || x.roller_size === fSize) && (!fHd || x.machine_id === fHd));
  const sub = 'bg-slate-800 font-bold', tot = 'bg-amber-400/20 font-extrabold';
    const rows: ReactElement[] = []; let tR = 0, tW = 0, tRc = 0, tS = 0;

  if (mode === 'lines') {
       Array.from(new Set(LD.map(x => x.work_date))).sort().forEach(d => {
      let dR = 0, dW = 0, dRc = 0, dS = 0;
      (['DAY', 'NIGHT'] as const).forEach(sh => {
               const ls = LD.filter(x => x.work_date === d && x.shift === sh).sort((a, b) => nat(a.machine_id, b.machine_id)); if (!ls.length) return;
        let sR = 0, sW = 0, sRc = 0;
        ls.forEach((x, i) => {
          const cap = capOf.get(x.machine_id) ?? null; sR += x.rollers; sW += x.weight_kg ?? 0; if (cap) sRc += x.rollers;
          rows.push(<tr key={`${d}${sh}${i}`} className="border-t border-slate-800"><td className={td}>{dayLabel(d)}</td><td className={td}>{sh === 'DAY' ? '☀ Day' : '🌙 Night'}</td><td className={td + ' font-bold'}>{mname(x.machine_id)}</td>
            <td className={td}>{x.status === 'NOT_RUNNING' ? <span className="text-slate-400">Not running</span> : x.operator_name ?? '—'}</td><td className={td}>{x.party_name ?? '—'}</td><td className={td + ' font-bold'}>{x.roller_size ?? '—'}</td><td className={td}>{x.batch_no ?? '—'}</td><td className={td}>{x.heat_no ?? '—'}</td>
                        <td className={td}>{n0(x.rollers)}</td><td className={td}>{kg(x.weight_kg)}</td><td className={td}>{x.rollers_per_kg != null ? Number(x.rollers_per_kg).toLocaleString('en-IN', { maximumFractionDigits: 4 }) : '—'}</td><td className={td}><P v={cap ? pct(x.rollers, cap / 2) : null}/></td><td className="px-2 py-2 text-slate-300 min-w-[12rem]">{x.note ?? ''}</td></tr>);
        });
               rows.push(<tr key={`${d}${sh}s`} className={`border-t border-slate-700 ${sub}`}><td className={td} colSpan={8}>{sh === 'DAY' ? '☀ Day shift total' : '🌙 Night shift total'} · {dayLabel(d)}</td><td className={td}>{n0(sR)}</td><td className={td}>{kg(sW)}</td><td className={td}></td><td className={td}>{filt ? <span className="text-slate-500">—</span> : <P v={pct(sRc, sc)}/>}</td><td className={td}></td></tr>);
        dR += sR; dW += sW; dRc += sRc; dS++;
      });
            rows.push(<tr key={`${d}t`} className={`border-t border-slate-700 ${tot}`}><td className={td} colSpan={8}>Day total · {dayLabel(d)}</td><td className={td}>{n0(dR)}</td><td className={td}>{kg(dW)}</td><td className={td}></td><td className={td}>{filt ? <span className="text-slate-500">—</span> : <P v={pct(dRc, sc * dS)}/>}</td><td className={td}></td></tr>);
      tR += dR; tW += dW; tRc += dRc; tS += dS;
    });
  } else {
    Array.from(new Set(DD.map(x => x.work_date))).sort().forEach(d => {
      const a = DD.find(x => x.work_date === d && x.shift === 'DAY'), b = DD.find(x => x.work_date === d && x.shift === 'NIGHT');
      const r = (a?.rollers ?? 0) + (b?.rollers ?? 0), w = Number(a?.weight_kg ?? 0) + Number(b?.weight_kg ?? 0), rc = (a?.rollers_cap ?? 0) + (b?.rollers_cap ?? 0), cp = (a?.capacity ?? 0) + (b?.capacity ?? 0);
      const c = (x?: DayRow) => x ? <span>{n0(x.rollers)} · <P v={pct(x.rollers_cap, x.capacity)}/></span> : <span className="text-slate-500">—</span>;
      rows.push(<tr key={d} className="border-t border-slate-800"><td className={td + ' font-bold'}>{dayLabel(d)}</td><td className={td}>{c(a)}</td><td className={td}>{c(b)}</td><td className={td + ' font-extrabold text-amber-300'}>{n0(r)}</td><td className={td}>{kg(w)}</td><td className={td}><P v={pct(rc, cp)}/></td></tr>);
      tR += r; tW += w; tRc += rc; tS += cp;     // in days mode tS holds total capacity
    });
  }
  const totalUtil = mode === 'lines' ? pct(tRc, sc * tS) : pct(tRc, tS);

  return (<div className="space-y-3">
        {long && <p className="text-sm text-slate-400">Long period: showing one row per day. Pick a single month to see every line, remarks and filters.</p>}
    {!long && <div className="grid grid-cols-2 gap-2 max-w-sm">{(['lines', 'days'] as const).map(m => <button key={m} onClick={() => setMode(m)} className={`min-h-12 rounded-xl border-2 text-lg font-bold ${mode === m ? 'border-amber-400 bg-amber-400/20' : 'border-slate-700 bg-slate-900'}`}>{m === 'lines' ? 'All lines' : 'Day summary'}</button>)}</div>}
    {sc === 0 && <p className="text-sm text-amber-300">Utilisation shows once header capacities are set (owner: Dashboard → Shift sheet reports → Headers).</p>}
    {err && <p className="text-red-400 font-semibold">Could not load: {err}</p>}
    {busy && <p className="text-slate-400">Loading…</p>}
    {mode === 'lines' && L.data.length >= 1000 && <p className="text-amber-300 text-sm">Showing the first 1,000 lines only. Use Day summary for this period.</p>}
        {mode === 'lines' && <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-end">
      <label className="block"><span className="block text-sm font-semibold text-slate-300 mb-1">Operator</span><select className={sel} value={fOp} onChange={e => setFOp(e.target.value)}><option value="">All operators</option>{opts.op.map(o => <option key={o} value={o}>{o}</option>)}</select></label>
      <label className="block"><span className="block text-sm font-semibold text-slate-300 mb-1">Roller size</span><select className={sel} value={fSize} onChange={e => setFSize(e.target.value)}><option value="">All sizes</option>{opts.size.map(o => <option key={o} value={o}>{o}</option>)}</select></label>
      <label className="block"><span className="block text-sm font-semibold text-slate-300 mb-1">Header (HD)</span><select className={sel} value={fHd} onChange={e => setFHd(e.target.value)}><option value="">All headers</option>{opts.hd.map(o => <option key={o} value={o}>{mname(o)}</option>)}</select></label>
      {filt && <button className="min-h-14 rounded-xl border-2 border-slate-700 bg-slate-900 text-lg font-bold" onClick={() => { setFOp(''); setFSize(''); setFHd(''); }}>Clear filters</button>}</div>}
    {mode === 'lines' && filt && <p className="text-sm text-amber-300">Filtered view: totals cover only the lines shown. Utilisation is shown on each line, not on the totals.</p>}
    <div className="overflow-x-auto rounded-xl border border-slate-800"><table className="w-full text-left" style={{ minWidth: mode === 'lines' ? 1100 : 600 }}>
                 <thead className="bg-slate-800 text-slate-300 text-sm"><tr>{(mode === 'lines' ? ['Date', 'Shift', 'Header', 'Operator', 'Party', 'Roller size', 'Batch no.', 'Heat no.', 'Rollers', 'Weight (kg)', 'Rollers / kg', 'Utilisation', 'Remarks'] : ['Date', 'Day shift', 'Night shift', 'Day total rollers', 'Weight (kg)', 'Day utilisation']).map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
      <tbody>{rows}
                {!rows.length && !busy && <tr><td colSpan={13} className="px-3 py-6 text-center text-slate-500">No shift sheet data in this period.</td></tr>}
        {rows.length > 0 && (mode === 'lines'
                    ? <tr className={`border-t-2 border-slate-600 ${tot}`}><td className={td} colSpan={8}>Period total · average utilisation</td><td className={td}>{n0(tR)}</td><td className={td}>{kg(tW)}</td><td className={td}></td><td className={td}>{filt ? <span className="text-slate-500">—</span> : <P v={totalUtil}/>}</td><td className={td}></td></tr>
          : <tr className={`border-t-2 border-slate-600 ${tot}`}><td className={td} colSpan={3}>Period total · average utilisation</td><td className={td}>{n0(tR)}</td><td className={td}>{kg(tW)}</td><td className={td}><P v={totalUtil}/></td></tr>)}</tbody></table></div>
    <p className="text-xs text-slate-500">Utilisation = rollers forged ÷ the header’s capacity for the shift (half its daily capacity). Shift and day figures use all headers with a capacity set, so a header that did not run counts as 0%. Weight is what was typed on the sheet.</p>
  </div>);
}

// ---- Header utilisation grid: dates down, headers across ----

// "Leave out 0%" drops shifts with 0 rollers (not running) from every average, also a stopped shift inside a whole day (capRun). Best days = each header's BEST highest days in the month.
type Cell = { r: number; cap: number; capRun: number };   // capRun = capacity of only the shifts that made rollers
export function UtilGrid({ factory, from, to }: { factory: string; from: string; to: string }) {
  const long = spanDays(from, to) > 62; const [view, setView] = useState<'ALL' | 'DAY' | 'NIGHT'>('ALL');
  const [skip0, setSkip0] = useState(false); const [openH, setOpenH] = useState('');
  const heads = useHeads(factory).filter(h => h.daily_capacity).sort((a, b) => nat(a.id, b.id)); const L = useRpc<Line>('report_lines', factory, from, to, !long);
  // the period before: last calendar month when a whole month is shown, otherwise the same number of days just before
  const isMonth = from.endsWith('-01') && to === new Date(Date.UTC(+from.slice(0, 4), +from.slice(5, 7), 1)).toISOString().slice(0, 10);
  const pFrom = isMonth ? new Date(Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 2, 1)).toISOString().slice(0, 10) : new Date(Date.parse(from) - spanDays(from, to) * 86400000).toISOString().slice(0, 10);
  const LP = useRpc<Line>('report_lines', factory, pFrom, from, !long);
  if (long) return <p className="text-slate-400">The grid shows one month at a time. Pick a single month.</p>;
  const data = L.data.filter(x => !shiftOff(x.work_date));   // Sundays (days off) are not counted anywhere on this tab
  const dates = Array.from(new Set(data.map(x => x.work_date))).sort();
  const inView = (s: string) => view === 'ALL' || s === view;
  const shiftsOn = (d: string) => new Set(data.filter(x => x.work_date === d && inView(x.shift)).map(x => x.shift)).size;
  const cell = (d: string, h: Head): Cell | null => { const ls = data.filter(x => x.work_date === d && x.machine_id === h.id && inView(x.shift)); if (!ls.length) return null; const half = (h.daily_capacity as number) / 2;
    const byS = new Map<string, number>(); ls.forEach(x => byS.set(x.shift, (byS.get(x.shift) ?? 0) + x.rollers));
    return { r: ls.reduce((a, x) => a + x.rollers, 0), cap: half * shiftsOn(d), capRun: half * Array.from(byS.values()).filter(v => v > 0).length }; };
  const cp = (c: Cell, skip: boolean) => skip ? c.capRun : c.cap;
  const counts = (c: Cell | null, skip = skip0): c is Cell => !!c && (!skip || c.r > 0);
  const headTot = (h: Head, skip: boolean) => dates.reduce((a, d) => { const c = cell(d, h); return counts(c, skip) ? { r: a.r + c.r, cap: a.cap + cp(c, skip) } : a; }, { r: 0, cap: 0 });
  const bestOf = (h: Head, skip: boolean) => { const days = dates.map(d => ({ d, c: cell(d, h) })).flatMap(x => counts(x.c, skip) ? [{ d: x.d, r: x.c.r, cap: cp(x.c, skip), p: (x.c.r / x.c.cap) * 100 }] : []).sort((a, b) => b.p - a.p).slice(0, BEST);
    return { days, avg: pct(days.reduce((a, x) => a + x.r, 0), days.reduce((a, x) => a + x.cap, 0)) }; };
  const totalsByHead = heads.map(h => headTot(h, skip0));
  const dayTot = (d: string, skip = skip0) => { let r = 0, cap = 0; heads.forEach(h => { const c = cell(d, h);
    if (skip) { if (counts(c, true)) { r += c.r; cap += c.capRun; } } else { r += c?.r ?? 0; cap += ((h.daily_capacity as number) / 2) * shiftsOn(d); } }); return { r, cap }; };
  const all = dates.reduce((a, d) => { const t = dayTot(d); return { r: a.r + t.r, cap: a.cap + t.cap }; }, { r: 0, cap: 0 });
  const best = heads.map((h, i) => ({ h, ...bestOf(h, skip0), month: pct(totalsByHead[i].r, totalsByHead[i].cap) }));
  const top = Math.max(100, ...best.map(b => b.avg ?? 0));     // scale: 0 to 100%, or more if a header beat its capacity
  const choice = (on: boolean) => `min-h-12 rounded-xl border-2 text-base font-bold ${on ? 'border-amber-400 bg-amber-400/20' : 'border-slate-700 bg-slate-900'}`;
  const shiftWord = view === 'ALL' ? 'days' : view === 'DAY' ? 'day shifts' : 'night shifts';
  return (<div className="space-y-3">
    <div className="grid sm:grid-cols-2 gap-3 max-w-4xl">
      <div><span className="block text-sm font-semibold text-slate-300 mb-1">Shift</span>
        <div className="grid grid-cols-3 gap-2">{([['ALL', 'Whole day'], ['DAY', '☀ Day shift'], ['NIGHT', '🌙 Night shift']] as const).map(([v, l]) => <button key={v} onClick={() => setView(v)} className={choice(view === v)}>{l}</button>)}</div></div>
      <div><span className="block text-sm font-semibold text-slate-300 mb-1">0% (not running) in averages</span>
        <div className="grid grid-cols-2 gap-2"><button onClick={() => setSkip0(false)} className={choice(!skip0)}>Count 0%</button><button onClick={() => setSkip0(true)} className={choice(skip0)}>Leave out 0%</button></div></div></div>
    {dates.length > 0 && heads.length > 0 && <GoingOn factory={factory} when={view === 'ALL' ? '' : view === 'DAY' ? ' (day shifts)' : ' (night shifts)'} a={analyse(data.filter(x => inView(x.shift)), heads)} prev={LP.busy || LP.err ? null : analyse(LP.data.filter(x => !shiftOff(x.work_date) && inView(x.shift)), heads)} partial={new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10) < to} both={view === 'ALL'} before={isMonth ? 'last month' : `the ${spanDays(from, to)} days before`}/>}
    {heads.length > 0 && <RunSplit lines={data.filter(x => inView(x.shift))} heads={heads} from={from} to={to} view={view}/>}
    {!heads.length && <p className="text-sm text-amber-300">No header capacities are set yet (owner: Dashboard → Shift sheet reports → Headers).</p>}
    {L.err && <p className="text-red-400 font-semibold">Could not load: {L.err}</p>}
    {L.busy && <p className="text-slate-400">Loading…</p>}
    <div className="overflow-x-auto rounded-xl border border-slate-800"><table className="w-full text-left" style={{ minWidth: 120 + heads.length * 80 }}>
      <thead className="bg-slate-800 text-slate-300 text-sm"><tr><th className={th}>Date</th>{heads.map(h => <th key={h.id} className={th}>{mname(h.id)}</th>)}<th className={th}>Average</th></tr></thead>
      <tbody>{dates.filter(d => shiftsOn(d) > 0).map(d => <tr key={d} className="border-t border-slate-800"><td className={td + ' font-bold'}>{dayLabel(d)}</td>
        {heads.map(h => { const c = cell(d, h); return <td key={h.id} className={td + (c && !counts(c) ? ' opacity-40' : '')}><P v={c ? pct(c.r, c.cap) : null}/>{skip0 && c && c.r > 0 && c.capRun < c.cap && <span className="text-sky-400 font-bold" title="One shift this day made 0. That shift is left out of the averages."> •</span>}</td>; })}<td className={td + ' bg-slate-800'}><P v={pct(dayTot(d).r, dayTot(d).cap)}/></td></tr>)}
        {!dates.length && !L.busy && <tr><td colSpan={heads.length + 2} className="px-3 py-6 text-center text-slate-500">No shift sheet data in this period.</td></tr>}
        {dates.length > 0 && <tr className="border-t-2 border-slate-600 bg-amber-400/20 font-extrabold"><td className={td}>Average</td>{totalsByHead.map((t, i) => <td key={heads[i].id} className={td}><P v={pct(t.r, t.cap)}/></td>)}<td className={td}><P v={pct(all.r, all.cap)}/></td></tr>}</tbody></table></div>
    <p className="text-xs text-slate-500">Each cell = rollers forged ÷ that header’s capacity for the chosen shift(s). “—” means no entry for that header. Green 85% and above, amber 60–85%, red below 60%.{skip0 ? ' Leave out 0%: the cells stay the same; faded 0% cells, 0% shifts inside a day (marked •) and headers with no entry are left out of the averages only.' : ' Count 0%: a header that did not run counts as 0% in the day average.'}</p>

    {dates.length > 0 && heads.length > 0 && <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 space-y-4">
      <div><h3 className="text-xl font-bold">Best {BEST} {shiftWord} of each header</h3>
        <p className="text-sm text-slate-400">Average utilisation of each header’s {BEST} highest {shiftWord} this month{skip0 ? ', 0% left out' : ''}. Tap a header to see its days.</p></div>
      <div className="space-y-2" role="img" aria-label={`Bar chart: best ${BEST} ${shiftWord} average per header`}>
        {best.map(b => <button key={b.h.id} onClick={() => setOpenH(openH === b.h.id ? '' : b.h.id)} title={`${mname(b.h.id)}: best ${b.days.length} ${shiftWord} ${b.avg == null ? '—' : b.avg.toFixed(1) + '%'} · whole month ${b.month == null ? '—' : b.month.toFixed(1) + '%'}`}
          className="w-full grid grid-cols-[4.5rem_1fr_4.5rem] items-center gap-2 text-left min-h-10">
          <span className="font-bold">{mname(b.h.id)}</span>
          <span className="relative h-7 rounded bg-slate-800">
            {b.avg != null && <span className="absolute inset-y-0 left-0 rounded-r bg-sky-600" style={{ width: `${(b.avg / top) * 100}%` }}/>}
            <span className="absolute inset-y-[-4px] border-l-2 border-dashed border-slate-500" style={{ left: `${(85 / top) * 100}%` }}/></span>
          <span className="text-right"><P v={b.avg}/></span></button>)}
        <p className="text-xs text-slate-500">Dashed line = 85%.</p></div>
      <div className="overflow-x-auto rounded-xl border border-slate-800"><table className="w-full min-w-[640px] text-left">
        <thead className="bg-slate-800 text-slate-300 text-sm"><tr>{['Header', `Best ${BEST} average`, `Lowest of the best ${BEST}`, `${shiftWord[0].toUpperCase()}${shiftWord.slice(1)} counted`, 'Whole month average', ''].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
        <tbody>{best.map(b => [<tr key={b.h.id} className="border-t border-slate-800"><td className={td + ' font-bold'}>{mname(b.h.id)}</td><td className={td}><P v={b.avg}/></td><td className={td}><P v={b.days.length ? b.days[b.days.length - 1].p : null}/></td>
            <td className={td}>{b.days.length}{b.days.length < BEST ? <span className="text-amber-300"> (fewer than {BEST})</span> : ''}</td><td className={td}><P v={b.month}/></td>
            <td className={td}><button className="min-h-10 px-3 rounded-lg border-2 border-slate-700 bg-slate-900 font-bold" onClick={() => setOpenH(openH === b.h.id ? '' : b.h.id)}>{openH === b.h.id ? 'Hide days' : 'Show days'}</button></td></tr>,
          openH === b.h.id && <tr key={b.h.id + 'd'} className="bg-slate-800"><td colSpan={6} className="px-2 py-2"><div className="flex flex-wrap gap-2">{b.days.map((x, i) => <span key={x.d} className="rounded-lg bg-slate-900 px-2 py-1 text-sm"><span className="text-slate-400">{i + 1}.</span> {dayLabel(x.d)} · <P v={x.p}/></span>)}{!b.days.length && <span className="text-slate-500">No days counted.</span>}</div></td></tr>])}</tbody></table></div>
    </div>}

  </div>);
}

// ---- Owner: set each header's capacity (rollers per day at 100%) ----
export function CapacityEditor() {
  const [rows, setRows] = useState<Head[]>([]); const [vals, setVals] = useState<Record<string, string>>({}); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false); const [fac, setFac] = useState<string>(FACTORIES[0]);
  const load = async () => {
    const { data } = await supabase.from('header_machines').select('id, factory_id, daily_capacity');
    const r = (data ?? []) as unknown as Head[]; setRows(r); const v: Record<string, string> = {}; r.forEach(x => { v[x.id] = x.daily_capacity ? String(x.daily_capacity) : ''; }); setVals(v);
  };
  useEffect(() => { load(); }, []);
  const { errs, fail, root, onFieldChange } = useFormErrors();
  const mine = rows.filter(r => r.factory_id === fac).sort((a, b) => nat(a.id, b.id));
  const save = async () => {
    const E: Errs = {};   // blank = not known yet; anything else must be a whole number
    mine.forEach(r => { const v = (vals[r.id] ?? '').replace(/,/g, '').trim(); if (v && !/^\d+$/.test(v)) E[r.id] = 'Use a whole number, or leave it blank.'; });
    fail(E); setMsg(''); if (Object.keys(E).length) return;
    setBusy(true); let n = 0;
    for (const r of mine) {
      const now = Math.round(+(vals[r.id] ?? '').replace(/,/g, '') || 0); const was = r.daily_capacity ?? 0;
      if (now === was) continue;
      const { error } = await rpc('set_header_capacity', { p_id: r.id, p_capacity: now > 0 ? now : null });
      if (error) { fail({ [r.id]: `Could not save: ${error.message}` }); setBusy(false); if (n) load(); return; }
      n++;
    }
    setBusy(false); setMsg(n ? `Saved ${n} header${n === 1 ? '' : 's'}.` : 'Nothing changed.'); load();
  };
  return (<div ref={root} onChange={onFieldChange} onKeyDown={enterTo(save, busy)} className="rounded-xl bg-slate-800 p-4 space-y-3"><h3 className="text-lg font-bold">Header capacity</h3>
    <p className="text-sm text-slate-400">Rollers a header can forge in a full day at 100%. A shift is half of this. Leave blank if not known yet.</p>
    <div className="flex gap-2 flex-wrap">{FACTORIES.map(f => <button key={f} onClick={() => { setFac(f); fail({}); setMsg(''); }} className={`min-h-12 px-5 rounded-xl border-2 text-lg font-bold ${fac === f ? 'border-amber-400 bg-amber-400/20' : 'border-slate-700 bg-slate-900'}`}>{f}</button>)}</div>
    <div className="grid sm:grid-cols-2 gap-3">{mine.map(r => <label key={r.id} className="block" data-k={r.id}><span className="block text-sm font-semibold text-slate-300 mb-1">{mname(r.id)}</span><input inputMode="numeric" className={'h-14 rounded-xl bg-slate-900 border-2 border-slate-700 px-3 text-xl w-full' + ring(errs, r.id)} value={vals[r.id] ?? ''} onChange={e => setVals({ ...vals, [r.id]: e.target.value })}/><Err errs={errs} k={r.id}/></label>)}
      {!mine.length && <p className="text-slate-500">No headers found for {fac}.</p>}</div>
    <div className="flex items-center gap-3 flex-wrap"><button className="min-h-14 px-6 rounded-xl bg-green-600 text-white text-xl font-bold disabled:opacity-50" disabled={busy} onClick={save}>Save capacities</button><span className="text-amber-300 font-semibold">{msg}</span></div></div>);
}
