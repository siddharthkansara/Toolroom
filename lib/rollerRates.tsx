'use client';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { FACTORIES } from '@/lib/factories';
import { enterTo, Toast, Err, ring, useFormErrors, type Errs } from '@/lib/formErrors';

// Owner only: rollers per kg for every roller size. Every change is kept as history in the database.
// The shift sheet will use these numbers to turn weight (kg) into a roller count.

type Rate = { roller_id: string; roller_size: string; party_name: string | null; customer_drg: string | null; rollers_per_kg: number | null; set_at: string | null };
type Hist = { rollers_per_kg: number; set_at: string };
const rpcData = <T,>(fn: string, args: object) => (supabase.rpc as unknown as (f: string, a: object) => Promise<{ data: T | null; error: { message: string } | null }>).call(supabase, fn, args);
const inp = 'h-12 rounded-xl bg-slate-900 border-2 border-slate-700 px-3 text-xl w-full text-right';
const lbl = 'block text-sm font-semibold text-slate-300 mb-1';
const btnGreen = 'min-h-14 px-6 rounded-xl bg-green-600 text-white text-xl font-bold disabled:opacity-50';
const chip = (on: boolean) => `px-5 min-h-12 rounded-xl border-2 text-lg font-bold ${on ? 'border-amber-400 bg-amber-400/20' : 'border-slate-700 bg-slate-900'}`;
const fmtRate = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 4 });
const fmtDate = (x: string) => new Date(x).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
const parse = (v: string): number | null => { const s = v.trim().replace(/,/g, ''); if (!/^\d+(\.\d{1,4})?$/.test(s)) return null; const n = +s; return n > 0 && n <= 100000 ? n : null; };

const btnRed = 'min-h-12 px-5 rounded-xl bg-red-600 text-white text-lg font-bold disabled:opacity-50';
const btn2 = 'min-h-12 px-5 rounded-xl border-2 border-slate-700 bg-slate-900 text-lg font-bold';
const txt = 'h-12 rounded-xl bg-slate-900 border-2 border-slate-700 px-3 text-xl w-full';
const cleanName = (v: string) => v.trim().replace(/\s+/g, ' ');

