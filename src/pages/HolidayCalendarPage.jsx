import React, { useEffect, useState } from 'react';
import { CalendarDays, Plus, Trash2 } from 'lucide-react';
import { apiFetch } from '../utils/api.js';
import { AlertBanner, ConfirmDialog } from '../components/UiPrimitives.jsx';

export default function HolidayCalendarPage({ perms = {} }) {
  const [holidays, setHolidays] = useState([]);
  const [skipSundays, setSkipSundays] = useState(true);
  const [form, setForm] = useState({ holidayDate: '', holidayName: '', notes: '' });
  const [deleteId, setDeleteId] = useState(null);
  const [banner, setBanner] = useState({ type: 'error', message: '' });

  async function load() {
    try {
      const [rows, settings] = await Promise.all([apiFetch('/master/holidays'), apiFetch('/master/holiday-settings')]);
      setHolidays(Array.isArray(rows) ? rows : []);
      setSkipSundays(Boolean(settings.skipSundays));
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  useEffect(() => { load(); }, []);

  async function saveSettings(next) {
    setSkipSundays(next);
    try {
      await apiFetch('/master/holiday-settings', { method: 'PUT', body: JSON.stringify({ skipSundays: next }) });
      setBanner({ type: 'success', message: 'Collection calendar settings saved.' });
    } catch (err) {
      setSkipSundays(!next);
      setBanner({ type: 'error', message: err.message });
    }
  }

  async function addHoliday(e) {
    e.preventDefault();
    try {
      await apiFetch('/master/holidays', { method: 'POST', body: JSON.stringify(form) });
      setForm({ holidayDate: '', holidayName: '', notes: '' });
      setBanner({ type: 'success', message: 'Holiday added to collection calendar.' });
      await load();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  async function removeHoliday() {
    if (!deleteId) return;
    try {
      await apiFetch(`/master/holidays/${deleteId}`, { method: 'DELETE' });
      setDeleteId(null);
      await load();
    } catch (err) {
      setBanner({ type: 'error', message: err.message });
    }
  }

  return (
    <div className="space-y-4">
      <header>
        <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2"><CalendarDays className="w-5 h-5 text-indigo-600" /> Holiday &amp; Collection Calendar</h1>
        <p className="text-sm text-slate-500">Group collection dates landing on Sundays or holidays shift to the previous working day.</p>
      </header>
      <AlertBanner type={banner.type} message={banner.message} onDismiss={() => setBanner({ type: 'error', message: '' })} />
      <section className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="text-sm font-semibold text-slate-900">Skip Sundays</h2><p className="text-xs text-slate-500">Move Sunday collections to the previous available working day.</p></div>
        <label className="inline-flex items-center gap-2 text-sm font-semibold text-slate-700"><input type="checkbox" checked={skipSundays} disabled={!perms.edit} onChange={(e) => saveSettings(e.target.checked)} /> Enabled</label>
      </section>
      {perms.create && <form onSubmit={addHoliday} className="bg-white border border-slate-200 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
        <label className="text-xs font-semibold text-slate-700">Holiday date<input required type="date" value={form.holidayDate} onChange={(e) => setForm({ ...form, holidayDate: e.target.value })} className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-lg" /></label>
        <label className="text-xs font-semibold text-slate-700">Holiday / festival name<input required value={form.holidayName} onChange={(e) => setForm({ ...form, holidayName: e.target.value })} className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-lg" /></label>
        <label className="text-xs font-semibold text-slate-700">Notes (optional)<input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="mt-1 w-full px-3 py-2 border border-slate-200 rounded-lg" /></label>
        <button className="inline-flex justify-center items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg"><Plus className="w-4 h-4" /> Add holiday</button>
      </form>}
      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 font-semibold text-sm">Configured holidays</div>
        <div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead className="bg-slate-50 text-xs text-slate-500"><tr><th className="px-4 py-3">Date</th><th className="px-4 py-3">Holiday</th><th className="px-4 py-3">Notes</th>{perms.delete && <th className="px-4 py-3 text-right">Action</th>}</tr></thead><tbody className="divide-y divide-slate-100">
          {holidays.map((h) => <tr key={h.id}><td className="px-4 py-3 font-mono-num">{h.holiday_date}</td><td className="px-4 py-3 font-semibold">{h.holiday_name}</td><td className="px-4 py-3 text-slate-500">{h.notes || '—'}</td>{perms.delete && <td className="px-4 py-3 text-right"><button onClick={() => setDeleteId(h.id)} className="text-rose-600 p-2" aria-label="Delete holiday"><Trash2 className="w-4 h-4" /></button></td>}</tr>)}
          {holidays.length === 0 && <tr><td colSpan={perms.delete ? 4 : 3} className="px-4 py-10 text-center text-slate-400">No holidays configured.</td></tr>}
        </tbody></table></div>
      </section>
      <ConfirmDialog open={Boolean(deleteId)} title="Delete Holiday" message="Remove this holiday from the collection calendar?" danger confirmLabel="Delete" onConfirm={removeHoliday} onCancel={() => setDeleteId(null)} />
    </div>
  );
}
