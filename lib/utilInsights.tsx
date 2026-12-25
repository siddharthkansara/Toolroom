'use client';
import { useState, type ReactElement } from 'react';
import { mname } from '@/lib/factories';

// "What is going on" box on the Header utilisation tab: the month in plain sentences, worked out from the shift lines.
// Lost rollers: a stopped shift loses what that header makes on its normal running shift this month (its own average);
// an up-and-down header loses the gap between its normal running shifts and its best BEST days.

export const GAP = 10, SLOW = 75, SPREAD = 15, SPLIT = 10, BEST = 21;
export const MOVE = 5, DN = 10, DN_MIN = 3;
export const STREAK = 3, SAME = 3, WEEK = 10, OP_MIN = 3;   // long stop: shifts in a row; same reason on one day: headers; weekday: points below the rest; operator ranking: shifts needed   // vs last month: change worth mentioning; day vs night: gap worth mentioning, running shifts needed on each side   // stops gap, slow when running, up and down, operator / size difference (points or %)
export type ULine = { work_date: string; shift: 'DAY' | 'NIGHT'; machine_id: string; status: string; operator_name: string | null; roller_size: string | null; rollers: number; note: string | null };
export type UHead = { id: string; daily_capacity: number | null };

const pct = (a: number, b: number) => (b > 0 ? (a / b) * 100 : null);
const p0 = (v: number | null) => v == null ? '—' : `${Math.round(v)}%`;
const r0 = (n: number) => Math.round(n).toLocaleString('en-IN');
const sk = (x: ULine) => x.work_date + x.shift;
const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const dayLabel = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
const names = (s: Set<string>) => Array.from(s).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map(mname).join(', ');
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

type Group = { key: string; text: string; shifts: number; heads: Set<string>; lost: number };
type Side = { u: number | null; n: number; stops: number };   // one shift (day or night) of a header: % on running shifts, running shifts, stops
type Gap = { name: string; u: number; n: number };
type Week = { w: number; u: number; rest: number; n: number };   // a weekday well below the other days: its %, the rest, how many of that weekday
type Run = { head: string; reason: string; key: string; n: number; a: string; b: string; lost: number };
type OpRank = { name: string; u: number; n: number; heads: Set<string> };
type HeadStory = { half: number; cells: { d: string; r: number; cap: number }[]; week: Week | null; id: string; real: number | null; run: number | null; b21: number | null; normal: number | null; stopShifts: number; stopLost: number; reasons: [string, number][]; swingLost: number; ops: Gap[]; sizes: Gap[]; opLost: number; runDays: { d: string; p: number }[]; day: Side; night: Side };
type Fix = { text: ReactElement; lost: number };
export type Analysis = { runs: Run[]; same: { d: string; text: string; heads: Set<string> }[]; week: Week | null; ops: OpRank[]; real: number | null; run: number | null; stopShifts: number; stopLost: number; reasons: Group[]; remarks: Group[]; once: number; heads: HeadStory[]; fixes: Fix[] };

// Add one shift to a group keyed by its normalised text (the first spelling seen is shown)
const addTo = (m: Map<string, Group>, text: string, head: string, lost: number) => { const k = norm(text) || text; const g = m.get(k) ?? { key: k, text: text.trim(), shifts: 0, heads: new Set<string>(), lost: 0 }; g.shifts++; g.heads.add(head); g.lost += lost; m.set(k, g); };

