// Admin ציוד → שינועים: send device units between employees by courier (Yair,
// WhatsApp) or Gett. The receiver confirms in the app; then the units move.
import { useState } from 'react';
import { createPortal } from 'react-dom';
import api from '../api.js';
import { useFetch } from '../hooks/useFetch.js';
import AnimatedModal from './AnimatedModal.jsx';
import DatePicker from './DatePicker.jsx';
import { ListSkeleton } from './Skeleton.jsx';
import { copyText } from '../utils/copyText.js';
import { localToday } from '../utils/date.js';
import { formatPhone } from '../utils/phone.js';

const WAREHOUSE = 'warehouse';
const GETT_URL = 'https://business.gett.com/';

const STATUS = {
  pending:      { label: 'ממתין לאישור העובד', cls: 'bg-amber-100 text-amber-700' },
  not_received: { label: 'העובד דיווח שלא קיבל', cls: 'bg-red-100 text-red-600' },
  received:     { label: 'התקבל',               cls: 'bg-emerald-100 text-emerald-700' },
  cancelled:    { label: 'בוטל',                cls: 'bg-slate-100 text-slate-500' },
};

const personName = p => (p ? `${p.first_name || ''} ${p.last_name || ''}`.trim() || p.username : 'מחסן');
const fmtWhen = iso => new Date(iso).toLocaleString('he-IL', { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
const unitText = u => `${u.device_name}${u.serial_number ? ` (${u.serial_number})` : ''}`;

function courierMessage(s, settings) {
  const from = s.from_user;
  const pickupAddr = from ? from.address : settings.warehouse_address;
  const line = (label, p, addr) =>
    `${label}: ${personName(p)}${addr ? ` – ${addr}` : ''}${p?.phone ? ` – ${formatPhone(p.phone)}` : ''}`;
  return [
    'היי יאיר, שינוע ציוד:',
    `ציוד: ${s.units.map(unitText).join(', ')}`,
    line('איסוף מ', from, pickupAddr),
    line('מסירה ל', s.to_user, s.to_user?.address),
    ...(s.pickup_at ? [`איסוף ב: ${fmtWhen(s.pickup_at)}`] : []),
    `צריך להגיע עד: ${fmtWhen(s.needed_by)}`,
    'תודה!',
  ].join('\n');
}

function CopyRow({ label, value }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2 bg-slate-50 rounded-xl px-3 py-2">
      <div className="flex-1 min-w-0">
        <p className="text-[10px] font-bold text-slate-400">{label}</p>
        <p className="text-sm text-slate-800 break-words">{value || <span className="text-red-500 text-xs font-semibold">אין כתובת בפרופיל</span>}</p>
      </div>
      {value && (
        <button onClick={() => copyText(value).then(ok => { if (ok) { setCopied(true); setTimeout(() => setCopied(false), 1500); } })}
          className="w-8 h-8 shrink-0 flex items-center justify-center rounded-lg text-slate-400 hover:text-brand-purple hover:bg-purple-50" title="העתק">
          <span className="material-symbols-outlined text-base">{copied ? 'check' : 'content_copy'}</span>
        </button>
      )}
    </div>
  );
}

export default function DeviceShipmentsAdmin({ users, deviceCatalog, deviceUnits, onUnitsChanged, showToast }) {
  const { data: shipments = [], setData: setShipments, loading, reload } = useFetch('/shipments');
  const { data: settings = { courier_whatsapp: '', warehouse_address: '' }, setData: setSettings } = useFetch('/shipments/settings');

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsForm, setSettingsForm] = useState(null);
  const [form, setForm] = useState(null);       // new-shipment form, null = closed
  const [saving, setSaving] = useState(false);
  const [send, setSend] = useState(null);       // { shipment, text } — send step after create
  const [historyMonth, setHistoryMonth] = useState(localToday().slice(0, 7));

  const deviceName = id => deviceCatalog.find(d => d.id === id)?.name || 'מכשיר';
  const sortedUsers = [...users].sort((a, b) => personName(a).localeCompare(personName(b), 'he'));

  // ── settings ──
  function openSettings() {
    setSettingsForm({ courier_whatsapp: settings.courier_whatsapp || '', warehouse_address: settings.warehouse_address || '' });
    setSettingsOpen(true);
  }
  async function saveSettings() {
    try {
      const { data } = await api.put('/shipments/settings', settingsForm);
      setSettings(data);
      setSettingsOpen(false);
    } catch (err) { showToast(err?.response?.data?.error || 'שמירת ההגדרות נכשלה'); }
  }

  // ── new shipment ──
  function openForm() {
    setForm({ source: '', unitIds: [], to: '', pickDate: localToday(), pickTime: '09:00', date: localToday(), time: '12:00', method: 'yair' });
  }
  const sourceUserId = form?.source === WAREHOUSE ? null : form?.source || undefined;
  const sourceUnits = form && form.source
    ? deviceUnits.filter(u => (u.assigned_user_id || null) === sourceUserId && !u.in_shipment_to)
    : [];
  const holders = sortedUsers.filter(u => deviceUnits.some(x => x.assigned_user_id === u.id && !x.in_shipment_to));

  async function createShipment() {
    if (!form.source) return showToast('יש לבחור מאיפה לאסוף');
    if (!form.unitIds.length) return showToast('יש לבחור לפחות יחידה אחת');
    if (!form.to) return showToast('יש לבחור למי לשלוח');
    if (!form.pickDate || !form.pickTime) return showToast('יש לבחור מתי לאסוף');
    if (!form.date || !form.time) return showToast('יש לבחור מתי צריך להגיע');
    if (new Date(`${form.pickDate}T${form.pickTime}`) > new Date(`${form.date}T${form.time}`)) return showToast('זמן האיסוף מאוחר מזמן ההגעה');
    setSaving(true);
    try {
      const { data } = await api.post('/shipments', {
        from_user_id: sourceUserId ?? null,
        to_user_id: form.to,
        unit_ids: form.unitIds,
        method: form.method,
        pickup_at: new Date(`${form.pickDate}T${form.pickTime}`).toISOString(),
        needed_by: new Date(`${form.date}T${form.time}`).toISOString(),
      });
      setShipments(prev => [data, ...(prev || [])]);
      setForm(null);
      setSend({ shipment: data, text: courierMessage(data, settings) });
      onUnitsChanged();
    } catch (err) { showToast(err?.response?.data?.error || 'יצירת השינוע נכשלה'); }
    finally { setSaving(false); }
  }

  // ── actions on a shipment ──
  async function act(s, path, confirmText) {
    if (confirmText && !confirm(confirmText)) return;
    try {
      await api.post(`/shipments/${s.id}/${path}`);
      await reload();
      onUnitsChanged();
    } catch (err) { showToast(err?.response?.data?.error || 'הפעולה נכשלה'); }
  }

  function openWhatsApp(text) {
    if (!settings.courier_whatsapp) return showToast('יש להגדיר מספר וואטסאפ של יאיר (הגדרות)');
    window.open(`https://wa.me/${settings.courier_whatsapp}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  }

  const open = (shipments || []).filter(s => s.status === 'pending' || s.status === 'not_received');
  const history = (shipments || []).filter(s => (s.status === 'received' || s.status === 'cancelled')
    && (s.resolved_at || s.created_at).slice(0, 7) === historyMonth);

  function ShipmentCard({ s }) {
    const st = STATUS[s.status];
    const active = s.status === 'pending' || s.status === 'not_received';
    return (
      <div className={`bg-white rounded-2xl border px-4 py-3.5 ${s.status === 'not_received' ? 'border-red-200' : 'border-slate-100'}`}
        style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-800">
              {personName(s.from_user)} <span className="material-symbols-outlined text-sm align-middle text-slate-400">arrow_back</span> {personName(s.to_user)}
            </p>
            <p className="text-xs text-slate-500 mt-0.5 break-words">{s.units.map(unitText).join(', ')}</p>
            <p className="text-[11px] text-slate-400 mt-1">
              {s.pickup_at && <>איסוף {fmtWhen(s.pickup_at)} · </>}עד {fmtWhen(s.needed_by)} · {s.method === 'yair' ? 'יאיר (וואטסאפ)' : 'Gett'}
            </p>
          </div>
          <span className={`shrink-0 text-[10px] font-bold px-2 py-1 rounded-lg ${st.cls}`}>{st.label}</span>
        </div>
        {active && (
          <div className="flex flex-wrap gap-2 mt-3">
            <button onClick={() => setSend({ shipment: s, text: courierMessage(s, settings) })}
              className="px-3 py-1.5 rounded-lg text-xs font-bold text-brand-purple bg-purple-50 hover:bg-purple-100">
              {s.method === 'yair' ? 'הודעה ליאיר' : 'פרטים ל-Gett'}
            </button>
            <button onClick={() => act(s, 'mark-received', `לסמן שהשינוע התקבל אצל ${personName(s.to_user)}? היחידות יועברו אליו/ה.`)}
              className="px-3 py-1.5 rounded-lg text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100">
              סמן כהתקבל
            </button>
            <button onClick={() => act(s, 'cancel', 'לבטל את השינוע? היחידות יישארו אצל המקור.')}
              className="px-3 py-1.5 rounded-lg text-xs font-bold text-slate-500 bg-slate-100 hover:bg-slate-200">
              ביטול
            </button>
          </div>
        )}
      </div>
    );
  }

  const inputCls = 'w-full px-3 py-2.5 text-sm rounded-xl border border-slate-200 focus:border-brand-purple/50 focus:outline-none bg-white';

  return (
    <div className="space-y-4">
      {/* Top row: new + settings */}
      <div className="flex items-center gap-2">
        <button onClick={openForm}
          className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-sm font-bold text-white brand-gradient active:scale-95 transition-all"
          style={{ boxShadow: '0 4px 14px rgba(139,53,217,0.25)' }}>
          <span className="material-symbols-outlined text-base">local_shipping</span>
          שינוע חדש
        </button>
        <button onClick={openSettings}
          className="flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-sm font-semibold text-slate-500 bg-white border border-slate-200 active:scale-95">
          <span className="material-symbols-outlined text-base">settings</span>
          הגדרות
        </button>
        {!settings.courier_whatsapp && <span className="text-[11px] text-amber-600 font-semibold">חסר מספר של יאיר</span>}
      </div>

      {/* Open shipments */}
      <section>
        <h3 className="text-sm font-extrabold text-slate-700 mb-2 px-1">שינועים פתוחים</h3>
        {loading && !shipments.length ? <ListSkeleton rows={2} lead={null} lines={3} />
          : open.length === 0 ? <p className="text-xs text-slate-400 px-1 py-3">אין שינועים פתוחים</p>
          : <div className="flex flex-col gap-2">{open.map(s => <ShipmentCard key={s.id} s={s} />)}</div>}
      </section>

      {/* History */}
      <section>
        <div className="flex items-center justify-between mb-2 px-1">
          <h3 className="text-sm font-extrabold text-slate-700">היסטוריית שינועים</h3>
          <input type="month" value={historyMonth} onChange={e => e.target.value && setHistoryMonth(e.target.value)}
            className="text-xs font-semibold text-slate-500 bg-white border border-slate-200 rounded-lg px-2 py-1" />
        </div>
        {history.length === 0 ? <p className="text-xs text-slate-400 px-1 py-3">אין שינועים בחודש זה</p>
          : <div className="flex flex-col gap-2">{history.map(s => <ShipmentCard key={s.id} s={s} />)}</div>}
      </section>

      {/* Modals render at <body>: inside the swipeable tab panel (drag + transform)
          iOS can't scroll them. */}
      {createPortal(<>
      {/* Settings modal */}
      <AnimatedModal open={settingsOpen} onBackdropClick={() => setSettingsOpen(false)} zIndex={40}>
        {settingsOpen && settingsForm && (
          <div className="relative z-50 bg-white rounded-3xl w-[min(26rem,calc(100vw-2rem))] shadow-2xl p-5 space-y-4">
            <h2 className="text-base font-extrabold text-slate-900">הגדרות שינוע</h2>
            <label className="block">
              <span className="block text-xs font-semibold text-slate-500 mb-1">וואטסאפ של יאיר</span>
              <input dir="ltr" inputMode="tel" value={settingsForm.courier_whatsapp} placeholder="050-0000000"
                onChange={e => setSettingsForm(f => ({ ...f, courier_whatsapp: e.target.value }))} className={inputCls} />
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-slate-500 mb-1">כתובת המחסן</span>
              <input value={settingsForm.warehouse_address} placeholder="רחוב, עיר"
                onChange={e => setSettingsForm(f => ({ ...f, warehouse_address: e.target.value }))} className={inputCls} />
            </label>
            <div className="flex gap-2">
              <button onClick={saveSettings} className="flex-1 py-2.5 rounded-xl text-sm font-bold text-white brand-gradient">שמירה</button>
              <button onClick={() => setSettingsOpen(false)} className="px-4 py-2.5 rounded-xl text-sm font-semibold text-slate-500 bg-slate-100">ביטול</button>
            </div>
          </div>
        )}
      </AnimatedModal>

      {/* New shipment modal */}
      <AnimatedModal open={!!form} onBackdropClick={() => !saving && setForm(null)} zIndex={40}>
        {form && (
          <div className="relative z-50 bg-white rounded-3xl w-[min(28rem,calc(100vw-2rem))] shadow-2xl flex flex-col" style={{ maxHeight: '85vh' }}>
            <div className="px-5 py-4 flex items-center justify-between border-b border-slate-100">
              <h2 className="text-base font-extrabold text-slate-900">שינוע חדש</h2>
              <button onClick={() => setForm(null)} className="w-8 h-8 flex items-center justify-center rounded-xl bg-slate-100 text-slate-500">
                <span className="material-symbols-outlined text-base">close</span>
              </button>
            </div>
            <div className="overflow-y-auto overscroll-contain flex-1 min-h-0 px-5 py-4 space-y-4">
              <label className="block">
                <span className="block text-xs font-semibold text-slate-500 mb-1">איסוף מ</span>
                <select value={form.source} onChange={e => setForm(f => ({ ...f, source: e.target.value, unitIds: [], to: f.to === e.target.value ? '' : f.to }))} className={inputCls}>
                  <option value="">בחר/י…</option>
                  <option value={WAREHOUSE}>מחסן</option>
                  {holders.map(u => <option key={u.id} value={u.id}>{personName(u)}</option>)}
                </select>
              </label>

              {form.source && (
                <div>
                  <span className="block text-xs font-semibold text-slate-500 mb-1">יחידות</span>
                  {sourceUnits.length === 0 ? <p className="text-xs text-slate-400">אין יחידות פנויות כאן</p> : (
                    <div className="flex flex-col gap-1.5 max-h-56 overflow-y-auto overscroll-contain" style={{ touchAction: 'pan-y' }}>
                      {sourceUnits.map(u => (
                        <label key={u.id} className="flex items-center gap-3 bg-slate-50 rounded-xl px-3 py-2 cursor-pointer has-[:checked]:bg-purple-50">
                          <input type="checkbox" className="w-4 h-4 accent-brand-purple" checked={form.unitIds.includes(u.id)}
                            onChange={e => setForm(f => ({ ...f, unitIds: e.target.checked ? [...f.unitIds, u.id] : f.unitIds.filter(x => x !== u.id) }))} />
                          <span className="text-sm font-semibold text-slate-800">{deviceName(u.device_id)}</span>
                          <span className="text-xs text-slate-400" dir="ltr">{u.serial_number || (u.no_serial ? 'ללא מספר' : 'חסר מספר')}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <label className="block">
                <span className="block text-xs font-semibold text-slate-500 mb-1">שליחה ל</span>
                <select value={form.to} onChange={e => setForm(f => ({ ...f, to: e.target.value }))} className={inputCls}>
                  <option value="">בחר/י עובד…</option>
                  {sortedUsers.filter(u => u.id !== sourceUserId).map(u => <option key={u.id} value={u.id}>{personName(u)}</option>)}
                </select>
              </label>

              <div>
                <span className="block text-xs font-semibold text-slate-500 mb-1">מתי לאסוף</span>
                <div className="flex gap-2">
                  <div className="flex-1"><DatePicker value={form.pickDate} onChange={v => setForm(f => ({ ...f, pickDate: v }))} /></div>
                  <input type="time" value={form.pickTime} onChange={e => setForm(f => ({ ...f, pickTime: e.target.value }))}
                    className="w-28 px-3 py-2.5 text-sm rounded-xl border border-slate-200 bg-white" dir="ltr" />
                </div>
              </div>

              <div>
                <span className="block text-xs font-semibold text-slate-500 mb-1">צריך להגיע עד</span>
                <div className="flex gap-2">
                  <div className="flex-1"><DatePicker value={form.date} onChange={v => setForm(f => ({ ...f, date: v }))} /></div>
                  <input type="time" value={form.time} onChange={e => setForm(f => ({ ...f, time: e.target.value }))}
                    className="w-28 px-3 py-2.5 text-sm rounded-xl border border-slate-200 bg-white" dir="ltr" />
                </div>
              </div>

              <div>
                <span className="block text-xs font-semibold text-slate-500 mb-1">דרך שינוע</span>
                <div className="flex gap-2">
                  {[{ id: 'yair', label: 'יאיר (וואטסאפ)', icon: 'chat' }, { id: 'gett', label: 'Gett', icon: 'local_taxi' }].map(m => (
                    <button key={m.id} type="button" onClick={() => setForm(f => ({ ...f, method: m.id }))}
                      className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-sm font-bold transition-all ${form.method === m.id ? 'brand-gradient text-white' : 'bg-white border border-slate-200 text-slate-500'}`}>
                      <span className="material-symbols-outlined text-base">{m.icon}</span>{m.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="px-5 py-4 border-t border-slate-100">
              <button onClick={createShipment} disabled={saving}
                className="w-full py-3 rounded-xl text-sm font-bold text-white brand-gradient disabled:opacity-60">
                {saving ? 'שומר…' : 'יצירת שינוע'}
              </button>
              <p className="text-[11px] text-slate-400 mt-2 text-center">העובד/ת המקבל/ת יקבל/ו התראה ויאשר/ו קבלה. רק אז הציוד יעודכן.</p>
            </div>
          </div>
        )}
      </AnimatedModal>

      {/* Send step: WhatsApp to Yair / Gett details */}
      <AnimatedModal open={!!send} onBackdropClick={() => setSend(null)} zIndex={40}>
        {send && (() => {
          const s = send.shipment;
          const pickup = s.from_user ? s.from_user.address : settings.warehouse_address;
          return (
            <div className="relative z-50 bg-white rounded-3xl w-[min(28rem,calc(100vw-2rem))] shadow-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-extrabold text-slate-900">{s.method === 'yair' ? 'הודעה ליאיר' : 'הזמנת Gett'}</h2>
                <button onClick={() => setSend(null)} className="w-8 h-8 flex items-center justify-center rounded-xl bg-slate-100 text-slate-500">
                  <span className="material-symbols-outlined text-base">close</span>
                </button>
              </div>
              {s.method === 'yair' ? (
                <>
                  <textarea value={send.text} onChange={e => setSend(v => ({ ...v, text: e.target.value }))} rows={8}
                    className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-200 focus:border-brand-purple/50 focus:outline-none" />
                  <button onClick={() => openWhatsApp(send.text)}
                    className="w-full flex items-center justify-center gap-2 py-3 rounded-xl text-sm font-bold text-white bg-emerald-500 active:scale-95">
                    <span className="material-symbols-outlined text-base">send</span>
                    פתח וואטסאפ ליאיר
                  </button>
                </>
              ) : (
                <>
                  <CopyRow label={`איסוף – ${personName(s.from_user)}`} value={pickup} />
                  <CopyRow label={`מסירה – ${personName(s.to_user)}`} value={s.to_user?.address} />
                  <p className="text-xs text-slate-500">{s.pickup_at && <>איסוף {fmtWhen(s.pickup_at)} · </>}צריך להגיע עד {fmtWhen(s.needed_by)}</p>
                  <a href={GETT_URL} target="_blank" rel="noopener noreferrer"
                    className="w-full flex items-center justify-center gap-2 py-3 rounded-xl text-sm font-bold text-white bg-slate-900 active:scale-95">
                    <span className="material-symbols-outlined text-base">local_taxi</span>
                    פתח Gett
                  </a>
                </>
              )}
            </div>
          );
        })()}
      </AnimatedModal>
      </>, document.body)}
    </div>
  );
}

