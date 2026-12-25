'use client';
import { useState } from 'react';
import { mname, shiftOff } from '@/lib/factories';

// "Running vs not running" on the Header utilisation tab: every working shift of the period, and where each header's
// full capacity went. Shifts possible = every Day / Night shift that has ended (Sundays left out), plus any shift
// that already has an entry. Each shift of a header is: Ran, Not running (with its reason) or No entry.
// Capacity of a shift = half the daily capacity. Made + lost while running + lost to stops + no entry = capacity.

export type SLine = { work_date: string; shift: 'DAY' | 'NIGHT'; machine_id: string; status: string; rollers: number; note: string | null };
type SHead = { id: string; daily_capacity: number | null };
type Split = { id: string; half: number; possible: number; ran: number; made: number; stops: [string, number][]; stopN: number; none: number };

const r0 = (n: number) => Math.round(n).toLocaleString('en-IN');
const pc = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : '—');
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const addDay = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

// Day shift ends 7:30 pm the same day, night shift 7:30 am the next day (IST)
const ended = (d: string, s: 'DAY' | 'NIGHT') => Date.parse(`${s === 'DAY' ? d : addDay(d, 1)}T${s === 'DAY' ? '19:30' : '07:30'}:00+05:30`) <= Date.now();

export function splitOf(lines: SLine[], heads: SHead[], from: string, to: string, view: 'ALL' | 'DAY' | 'NIGHT'): Split[] {
  const kinds: ('DAY' | 'NIGHT')[] = view === 'ALL' ? ['DAY', 'NIGHT'] : [view];
  const keys = new Set<string>();
  for (let d = from; d < to; d = addDay(d, 1)) if (!shiftOff(d)) kinds.forEach(s => { if (ended(d, s)) keys.add(`${d}|${s}`); });
  lines.forEach(x => keys.add(`${x.work_date}|${x.shift}`));
  return heads.filter(h => h.daily_capacity).map(h => {
    const half = (h.daily_capacity as number) / 2; const by = new Map<string, SLine[]>();
    lines.filter(x => x.machine_id === h.id).forEach(x => { const k = `${x.work_date}|${x.shift}`; by.set(k, [...(by.get(k) ?? []), x]); });
    let ran = 0, made = 0, none = 0; const st = new Map<string, { text: string; n: number }>();
    keys.forEach(k => { const ls = by.get(k);
      if (!ls) { none++; return; }
      if (ls.some(x => x.status === 'RAN')) { ran++; made += ls.reduce((a, x) => a + x.rollers, 0); return; }
      const t = ls[0].note?.trim() || 'No reason given'; const key = t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() || t;
      const g = st.get(key) ?? { text: t, n: 0 }; g.n++; st.set(key, g); });
    const stops = Array.from(st.values()).map(g => [g.text, g.n] as [string, number]).sort((a, b) => b[1] - a[1]);
    return { id: h.id, half, possible: keys.size, ran, made, stops, stopN: stops.reduce((a, x) => a + x[1], 0), none };
  });
}

const SEG = [
  { k: 'made', label: 'Made', cls: 'bg-sky-600' },
  { k: 'slow', label: 'Lost while running', cls: 'bg-amber-500' },
  { k: 'stop', label: 'Lost to stops', cls: 'bg-red-600' },
  { k: 'none', label: 'No entry', cls: 'bg-slate-600' },
] as const;

// One header (or the whole factory) as capacity parts
const parts = (x: { half?: number; cap: number; ranCap: number; made: number; stopCap: number; noneCap: number }) => ({ made: Math.min(x.made, x.cap), slow: Math.max(0, x.ranCap - x.made), stop: x.stopCap, none: x.noneCap });

function Bar({ p, cap, title }: { p: Record<'made' | 'slow' | 'stop' | 'none', number>; cap: number; title: string }) {
  return (<div className="flex h-7 w-full gap-[2px] rounded bg-slate-800 overflow-hidden" role="img" aria-label={title}>
    {SEG.map(s => p[s.k] > 0 && cap > 0 && <span key={s.k} className={`${s.cls} h-full first:rounded-l last:rounded-r`} style={{ width: `${(p[s.k] / cap) * 100}%` }} title={`${s.label}: ${r0(p[s.k])} rollers (${pc(p[s.k], cap)})`}/>)}</div>);
}