// lines: already only the chosen shift(s). heads: only headers with a capacity.
export function analyse(lines: ULine[], heads: UHead[]): Analysis {
  const dates = Array.from(new Set(lines.map(x => x.work_date))).sort();
  const on = new Map(dates.map(d => [d, new Set(lines.filter(x => x.work_date === d).map(x => x.shift)).size]));   // shifts entered that day (same rule as the grid)
  const reasons = new Map<string, Group>(), remarks = new Map<string, Group>(); const fixes: Fix[] = [];
  let fR = 0, fC = 0, fRr = 0, fRc = 0;
  const hs: HeadStory[] = heads.map(h => {
    const half = (h.daily_capacity as number) / 2; const hl = lines.filter(x => x.machine_id === h.id);
    // the grid's cells: one per date, capacity = half a day x shifts entered that day
    // capRun = capacity of only the shifts that made rollers, so a stopped night inside a whole day is left out of "when running"
    const cells = dates.flatMap(d => { const ls = hl.filter(x => x.work_date === d); if (!ls.length) return [];
      const byS = new Map<string, number>(); ls.forEach(x => byS.set(x.shift, (byS.get(x.shift) ?? 0) + x.rollers));
      return [{ d, r: ls.reduce((a, x) => a + x.rollers, 0), cap: half * (on.get(d) ?? 1), capRun: half * Array.from(byS.values()).filter(v => v > 0).length }]; });
    const runC = cells.filter(c => c.r > 0); const sum = (cs: typeof cells, k: 'r' | 'cap' | 'capRun') => cs.reduce((a, c) => a + c[k], 0);
    const best = [...runC].sort((a, b) => b.r / b.capRun - a.r / a.capRun).slice(0, BEST);
    const real = pct(sum(cells, 'r'), sum(cells, 'cap')), run = pct(sum(runC, 'r'), sum(runC, 'capRun')), b21 = pct(sum(best, 'r'), sum(best, 'capRun'));
    fR += sum(cells, 'r'); fC += sum(cells, 'cap'); fRr += sum(runC, 'r'); fRc += sum(runC, 'capRun');
    // shifts of this header
    const sh = new Map<string, { rollers: number; ran: boolean; reason: string | null; notes: string[] }>();
    hl.forEach(x => { const s = sh.get(sk(x)) ?? { rollers: 0, ran: false, reason: null, notes: [] }; s.rollers += x.rollers;
      if (x.status === 'RAN') { s.ran = true; if (x.note?.trim()) s.notes.push(x.note.trim()); } else s.reason = x.note?.trim() || 'No reason given'; sh.set(sk(x), s); });
    const ranS = Array.from(sh.values()).filter(s => s.ran && s.rollers > 0);
    const normal = ranS.length ? ranS.reduce((a, s) => a + s.rollers, 0) / ranS.length : null; const perStop = normal ?? half;
    const stopS = Array.from(sh.values()).filter(s => !s.ran);
    const rs = new Map<string, number>(); stopS.forEach(s => { rs.set(s.reason as string, (rs.get(s.reason as string) ?? 0) + 1); addTo(reasons, s.reason as string, h.id, perStop); });
    ranS.concat(Array.from(sh.values()).filter(s => s.ran && s.rollers === 0)).forEach(s => new Set(s.notes).forEach(n => addTo(remarks, n, h.id, normal != null ? Math.max(0, normal - s.rollers) : 0)));
    const swingLost = b21 != null && run != null && b21 > run ? ((b21 - run) / 100) * sum(runC, 'capRun') : 0;
    // operator / size on this header, at least 2 shifts each
    const util = (key: (x: ULine) => string | null) => { const m = new Map<string, { r: number; s: Set<string> }>(); hl.filter(x => x.status === 'RAN').forEach(x => { const k = key(x); if (!k) return; const g = m.get(k) ?? { r: 0, s: new Set<string>() }; g.r += x.rollers; g.s.add(sk(x)); m.set(k, g); });
      return Array.from(m, ([name, g]) => ({ name, u: (g.r / (half * g.s.size)) * 100, n: g.s.size })).filter(x => x.n >= 2).sort((a, b) => b.u - a.u); };
    const ops = util(x => x.operator_name), sizes = util(x => x.roller_size);
    const lo = ops[ops.length - 1]; const opLost = ops.length >= 2 && ops[0].u - lo.u >= SPLIT ? ((ops[0].u - lo.u) / 100) * half * lo.n : 0;
    if (swingLost >= 1) fixes.push({ lost: swingLost, text: <>{mname(h.id)} is up and down. If its running shifts matched its best {BEST} days ({p0(b21)} instead of {p0(run)}), about <b>{r0(swingLost)} more rollers</b>.</> });
    if (opLost >= 1) fixes.push({ lost: opLost, text: <>On {mname(h.id)}, <b>{lo.name}</b> gets {p0(lo.u)} against {p0(ops[0].u)} for {ops[0].name} ({plural(lo.n, 'shift')}). About <b>{r0(opLost)} rollers</b> short.</> });
    const side = (t: 'DAY' | 'NIGHT'): Side => { const ss = Array.from(sh).filter(([k]) => k.endsWith(t)).map(([, v]) => v); const rn = ss.filter(v => v.ran && v.rollers > 0);
      return { u: rn.length ? (rn.reduce((a, v) => a + v.rollers, 0) / (half * rn.length)) * 100 : null, n: rn.length, stops: ss.filter(v => !v.ran).length }; };
    return { half, cells: cells.map(c => ({ d: c.d, r: c.r, cap: c.cap })), week: null, id: h.id, day: side('DAY'), night: side('NIGHT'), real, run, b21, normal, stopShifts: stopS.length, stopLost: stopS.length * perStop, reasons: Array.from(rs).sort((a, b) => b[1] - a[1]), swingLost, ops, sizes, opLost, runDays: runC.map(c => ({ d: c.d, p: (c.r / c.capRun) * 100 })).sort((a, b) => b.p - a.p) };
  }).filter(x => x.real != null);
  const rg = Array.from(reasons.values()).sort((a, b) => b.lost - a.lost);
  const all = Array.from(remarks.values()); const rm = all.filter(g => g.shifts >= 2).sort((a, b) => b.lost - a.lost || b.shifts - a.shifts);
  // Long stops: the same reason on back-to-back shifts of a header. Sundays are not in the data, so Saturday night
  // then Monday day counts as back to back. A shift with no entry breaks the run.
  const kinds = Array.from(new Set(lines.map(x => x.shift))).sort();          // 'DAY' sorts before 'NIGHT'
  const seq = dates.flatMap(d => kinds.map(t => d + t)); const runs: Run[] = [];
  hs.forEach(h => { const st = new Map<string, string>(), txt = new Map<string, string>();
    lines.filter(x => x.machine_id === h.id).forEach(x => { const k = sk(x); if (x.status === 'RAN') { st.set(k, 'RAN'); return; }
      if (st.get(k) === 'RAN') return; const t = x.note?.trim() || 'No reason given'; const nk = norm(t) || t; st.set(k, nk); if (!txt.has(nk)) txt.set(nk, t); });
    for (let i = 0; i < seq.length;) { const r = st.get(seq[i]); if (!r || r === 'RAN') { i++; continue; }
      let j = i; while (j + 1 < seq.length && st.get(seq[j + 1]) === r) j++;
      const n = j - i + 1; if (n >= STREAK) runs.push({ head: h.id, reason: txt.get(r) as string, key: r, n, a: seq[i], b: seq[j], lost: n * (h.normal ?? h.half) }); i = j + 1; } });
  runs.sort((x, y) => y.n - x.n || y.lost - x.lost);
  // The same reason stopping several headers on the same day
  const sm = new Map<string, { d: string; text: string; heads: Set<string> }>();
  lines.filter(x => x.status === 'NOT_RUNNING').forEach(x => { const t = x.note?.trim() || 'No reason given'; const k = x.work_date + '|' + (norm(t) || t); const g = sm.get(k) ?? { d: x.work_date, text: t, heads: new Set<string>() }; g.heads.add(x.machine_id); sm.set(k, g); });
  const same = Array.from(sm.values()).filter(g => g.heads.size >= SAME).sort((x, y) => y.heads.size - x.heads.size || x.d.localeCompare(y.d)).slice(0, 5);
  // Weekdays: a weekday {WEEK} points or more below the other days (real %, stops included)
  const weekOf = (cells: { d: string; r: number; cap: number }[], minN: number): Week | null => {
    const by = new Map<number, { r: number; cap: number; ds: Set<string> }>(); let tr = 0, tc = 0;
    cells.forEach(c => { const w = new Date(c.d + 'T00:00:00Z').getUTCDay(); const g = by.get(w) ?? { r: 0, cap: 0, ds: new Set<string>() }; g.r += c.r; g.cap += c.cap; g.ds.add(c.d); by.set(w, g); tr += c.r; tc += c.cap; });
    let worst: Week | null = null;
    by.forEach((g, w) => { if (g.ds.size < minN || g.cap <= 0 || tc - g.cap <= 0) return; const u = (g.r / g.cap) * 100, rest = ((tr - g.r) / (tc - g.cap)) * 100;
      if (rest - u >= WEEK && (!worst || rest - u > worst.rest - worst.u)) worst = { w, u, rest, n: g.ds.size }; });
    return worst; };
  hs.forEach(h => { h.week = weekOf(h.cells, 3); });
  // Operators across all headers: % when running = their rollers / capacity of the shifts they ran
  const halfOf = new Map(heads.map(h => [h.id, (h.daily_capacity ?? 0) / 2])); const om = new Map<string, { r: number; c: number; sh: Set<string>; heads: Set<string> }>();
  lines.filter(x => x.status === 'RAN' && x.operator_name && halfOf.get(x.machine_id)).forEach(x => { const g = om.get(x.operator_name as string) ?? { r: 0, c: 0, sh: new Set<string>(), heads: new Set<string>() };
    const k = x.machine_id + sk(x); g.r += x.rollers; if (!g.sh.has(k)) { g.sh.add(k); g.c += halfOf.get(x.machine_id) as number; } g.heads.add(x.machine_id); om.set(x.operator_name as string, g); });
  const ops = Array.from(om, ([name, g]) => ({ name, u: (g.r / g.c) * 100, n: g.sh.size, heads: g.heads })).filter(o => o.n >= OP_MIN).sort((x, y) => y.u - x.u);
  rg.forEach(g => { const lr = runs.find(x => x.key === g.key); if (g.lost >= 1) fixes.push({ lost: g.lost, text: <><b>{g.text}</b> stopped {names(g.heads)} for {plural(g.shifts, 'shift')}{lr ? `, including ${lr.n} in a row on ${mname(lr.head)}` : ''}. About <b>{r0(g.lost)} rollers</b> lost.</> }); });
  rm.forEach(g => { if (g.lost >= 1) fixes.push({ lost: g.lost, text: <>“{g.text}” was written on {plural(g.shifts, 'running shift')} ({names(g.heads)}). Those shifts made about <b>{r0(g.lost)} fewer rollers</b> than normal.</> }); });
  return { runs, same, week: weekOf(hs.flatMap(h => h.cells), 2), ops, real: pct(fR, fC), run: pct(fRr, fRc), stopShifts: hs.reduce((a, x) => a + x.stopShifts, 0), stopLost: hs.reduce((a, x) => a + x.stopLost, 0), reasons: rg, remarks: rm, once: all.length - rm.length,
    heads: hs.sort((a, b) => (a.real as number) - (b.real as number)), fixes: fixes.sort((a, b) => b.lost - a.lost).slice(0, 3) };
}