// "Add roller size": a new size + party for this factory, with its rollers per kg if known. The size is then in the one
// roller size list (roller_master) that the order form, shift sheet and stock all use. Tool dimensions are asked by the
// order form the first time a tool is ordered for it.
function AddSize({ fac, rows, onAdded }: { fac: string; rows: Rate[]; onAdded: (msg: string, warn?: boolean) => void }) {
  const [open, setOpen] = useState(false); const [size, setSize] = useState(''); const [party, setParty] = useState(''); const [rate, setRate] = useState(''); const [busy, setBusy] = useState(false);
  const { errs, fail, put, root, onFieldChange } = useFormErrors();
  const parties = Array.from(new Set(rows.map(r => r.party_name).filter((x): x is string => !!x))).sort();
  const name = cleanName(size);
  const others = name ? rows.filter(r => r.roller_size.toLowerCase() === name.toLowerCase()).map(r => r.party_name || 'no party name') : [];
  const close = () => { setOpen(false); setSize(''); setParty(''); setRate(''); fail({}); };

  const add = async () => {
    const pty = cleanName(party); const n = rate.trim() ? parse(rate) : null;
    const E: Errs = {};   // every problem at once, each under its own box
    if (!name) E.size = 'Type the roller size.';
    else if (rows.some(r => r.roller_size.toLowerCase() === name.toLowerCase() && (r.party_name ?? '').toLowerCase() === pty.toLowerCase()))
      E.size = `${name} for ${pty || 'no party'} is already in the list below.`;
    if (!pty) E.party = 'Type the party name. The same size can be for different parties.';
    if (rate.trim() && n == null) E.rate = 'Use a number above 0, up to 4 decimals.';
    fail(E); if (Object.keys(E).length) return;
    setBusy(true);
    const { data, error } = await supabase.from('roller_master').insert({ roller_size: name, party_name: pty, factory_id: fac }).select('id').maybeSingle();
    if (error || !data) { setBusy(false); put('form', error?.code === '23505' ? 'This size for this party already exists. Search for it in the list below.' : `Could not add: ${error?.message ?? 'please try again'}`); return; }
    let rateErr = '';
    if (n != null) { const res = await rpcData<number>('set_roller_rates', { p_rows: [{ roller_id: (data as { id: string }).id, rate: n }] }); if (res.error) rateErr = res.error.message; }
    setBusy(false); close();
    onAdded(rateErr ? `Added ${name} · ${pty}, but rollers per kg was not saved (${rateErr}). Enter it in the list.` : `Added ${name} · ${pty}${n != null ? ` with ${fmtRate(n)} rollers per kg` : ''}.`, !!rateErr);
  };

  if (!open) return <button onClick={() => setOpen(true)} className="min-h-14 px-6 rounded-xl border-2 border-dashed border-green-600 text-green-400 text-xl font-bold">➕ Add roller size</button>;
  return (<div ref={root} onChange={onFieldChange} onKeyDown={enterTo(add, busy)} className="rounded-xl border-2 border-green-600 bg-slate-900 p-4 space-y-3">
    <div className="text-xl font-bold">New roller size for {fac}</div>
    <div className="grid sm:grid-cols-3 gap-3 items-start">
      <label className="block" data-k="size"><span className={lbl}>Roller size</span><input className={txt + ring(errs, 'size')} placeholder="e.g. 31309" value={size} onChange={e => setSize(e.target.value)} autoFocus/><Err errs={errs} k="size"/></label>
      <label className="block" data-k="party"><span className={lbl}>Party name</span><input list={`rate-parties-${fac}`} className={txt + ring(errs, 'party')} value={party} onChange={e => setParty(e.target.value)}/><Err errs={errs} k="party"/></label>
      <datalist id={`rate-parties-${fac}`}>{parties.map(x => <option key={x} value={x}/>)}</datalist>
      <label className="block" data-k="rate"><span className={lbl}>Rollers per kg (can be added later)</span><input inputMode="decimal" className={inp + ring(errs, 'rate')} value={rate} onChange={e => setRate(e.target.value)}/><Err errs={errs} k="rate"/></label></div>
    {others.length > 0 && <p className="text-amber-300 text-sm font-semibold">{name} is already in the list for: {others.join(', ')}. Add it again only for a different party.</p>}
    <p className="text-sm text-slate-400">It shows up in the order form, the shift sheet and stock straight away. The order form asks for the tool sizes the first time a tool is ordered for it.</p>
    <Err errs={errs} k="form"/>
    <div className="flex gap-2 flex-wrap"><button onClick={add} disabled={busy} className={btnGreen}>{busy ? 'Adding…' : 'Add size'}</button>
      <button onClick={close} className="min-h-14 px-6 rounded-xl border-2 border-slate-700 bg-slate-900 text-xl font-bold">Cancel</button></div>
  </div>);
}