export function RunSplit({ lines, heads, from, to, view }: { lines: SLine[]; heads: SHead[]; from: string; to: string; view: 'ALL' | 'DAY' | 'NIGHT' }) {
  const [open, setOpen] = useState(false); const [openH, setOpenH] = useState('');
  const rows = splitOf(lines, heads, from, to, view);
  if (!rows.length) return null;
  const capOf = (x: Split) => ({ cap: x.possible * x.half, ranCap: x.ran * x.half, made: x.made, stopCap: x.stopN * x.half, noneCap: x.none * x.half });
  const F = rows.reduce((a, x) => { const c = capOf(x); return { cap: a.cap + c.cap, ranCap: a.ranCap + c.ranCap, made: a.made + c.made, stopCap: a.stopCap + c.stopCap, noneCap: a.noneCap + c.noneCap,
    possible: a.possible + x.possible, ran: a.ran + x.ran, stopN: a.stopN + x.stopN, none: a.none + x.none }; }, { cap: 0, ranCap: 0, made: 0, stopCap: 0, noneCap: 0, possible: 0, ran: 0, stopN: 0, none: 0 });
  const fStops = new Map<string, { text: string; n: number; cap: number; heads: Set<string> }>();
  rows.forEach(x => x.stops.forEach(([t, n]) => { const k = t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() || t; const g = fStops.get(k) ?? { text: t, n: 0, cap: 0, heads: new Set<string>() }; g.n += n; g.cap += n * x.half; g.heads.add(x.id); fStops.set(k, g); }));
  const fs = Array.from(fStops.values()).sort((a, b) => b.cap - a.cap);
  const fp = parts(F); const th = 'px-2 py-2 whitespace-nowrap'; const td = 'px-2 py-2 whitespace-nowrap'; const sub = 'px-2 py-1.5 whitespace-nowrap text-slate-300';
  const shiftWord = view === 'ALL' ? 'shifts' : view === 'DAY' ? 'day shifts' : 'night shifts';
  const Detail = ({ possible, ran, made, ranCap, cap, stopN, stops, none, half }: { possible: number; ran: number; made: number; ranCap: number; cap: number; stopN: number; stops: [string, number, number][]; none: number; half?: number }) => (
    <table className="w-full min-w-[560px] text-left"><tbody>
      <tr className="font-bold"><td className={td}>{plural(possible, shiftWord.replace(/s$/, ''))} possible</td><td className={td}></td><td className={td}>{r0(cap)} rollers capacity</td><td className={td}>100%</td></tr>
      <tr className="border-t border-slate-700"><td className={td + ' font-bold'}>Ran</td><td className={td}>{plural(ran, 'shift')}{ran > 0 ? <> · averaged <b>{pc(made, ranCap)}</b> when running</> : ''}</td><td className={td}></td><td className={td}></td></tr>
      <tr><td className={sub}>   Made</td><td className={sub}></td><td className={sub}>{r0(made)} rollers</td><td className={sub + ' font-bold'}>{pc(made, cap)}</td></tr>
      <tr><td className={sub}>   Lost while running</td><td className={sub}>ran slower than capacity</td><td className={sub}>{r0(Math.max(0, ranCap - made))} rollers</td><td className={sub + ' font-bold'}>{pc(Math.max(0, ranCap - made), cap)}</td></tr>
      <tr className="border-t border-slate-700"><td className={td + ' font-bold'}>Not running</td><td className={td}>{plural(stopN, 'shift')}</td><td className={td}>{r0(stops.reduce((a, s) => a + s[2], 0))} rollers lost</td><td className={td + ' font-bold text-red-400'}>{pc(stops.reduce((a, s) => a + s[2], 0), cap)}</td></tr>
      {stops.map(([t, n, c]) => <tr key={t}><td className={sub}>   {t}</td><td className={sub}>{plural(n, 'shift')}</td><td className={sub}>{r0(c)}</td><td className={sub}>{pc(c, cap)}</td></tr>)}
      {none > 0 && <tr className="border-t border-slate-700"><td className={td + ' font-bold'}>No entry on the sheet</td><td className={td}>{plural(none, 'shift')}</td><td className={td}>{r0(none * (half ?? cap / Math.max(1, possible)))} rollers not accounted for</td><td className={td + ' font-bold'}>{pc(none * (half ?? cap / Math.max(1, possible)), cap)}</td></tr>}
    </tbody></table>);
  return (<div className="rounded-xl border-2 border-slate-700 bg-slate-900 p-4 space-y-4">
    <button onClick={() => setOpen(!open)} aria-expanded={open} className="w-full min-h-12 flex items-center gap-2 text-left">
      <h3 className="text-xl font-bold">Running vs not running{view === 'ALL' ? '' : view === 'DAY' ? ' (day shifts)' : ' (night shifts)'}</h3><span className="ml-auto text-lg font-bold text-slate-400">{open ? 'Hide ▲' : 'Show ▼'}</span></button>
    {open && <>
      <p className="text-lg">Of the full capacity, the headers <b>made {pc(fp.made, F.cap)}</b>, lost <b>{pc(fp.slow, F.cap)}</b> while running slower than capacity, and lost <b className="text-red-400">{pc(fp.stop, F.cap)}</b> ({r0(fp.stop)} rollers) because they were not running{F.none ? <>; <b>{pc(fp.none, F.cap)}</b> has no entry on the sheet</> : ''}.</p>
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">{SEG.map(s => <span key={s.k} className="flex items-center gap-2"><span className={`inline-block h-3 w-5 rounded-sm ${s.cls}`}/>{s.label}</span>)}</div>
      <div className="space-y-2">
        <div className="grid grid-cols-[4.5rem_1fr_3.5rem] items-center gap-2"><span className="font-extrabold">All</span><Bar p={fp} cap={F.cap} title="All headers: capacity split"/><span className="text-right font-bold">{pc(fp.made, F.cap)}</span></div>
        {rows.map(x => { const c = capOf(x); const p = parts(c); return (<button key={x.id} onClick={() => setOpenH(openH === x.id ? '' : x.id)} className="w-full grid grid-cols-[4.5rem_1fr_3.5rem] items-center gap-2 text-left min-h-9">
          <span className="font-bold">{mname(x.id)}</span><Bar p={p} cap={c.cap} title={`${mname(x.id)}: capacity split`}/><span className="text-right font-bold">{pc(p.made, c.cap)}</span></button>); })}
        <p className="text-xs text-slate-500">Each bar is a header’s full capacity for the period. The number on the right is the part it made. Point at a colour to see the rollers; tap a header to open its details below.</p></div>

      <div className="space-y-1"><div className="text-lg font-bold text-amber-300">All headers</div>
        <div className="overflow-x-auto rounded-xl border border-slate-800"><Detail possible={F.possible} ran={F.ran} made={F.made} ranCap={F.ranCap} cap={F.cap} stopN={F.stopN} stops={fs.map(g => [`${g.text} (${Array.from(g.heads).map(mname).join(', ')})`, g.n, g.cap])} none={F.none} half={F.possible ? F.cap / F.possible : 0}/></div></div>

      <div className="space-y-1"><div className="text-lg font-bold text-amber-300">Each header</div>
        <div className="overflow-x-auto rounded-xl border border-slate-800"><table className="w-full min-w-[900px] text-left">
          <thead className="bg-slate-800 text-slate-300 text-sm"><tr>{['Header', 'Shifts possible', 'Ran', 'Average when running', 'Made', 'Lost while running', 'Not running', 'Lost to stops', 'No entry', 'Why not running', ''].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>{rows.map(x => { const c = capOf(x); const p = parts(c); return [
            <tr key={x.id} className="border-t border-slate-800"><td className={td + ' font-bold'}>{mname(x.id)}</td><td className={td}>{x.possible}</td><td className={td}>{x.ran}</td><td className={td + ' font-bold'}>{pc(x.made, c.ranCap)}</td>
              <td className={td}>{pc(p.made, c.cap)}</td><td className={td}>{pc(p.slow, c.cap)}</td><td className={td}>{x.stopN}</td><td className={td + ' font-bold text-red-400'}>{pc(p.stop, c.cap)}</td><td className={td}>{x.none ? `${x.none} (${pc(p.none, c.cap)})` : '—'}</td>
              <td className="px-2 py-2 min-w-[14rem] text-slate-300">{x.stops.length ? x.stops.map(([t, n]) => `${t} ${n}`).join(' · ') : '—'}</td>
              <td className={td}><button className="min-h-10 px-3 rounded-lg border-2 border-slate-700 bg-slate-900 font-bold" onClick={() => setOpenH(openH === x.id ? '' : x.id)}>{openH === x.id ? 'Hide' : 'Details'}</button></td></tr>,
            openH === x.id && <tr key={x.id + 'd'} className="bg-slate-800"><td colSpan={11} className="px-2 py-2"><Detail possible={x.possible} ran={x.ran} made={x.made} ranCap={c.ranCap} cap={c.cap} stopN={x.stopN} stops={x.stops.map(([t, n]) => [t, n, n * x.half])} none={x.none} half={x.half}/></td></tr>]; })}</tbody></table></div></div>
      <p className="text-xs text-slate-500">Shifts possible = every {view === 'ALL' ? 'day and night shift' : view === 'DAY' ? 'day shift' : 'night shift'} of the period that has ended, Sundays left out. A shift’s capacity is half the header’s daily capacity. A stopped shift and a shift with no entry each count as a full shift of capacity lost. Made + lost while running + lost to stops + no entry = 100%.</p>
    </>}
  </div>);
}