const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const shiftLabel = (k: string) => `${dayLabel(k.slice(0, 10))} ${k.slice(10) === 'DAY' ? 'day' : 'night'}`;
const P = ({ v }: { v: number | null }) => v == null ? <span className="text-slate-500">—</span> : <span className={v >= 85 ? 'text-green-400 font-bold' : v >= 60 ? 'text-amber-300 font-bold' : 'text-red-400 font-bold'}>{v.toFixed(1)}%</span>;
const h4 = 'text-lg font-bold text-amber-300';

// How the numbers in "What is going on" are worked out (closed until tapped)
function HowWorked() {
  const [open, setOpen] = useState(false); const h = 'text-lg font-bold text-amber-300 mt-4'; const td = 'px-2 py-1.5 border-t border-slate-700';
  const T = ({ head, rows }: { head: string[]; rows: (string | ReactElement)[][] }) => <div className="overflow-x-auto"><table className="text-left min-w-[480px]"><thead className="text-sm text-slate-400"><tr>{head.map(x => <th key={x} className="px-2 py-1">{x}</th>)}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={td}>{c}</td>)}</tr>)}</tbody></table></div>;
  return (<div className="rounded-xl border-2 border-slate-700 bg-slate-900">
    <button onClick={() => setOpen(!open)} aria-expanded={open} className="w-full min-h-12 px-4 py-2 flex items-center gap-2 text-left text-lg font-bold text-sky-400">
      ❓ How these numbers are worked out <span className="ml-auto text-slate-400">{open ? 'Hide ▲' : 'Show ▼'}</span></button>
    {open && <div className="px-4 pb-4 space-y-2 text-slate-300">
      <div className={h}>“Made X% of what it could”</div>
      <p><b>X = rollers the header made ÷ rollers it could have made.</b></p>
      <ul className="list-disc pl-6 space-y-1">
        <li><b>Rollers made</b> = all its shift lines this month. Sundays are not counted.</li>
        <li><b>Could have made</b> = one shift’s capacity × the shifts counted. One shift is half the daily capacity set in Dashboard → Shift sheet reports → Headers (2,000 a day = 1,000 a shift).</li>
        <li>A <b>running shift</b> counts, whatever it made. A <b>Not running</b> shift counts as 0 made, so it pulls the % down.</li>
        <li>A day with <b>no entry at all</b> for that header is not counted (no information, not 0).</li>
        <li>On <b>Whole day</b>: if the factory entered both shifts that day but the header has only one, the missing shift counts as 0.</li></ul>
      <T head={['HD-1, 10 days', 'Shifts', 'Rollers']} rows={[['Ran', '17', '13,450'], ['Not running (No wire)', '3', '0'], [<b key="t">Counted</b>, <b key="s">20</b>, <b key="r">13,450</b>]]}/>
      <p>Could have made = 20 × 1,000 = 20,000. Made 13,450 ÷ 20,000 = <b>67%</b>.</p>
      <p><b>“On the shifts it ran”</b> leaves out the stopped shifts: 13,450 ÷ (17 × 1,000) = <b>79%</b>. The gap (12 points) is what the stops cost. The factory figure adds up every header’s rollers and capacity the same way.</p>

      <div className={h}>Rollers lost: a stopped shift</div>
      <p>A stopped shift loses what <b>that header</b> makes on a <b>normal running shift</b>: its rollers this month ÷ its shifts that made rollers. Each header has its own normal; stopped shifts are not in it, so they do not pull it down. It is per <b>shift</b>: a whole day off is 2 stopped shifts. If a header never ran this month, a stopped shift counts as its full shift capacity.</p>
      <T head={['Header', 'Rollers', 'Running shifts', 'Normal shift', 'Stopped', 'Lost']} rows={[['HD-1', '13,450', '17', '791', '3', '3 × 791 = 2,373'], ['HD-2', '17,400', '19', '916', '1', '1 × 916 = 916'], [<b key="f">Factory</b>, '', '', '', <b key="s">4</b>, <b key="l">about 3,289</b>]]}/>
      <p>If all 4 stops were “No wire”, No wire = 2,373 + 916 = about 3,289 rollers. The same reason is added up across headers (capitals and spelling marks ignored, so “No wire” and “no wire!” are one reason).</p>

      <div className={h}>Rollers lost: a remark on a running shift</div>
      <p>For each running shift with that remark: the header’s normal shift − what that shift made (0 if it made more). Example: HD-2 normal 916, the “Die broken” shift made 300, so about 616 fewer. Only remarks written 2 or more times are listed.</p>

      <div className={h}>Rollers short: a weaker operator</div>
      <p>Each operator’s % on that header. The gap between the best and the weakest, × one shift’s capacity × the weakest operator’s shifts. Example on HD-1: Ramesh 90%, Suresh 60%, 1,000 a shift, Suresh 5 shifts: 30% × 1,000 × 5 = 1,500. Only when both have at least 2 shifts there and the gap is {SPLIT} points or more.</p>

      <div className={h}>More rollers possible: up and down</div>
      <p>The gap between its best {BEST} days and its normal running %, × the capacity of all its running shifts. Example: best {BEST} days 92%, running 80%, running capacity 20,000: 12% × 20,000 = 2,400. Shown when the gap is {SPREAD} points or more.</p>

      <div className={h}>Compared with last month</div>
      <p>Last month is worked out the same way (Sundays left out, the same Day / Night choice). A header’s change is mentioned only when it moved {MOVE} points or more (74% to 52% is mentioned, 80% to 83% is not). Stop reasons show last month’s shifts, or “new this time”. While the month is still running, the days so far are compared with the whole of last month. On the Dashboard, a period that is not a whole month is compared with the same number of days just before it.</p>
      <div className={h}>Day shift against night shift</div>
      <p>Only on Whole day. Each shift’s % on its running shifts. Mentioned when they differ by {DN} points or more and each side has at least {DN_MIN} running shifts (day 88%, night 70% is mentioned; 82% and 78% is not). “Most stops on one shift” needs at least 3 stops, with 3 out of 4 or more on that shift.</p>

      <div className={h}>Long stops</div>
      <p>The same reason on back-to-back shifts of one header, {STREAK} shifts or more. Sundays are skipped, so Saturday night then Monday day counts as back to back; a shift with no entry breaks the run. Rollers lost = shifts × that header’s normal running shift. Also listed: one reason that stopped {SAME} or more headers on the same day.</p>
      <div className={h}>Weekdays</div>
      <p>Each weekday’s real % (stopped shifts count as 0) against all the other days together. Mentioned when it is {WEEK} points or more lower: for all headers when that weekday came at least twice, for one header at least 3 times.</p>
      <div className={h}>Operators, all headers</div>
      <p>An operator’s rollers ÷ the capacity of the shifts they ran, on every header they worked on. Only operators with {OP_MIN} or more running shifts. A big size or a slow header pulls an operator down, so compare operators on the same header too.</p>

      <div className={h}>Keep in mind</div>
      <ul className="list-disc pl-6 space-y-1">
        <li>These are <b>estimates</b>, from what each header did on its own normal days.</li>
        <li><b>Do not add the kinds together.</b> One bad day can be in the operator gap, a remark and “up and down” at once. The headline “rollers lost” counts only stopped shifts, so it is not counted twice.</li>
        <li><b>Size is never counted as a loss</b>: a small size naturally makes more rollers a shift than a big one.</li>
        <li>Capacity is <b>one number per header</b>, whatever size it runs. A header on a big size all month looks lower than one on small sizes.</li>
        <li>What gets mentioned: stops are “the main problem” when they cost {GAP} points or more; “slow when running” is below {SLOW}%.</li></ul>
    </div>}</div>);
}