export function RollerRates({ factory }: { factory: string }) {
  const [fac, setFac] = useState(factory); const [rows, setRows] = useState<Rate[]>([]); const [busy, setBusy] = useState(true); const [err, setErr] = useState('');
  const [edits, setEdits] = useState<Record<string, string>>({}); const [q, setQ] = useState(''); const [onlyUnset, setOnlyUnset] = useState(false);
  const [saveErr, setSaveErr] = useState('');   // shown in the Save bar, next to the button
  const [msg, setMsg] = useState(''); const [saving, setSaving] = useState(false); const [hist, setHist] = useState<{ id: string; list: Hist[] } | null>(null);

  const load = useCallback(async () => {
    setBusy(true); setErr('');
    const { data, error } = await rpcData<Rate[]>('roller_rates_list', { p_factory: fac });
    if (error) setErr(error.message);
    setRows(error ? [] : data ?? []); setBusy(false);
  }, [fac]);
  useEffect(() => { setEdits({}); setHist(null); setEd(null); setDel(null); setMsg(''); setSaveErr(''); load(); }, [load]);

  const [warn, setWarn] = useState(false);
  // Edit (size + party) and Delete, one row at a time, opened under that row
  const [ed, setEd] = useState<{ id: string; size: string; party: string; err: string } | null>(null);
  const [del, setDel] = useState<{ id: string; err: string } | null>(null); const [rowBusy, setRowBusy] = useState(false);
  const openEdit = (x: Rate) => { setDel(null); setHist(null); setEd(ed?.id === x.roller_id ? null : { id: x.roller_id, size: x.roller_size, party: x.party_name ?? '', err: '' }); };
  const openDel = (x: Rate) => { setEd(null); setHist(null); setDel(del?.id === x.roller_id ? null : { id: x.roller_id, err: '' }); };
  const saveEdit = async () => {
    if (!ed || rowBusy) return;
    const name = cleanName(ed.size), pty = cleanName(ed.party);
    const bad = !name ? 'Type the roller size.' : !pty ? 'Type the party name.'
      : rows.some(x => x.roller_id !== ed.id && x.roller_size.toLowerCase() === name.toLowerCase() && (x.party_name ?? '').toLowerCase() === pty.toLowerCase()) ? `${name} for ${pty} is already in the list.` : '';
    if (bad) { setEd({ ...ed, err: bad }); return; }
    setRowBusy(true);
    const { error } = await supabase.from('roller_master').update({ roller_size: name, party_name: pty }).eq('id', ed.id);
    setRowBusy(false);
    if (error) { setEd({ ...ed, err: error.code === '23505' ? `${name} for ${pty} is already in the list.` : `Could not save: ${error.message}` }); return; }
    setEd(null); flash(`Saved ${name} · ${pty}.`); load();
  };
  const doDelete = async (x: Rate) => {
    if (rowBusy) return; setRowBusy(true);
    const { error } = await rpcData<null>('roller_size_delete', { p_roller: x.roller_id });
    setRowBusy(false);
    if (error) { setDel({ id: x.roller_id, err: error.message }); return; }
    setDel(null); flash(`Deleted ${x.roller_size} · ${x.party_name ?? 'no party'}.`); load();
  };
  const flash = (m: string, w = false) => { setMsg(m); setWarn(w); setTimeout(() => setMsg(''), w ? 9000 : 5000); };
  const unset = rows.filter(r => r.rollers_per_kg == null).length;
  const list = rows
    .filter(r => (!onlyUnset || r.rollers_per_kg == null) && `${r.roller_size} ${r.party_name ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => (a.rollers_per_kg == null ? 0 : 1) - (b.rollers_per_kg == null ? 0 : 1) || a.roller_size.localeCompare(b.roller_size, undefined, { numeric: true }));

  // changes = typed values that are valid and different from the current rate
  const changes = rows.flatMap(r => { const v = edits[r.roller_id]; if (v == null || v.trim() === '') return []; const n = parse(v); return n != null && n !== r.rollers_per_kg ? [{ r, n }] : []; });
  const invalid = rows.filter(r => { const v = edits[r.roller_id]; return v != null && v.trim() !== '' && parse(v) == null; }).length;

  const save = async () => {
    if (!changes.length || invalid) return;
    const big = changes.filter(c => c.r.rollers_per_kg != null && Math.abs(c.n - c.r.rollers_per_kg) / c.r.rollers_per_kg > 0.25);
    if (big.length && !window.confirm(`${big.length} rate${big.length === 1 ? '' : 's'} change by more than 25%:\n${big.slice(0, 6).map(c => `${c.r.roller_size}: ${fmtRate(c.r.rollers_per_kg as number)} to ${fmtRate(c.n)}`).join('\n')}\n\nSave anyway?`)) return;
    setSaving(true);
    const { data, error } = await rpcData<number>('set_roller_rates', { p_rows: changes.map(c => ({ roller_id: c.r.roller_id, rate: c.n })) });
    setSaving(false);
    if (error) { setSaveErr(`Could not save: ${error.message}`); return; }
    setSaveErr(''); setEdits({}); flash(`Saved ${data ?? changes.length} rate${(data ?? changes.length) === 1 ? '' : 's'}.`); load();
  };

  const openHist = async (id: string) => {
    if (hist?.id === id) { setHist(null); return; }
    const { data } = await rpcData<Hist[]>('roller_rate_history_of', { p_roller: id });
    setHist({ id, list: data ?? [] });
  };

  return (<div className="space-y-4">
    <div><h2 className="text-2xl font-bold">Rollers per kg</h2>
      <p className="text-sm text-slate-400">Only the owner can change these numbers. The shift sheet uses them to work out how many rollers were forged from the weight. A roller size with no number cannot be entered on the shift sheet.</p></div>
    <div className="flex gap-2 flex-wrap">{FACTORIES.map(f => <button key={f} onClick={() => setFac(f)} className={chip(fac === f)}>{f}</button>)}</div>
    <AddSize key={fac} fac={fac} rows={rows} onAdded={(m, w) => { flash(m, w); load(); }}/>
    <div className="grid sm:grid-cols-3 gap-3 items-end">
      <label className="block sm:col-span-2"><span className={lbl}>Search roller size or party</span><input className="h-12 rounded-xl bg-slate-900 border-2 border-slate-700 px-3 text-xl w-full" placeholder="Type to search" value={q} onChange={e => setQ(e.target.value)}/></label>
      <button onClick={() => setOnlyUnset(!onlyUnset)} className={chip(onlyUnset)}>Not set yet ({unset})</button></div>
    {busy && <p className="text-slate-400">Loading…</p>}
    {err && <p className="text-red-400 font-semibold">{err}</p>}
    <Toast msg={msg} tone={warn ? 'warn' : undefined}/>
    {!busy && !err && !list.length && <p className="text-slate-500 py-4 text-center">{rows.length ? 'No roller size matches.' : `No roller sizes in ${fac} yet. Tap ➕ Add roller size.`}</p>}
    {list.length > 0 && <div onKeyDown={enterTo(save, saving)} className="rounded-xl border border-slate-700 bg-slate-900 divide-y divide-slate-800">
      <div className="hidden sm:grid grid-cols-[1fr_9rem_10rem_13rem] gap-3 px-4 py-2 text-sm font-semibold text-slate-400"><span>Roller size · Party</span><span className="text-right">Current</span><span className="text-right">New rollers per kg</span><span/></div>
      <datalist id={`rate-parties-edit-${fac}`}>{Array.from(new Set(rows.map(x => x.party_name).filter((x): x is string => !!x))).sort().map(x => <option key={x} value={x}/>)}</datalist>
      {list.map(r => { const v = edits[r.roller_id] ?? ''; const bad = v.trim() !== '' && parse(v) == null; const changed = changes.some(c => c.r.roller_id === r.roller_id);
        return (<div key={r.roller_id} className={changed ? 'bg-amber-400/10' : ''}>
          <div className="grid grid-cols-2 sm:grid-cols-[1fr_9rem_10rem_13rem] gap-x-3 gap-y-1 px-4 py-2 items-center">
            <div className="col-span-2 sm:col-span-1"><div className="text-lg font-extrabold">{r.roller_size}</div><div className="text-sm text-slate-400">{r.party_name ?? 'No party name'}{r.customer_drg ? ` · Drg ${r.customer_drg}` : ''}</div></div>
            <div className="sm:text-right">{r.rollers_per_kg == null ? <span className="text-red-400 font-bold">Not set</span> : <><div className="text-xl font-bold">{fmtRate(r.rollers_per_kg)}</div>{r.set_at && <div className="text-xs text-slate-500">set {fmtDate(r.set_at)}</div>}</>}</div>
            <label className="block"><span className="block text-xs font-semibold text-slate-400 mb-0.5 sm:hidden">New rollers per kg</span>
              <input inputMode="decimal" aria-label={`New rollers per kg for ${r.roller_size}`} className={`${inp} ${bad ? '!border-red-500' : ''}`} value={v} onChange={e => { setEdits({ ...edits, [r.roller_id]: e.target.value }); setSaveErr(''); }} placeholder={r.rollers_per_kg == null ? 'Enter' : ''}/>{bad && <span className="block text-xs text-red-400 font-semibold mt-0.5 sm:text-right">⚠ A number above 0</span>}</label>
            <div className="col-span-2 sm:col-span-1 flex gap-4 sm:justify-end">
              <button onClick={() => { setEd(null); setDel(null); openHist(r.roller_id); }} disabled={r.rollers_per_kg == null} className="min-h-10 text-sm font-bold text-sky-400 disabled:opacity-30">{hist?.id === r.roller_id ? 'Hide' : 'History'}</button>
              <button onClick={() => openEdit(r)} className="min-h-10 text-sm font-bold text-amber-300">{ed?.id === r.roller_id ? 'Close' : 'Edit'}</button>
              <button onClick={() => openDel(r)} className="min-h-10 text-sm font-bold text-red-400">Delete</button></div></div>
          {ed?.id === r.roller_id && <div className="px-4 pb-3 space-y-2" onKeyDown={enterTo(saveEdit, rowBusy)}>
            <div className="grid sm:grid-cols-[1fr_1fr_auto] gap-3 items-end">
              <label className="block"><span className={lbl}>Roller size</span><input className={txt} value={ed.size} onChange={e => setEd({ ...ed, size: e.target.value, err: '' })}/></label>
              <label className="block"><span className={lbl}>Party name</span><input list={`rate-parties-edit-${fac}`} className={txt} value={ed.party} onChange={e => setEd({ ...ed, party: e.target.value, err: '' })}/></label>
              <div className="flex gap-2"><button onClick={saveEdit} disabled={rowBusy} className={btnGreen}>{rowBusy ? 'Saving…' : 'Save'}</button><button onClick={() => setEd(null)} className={btn2}>Cancel</button></div></div>
            <p className="text-sm text-slate-400">The new name shows everywhere, also on old orders and shift sheet lines for this size.</p>
            {ed.err && <div role="alert" className="text-red-400 font-semibold">⚠ {ed.err}</div>}</div>}
          {del?.id === r.roller_id && <div className="px-4 pb-3 space-y-2">
            <div className="font-bold">Delete {r.roller_size} · {r.party_name ?? 'no party'}? Its rollers per kg and tool sizes go too. This cannot be undone.</div>
            <div className="text-sm text-slate-400">Only a size that is not used yet (no orders, stock, shift sheet lines or tool life) can be deleted.</div>
            <div className="flex gap-2"><button onClick={() => doDelete(r)} disabled={rowBusy} className={btnRed}>{rowBusy ? 'Deleting…' : 'Yes, delete'}</button><button onClick={() => setDel(null)} className={btn2}>Cancel</button></div>
            {del.err && <div role="alert" className="text-red-400 font-semibold">⚠ {del.err}</div>}</div>}
          {hist?.id === r.roller_id && <div className="px-4 pb-3 text-sm text-slate-300">{hist.list.length ? hist.list.map((h, i) => <div key={i} className="flex gap-4"><span className="w-28 text-slate-400">{fmtDate(h.set_at)}</span><b>{fmtRate(h.rollers_per_kg)}</b>{i === 0 && <span className="text-slate-500">current</span>}</div>) : 'No changes yet.'}</div>}
        </div>); })}</div>}
    {(changes.length > 0 || invalid > 0 || saveErr) && <div className="sticky bottom-3 rounded-2xl border-2 border-amber-400 bg-slate-900 p-3 flex items-center gap-3 flex-wrap">
      <div className="flex-1 text-lg font-bold">{invalid > 0 ? <span className="text-red-400">{invalid} number{invalid === 1 ? ' is' : 's are'} not valid (use a number above 0, up to 4 decimals)</span> : `${changes.length} change${changes.length === 1 ? '' : 's'} to save`}</div>
      {saveErr && <div role="alert" className="w-full text-red-400 font-semibold">⚠ {saveErr}</div>}
      <button onClick={() => { setEdits({}); setSaveErr(''); }} className="min-h-12 px-5 rounded-xl border-2 border-slate-700 bg-slate-900 text-lg font-bold">Clear</button>
      <button onClick={save} disabled={saving || invalid > 0 || !changes.length} className={btnGreen}>{saving ? 'Saving…' : 'Save'}</button></div>}
  </div>);
}