export function GoingOn({ factory, when, a, prev, partial, both, before }: { factory: string; when: string; a: Analysis; prev: Analysis | null; partial: boolean; both: boolean; before: string }) {
  const lm = prev && prev.real != null ? prev : null;     // last month, when it has data
  const pv = (id: string) => lm?.heads.find(x => x.id === id);
  const move = (now: number | null, was: number | null) => now == null || was == null ? '' : now - was >= 1 ? 'up from' : was - now >= 1 ? 'down from' : 'the same as';
  const [open, setOpen] = useState(false);
  const icon = (v: number | null) => v == null ? '⚪' : v >= 85 ? '🟢' : v >= 60 ? '🟠' : '🔴';
  return (<div className="rounded-xl border-2 border-amber-400 bg-slate-900 p-4 space-y-4">
    <button onClick={() => setOpen(!open)} aria-expanded={open} className="w-full min-h-12 flex items-center gap-2 text-left">
      <h3 className="text-xl font-bold">What is going on{when}</h3><span className="ml-auto text-lg font-bold text-slate-400">{open ? 'Hide ▲' : 'Show ▼'}</span></button>
    {open && <><div className="space-y-1">
      <p className="text-lg">{factory} made <P v={a.real}/> of what its headers could make. On the shifts they ran, they did <P v={a.run}/>.
        {a.stopShifts > 0 ? <> Headers were stopped on <b>{plural(a.stopShifts, 'shift')}</b>, about <b>{r0(a.stopLost)} rollers</b> lost.</> : ' No header was stopped.'}</p>
      {lm ? <p className="text-lg">Compared with {before}{partial ? ' (this period is not finished yet)' : ''}: {move(a.real, lm.real)} <P v={lm.real}/> made. Stops: {plural(a.stopShifts, 'shift')}, {a.stopShifts > lm.stopShifts ? 'up' : a.stopShifts < lm.stopShifts ? 'down' : 'the same as'}{a.stopShifts === lm.stopShifts ? '' : ' from'} {plural(lm.stopShifts, 'shift')}{lm.stopShifts ? ` (about ${r0(lm.stopLost)} rollers)` : ''}.</p>
        : <p className="text-sm text-slate-400">No shift sheet data in {before} to compare with.</p>}</div>

    {a.fixes.length > 0 && <div className="space-y-1"><div className={h4}>Fix these first</div>
      <ol className="list-decimal pl-6 space-y-1 text-lg">{a.fixes.map((f, i) => <li key={i}>{f.text}</li>)}</ol>
      <p className="text-xs text-slate-500">Ranked by rollers lost. A stopped shift counts as that header’s normal running shift this month.</p></div>}

    {a.reasons.length > 0 && <div className="space-y-1"><div className={h4}>Why headers stopped</div>
      <ul className="list-disc pl-6 space-y-0.5 text-slate-300">{a.reasons.map(g => <li key={g.text}><b>{g.text}</b>: {plural(g.shifts, 'shift')} on {names(g.heads)} · about {r0(g.lost)} rollers lost{g.heads.size >= 2 ? ' · more than one header, so look for a common cause' : ''}{lm ? (() => { const o = lm.reasons.find(x => x.key === g.key); return o ? ` · ${before} ${plural(o.shifts, 'shift')}` : ' · new this time'; })() : ''}</li>)}</ul></div>}

    {(a.runs.length > 0 || a.same.length > 0) && <div className="space-y-1"><div className={h4}>Long stops</div>
      <ul className="list-disc pl-6 space-y-0.5 text-slate-300">
        {a.runs.slice(0, 8).map((r, i) => <li key={'r' + i}><b>{mname(r.head)}</b> was stopped for <b>{r.reason}</b> for <b>{r.n} shifts in a row</b> ({shiftLabel(r.a)} to {shiftLabel(r.b)}), about {r0(r.lost)} rollers lost.</li>)}
        {a.runs.length > 8 && <li>{plural(a.runs.length - 8, 'more long stop')}.</li>}
        {a.same.map((g, i) => <li key={'s' + i}><b>{g.text}</b> stopped <b>{g.heads.size} headers</b> on {dayLabel(g.d)} ({names(g.heads)}). Looks like one shared cause.</li>)}</ul></div>}

    {(a.week || a.heads.some(x => x.week)) && <div className="space-y-1"><div className={h4}>Weekdays</div>
      <ul className="list-disc pl-6 space-y-0.5 text-slate-300">
        {a.week && <li>All headers: <b>{WD[a.week.w]}s</b> made {p0(a.week.u)}, against {p0(a.week.rest)} on the other days ({Math.round(a.week.rest - a.week.u)} points lower, {plural(a.week.n, WD[a.week.w])}).</li>}
        {a.heads.filter(x => x.week).map(x => { const w = x.week as Week; return <li key={x.id}><b>{mname(x.id)}</b>: {WD[w.w]}s {p0(w.u)} against {p0(w.rest)} on other days.</li>; })}</ul></div>}

    {a.ops.length >= 2 && <div className="space-y-1"><div className={h4}>Operators, all headers</div>
      <div className="overflow-x-auto rounded-xl border border-slate-800"><table className="w-full min-w-[520px] text-left">
        <thead className="bg-slate-800 text-slate-300 text-sm"><tr>{['#', 'Operator', '% when running', 'Shifts', 'Headers'].map(t => <th key={t} className="px-2 py-2">{t}</th>)}</tr></thead>
        <tbody>{a.ops.map((o, i) => <tr key={o.name} className="border-t border-slate-800"><td className="px-2 py-1.5 text-slate-400">{i + 1}</td><td className="px-2 py-1.5 font-bold">{o.name}</td><td className="px-2 py-1.5"><P v={o.u}/></td><td className="px-2 py-1.5">{o.n}</td><td className="px-2 py-1.5 text-slate-300">{names(o.heads)}</td></tr>)}</tbody></table></div>
      <p className="text-xs text-slate-500">Only operators with at least {OP_MIN} running shifts. Headers and sizes differ, so read this together with each header’s own operator note below.</p></div>}

    {(a.remarks.length > 0 || a.once > 0) && <div className="space-y-1"><div className={h4}>Remarks written on running shifts</div>
      {a.remarks.length > 0 && <ul className="list-disc pl-6 space-y-0.5 text-slate-300">{a.remarks.map(g => <li key={g.text}>“{g.text}”: {plural(g.shifts, 'shift')} on {names(g.heads)}{g.lost >= 1 ? ` · about ${r0(g.lost)} rollers below normal` : ' · output was normal on those shifts'}</li>)}</ul>}
      {a.once > 0 && <p className="text-sm text-slate-400">{plural(a.once, 'other remark')} written only once. See them in the Production table.</p>}</div>}

    <div className="space-y-2"><div className={h4}>Each header, worst first</div>{a.heads.map(x => { const lost = x.real != null && x.run != null ? x.run - x.real : 0; const L: ReactElement[] = [];
      const was = pv(x.id)?.real ?? null; if (x.real != null && was != null && Math.abs(x.real - was) >= MOVE) L.push(<li key="m" className={x.real < was ? 'text-red-400 font-semibold' : 'text-green-400 font-semibold'}>{x.real < was ? 'Fell' : 'Rose'} from {p0(was)} ({before}) to {p0(x.real)}.</li>);
      if (both && x.day.u != null && x.night.u != null && x.day.n >= DN_MIN && x.night.n >= DN_MIN && Math.abs(x.day.u - x.night.u) >= DN) { const nl = x.night.u < x.day.u;
        L.push(<li key="dn">The <b>{nl ? 'night' : 'day'} shift</b> does {Math.round(Math.abs(x.day.u - x.night.u))} points less than the {nl ? 'day' : 'night'} shift when running ({p0(nl ? x.night.u : x.day.u)} against {p0(nl ? x.day.u : x.night.u)}).</li>); }
      if (both && x.stopShifts >= 3) { const big = Math.max(x.day.stops, x.night.stops); if (big >= 0.75 * x.stopShifts) L.push(<li key="ds">Most of its stops are on the <b>{x.night.stops > x.day.stops ? 'night' : 'day'} shift</b> ({big} of {x.stopShifts}).</li>); }
      if (x.week) L.push(<li key="wk">{WD[x.week.w]}s are weak: {p0(x.week.u)} against {p0(x.week.rest)} on other days.</li>);
      if (x.stopShifts) L.push(<li key="s">Stopped {plural(x.stopShifts, 'shift')}: {x.reasons.slice(0, 3).map(([k, c]) => `${k} ${c}`).join(', ')}{x.reasons.length > 3 ? ', others' : ''}. About <b>{r0(x.stopLost)} rollers</b> lost{lost >= 1 ? <>; on the shifts it ran it did {p0(x.run)}</> : ''}.{lost >= GAP ? <b className="text-red-400"> Stops are its main problem.</b> : ''}</li>);
      if (x.run != null && x.run < SLOW) L.push(<li key="w">Even when running it is slow: <b>{p0(x.run)}</b>{x.normal != null ? `, about ${r0(x.normal)} rollers a shift` : ''}.</li>);
      const o = x.ops; if (x.opLost >= 1) L.push(<li key="o">Operator <b>{o[0].name}</b> gets {p0(o[0].u)} on it ({plural(o[0].n, 'shift')}), <b>{o[o.length - 1].name}</b> only {p0(o[o.length - 1].u)} ({plural(o[o.length - 1].n, 'shift')}).</li>);
      const z = x.sizes; if (z.length >= 2 && z[0].u - z[z.length - 1].u >= SPLIT) L.push(<li key="z">Size <b>{z[0].name}</b> runs at {p0(z[0].u)}, size <b>{z[z.length - 1].name}</b> at {p0(z[z.length - 1].u)}. Sizes differ by nature, so compare a size with itself month to month.</li>);
      if (x.b21 != null && x.run != null && x.b21 - x.run >= SPREAD && x.runDays.length > 1) { const hi = x.runDays[0], lo = x.runDays[x.runDays.length - 1];
        L.push(<li key="u">Up and down: on its best {BEST} days it did {p0(x.b21)}. Best day {dayLabel(hi.d)} {p0(hi.p)}, poorest running day {dayLabel(lo.d)} {p0(lo.p)}.</li>); }
      if (!L.length) L.push(<li key="ok">{x.real != null && x.real >= 85 ? 'Running well. Nothing stands out.' : 'No single cause stands out.'}</li>);
      return (<div key={x.id} className="rounded-xl bg-slate-800 px-3 py-2"><div className="text-lg font-bold">{icon(x.real)} {mname(x.id)} made <P v={x.real}/> of what it could.</div>
        <ul className="list-disc pl-6 text-slate-300 space-y-0.5">{L}</ul></div>); })}</div>
    <HowWorked/></>}
  </div>);
}
