import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import api from '../api.js';
import { useFetch } from '../hooks/useFetch.js';
import { useToast } from '../context/ToastContext.jsx';

const CARD_SHADOW = { boxShadow: '0 2px 8px rgba(0,0,0,0.04)' };

// 'YYYY-MM-DD' in the viewer's local calendar.
export function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// "יום ראשון, 6 בדצמבר 2026" — parsed as a local date, not UTC midnight.
export function formatWorkDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
  if (!m) return value || '';
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

// 'HH:MM:SS' | null pair → "08:00–14:00", "מ-08:00", "עד 14:00" or ''.
export function formatTimeRange(start, end) {
  const s = start ? start.slice(0, 5) : '';
  const e = end ? end.slice(0, 5) : '';
  if (s && e) return `${s}–${e}`;
  if (s) return `מ-${s}`;
  if (e) return `עד ${e}`;
  return '';
}

function BranchLine({ branch, link = false }) {
  if (!branch) return null;
  const logo = branch.company?.logo_url;
  return (
    <div className="flex items-start gap-2.5 min-w-0">
      {logo ? (
        <img src={logo} alt="" className="w-9 h-9 rounded-lg object-contain bg-white border border-slate-100 flex-shrink-0" />
      ) : (
        <div className="w-9 h-9 rounded-lg bg-violet-50 flex items-center justify-center flex-shrink-0">
          <span className="material-symbols-outlined text-brand-purple text-base">location_on</span>
        </div>
      )}
      <div className="min-w-0 flex-1">
        {link ? (
          <Link
            to={`/screening-locations?branch=${branch.id}`}
            className="text-sm font-semibold text-brand-purple hover:underline inline-flex items-center gap-0.5"
          >
            {branch.company?.name ? `${branch.company.name} · ` : ''}{branch.name}
            <span className="material-symbols-outlined text-sm">chevron_left</span>
          </Link>
        ) : (
          <p className="text-sm font-semibold text-slate-700">
            {branch.company?.name ? `${branch.company.name} · ` : ''}{branch.name}
          </p>
        )}
        {branch.address && <p className="text-xs text-slate-400 mt-0.5">{branch.address}</p>}
      </div>
    </div>
  );
}

function EmptyCard({ icon, text }) {
  return (
    <div className="bg-white rounded-2xl border border-slate-100 py-8 flex flex-col items-center gap-2 text-slate-400" style={CARD_SHADOW}>
      <span className="material-symbols-outlined text-3xl opacity-30">{icon}</span>
      <p className="text-sm">{text}</p>
    </div>
  );
}

function sameSelection(a, b) {
  if (a.none !== b.none || a.dayIds.length !== b.dayIds.length) return false;
  const set = new Set(a.dayIds);
  return b.dayIds.every(id => set.has(id));
}

function OpenSurveyCard({ survey, onSaved }) {
  const showToast = useToast();
  const saved = { dayIds: survey.my_day_ids || [], none: !!survey.none_available };
  const [draft, setDraft] = useState(saved);
  const [saving, setSaving] = useState(false);
  const dirty = !sameSelection(draft, saved);
  const canSave = draft.none || draft.dayIds.length > 0;

  function toggleDay(id) {
    setDraft(prev => {
      const has = prev.dayIds.includes(id);
      return { none: false, dayIds: has ? prev.dayIds.filter(x => x !== id) : [...prev.dayIds, id] };
    });
  }

  function toggleNone() {
    setDraft(prev => (prev.none ? { none: false, dayIds: [] } : { none: true, dayIds: [] }));
  }

  async function save() {
    setSaving(true);
    try {
      await api.put(`/screening-surveys/${survey.id}/vote`, { day_ids: draft.none ? [] : draft.dayIds, none_available: draft.none });
      showToast('הזמינות נשמרה', 'success');
      await onSaved();
    } catch (err) {
      const raw = err.response?.data?.error;
      showToast(typeof raw === 'string' ? raw : 'שגיאה בשמירה', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="bg-white rounded-2xl border border-slate-100 px-4 py-4" style={CARD_SHADOW}>
      <div className="flex items-start justify-between gap-2 mb-1">
        <p className="text-base font-extrabold text-slate-800">{survey.title}</p>
        {survey.answered && !dirty && (
          <span className="text-xs font-bold px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-600 flex-shrink-0">שמרת ✓</span>
        )}
      </div>
      {survey.deadline && (
        <p className="text-xs text-slate-500 mb-3">עד {formatWorkDate(survey.deadline)}</p>
      )}
      <p className="text-xs text-slate-400 mb-3">סמן את כל הימים שבהם תוכל לעבוד. אפשר לשנות עד סגירת הסקר.</p>

      <div className="flex flex-col gap-2">
        {survey.days.map(day => {
          const checked = draft.dayIds.includes(day.id);
          const times = formatTimeRange(day.start_time, day.end_time);
          return (
            <label
              key={day.id}
              className={`flex items-start gap-3 rounded-xl border px-3 py-3 cursor-pointer transition-all ${
                checked ? 'border-brand-purple bg-purple-50/60' : 'border-slate-200 bg-white'
              }`}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => toggleDay(day.id)}
                className="mt-1 w-4 h-4 rounded text-brand-purple focus:ring-brand-purple/30 flex-shrink-0"
              />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-bold text-slate-800">
                  {formatWorkDate(day.work_date)}
                  {times && <span className="font-medium text-slate-500"> · {times}</span>}
                </p>
                <div className="mt-2"><BranchLine branch={day.branch} /></div>
                {day.note && <p className="text-xs text-slate-500 mt-2">{day.note}</p>}
              </div>
            </label>
          );
        })}

        <label
          className={`flex items-center gap-3 rounded-xl border px-3 py-3 cursor-pointer transition-all ${
            draft.none ? 'border-rose-300 bg-rose-50/60' : 'border-slate-200 bg-white'
          }`}
        >
          <input
            type="checkbox"
            checked={draft.none}
            onChange={toggleNone}
            className="w-4 h-4 rounded text-rose-500 focus:ring-rose-300 flex-shrink-0"
          />
          <span className="text-sm font-semibold text-slate-700">אף יום לא מתאים</span>
        </label>
      </div>

      <button
        onClick={save}
        disabled={saving || !canSave || (survey.answered && !dirty)}
        className="mt-4 w-full py-3 rounded-2xl text-sm font-bold text-white brand-gradient active:scale-[0.98] transition-all disabled:opacity-40"
        style={{ boxShadow: '0 4px 14px rgba(139,53,217,0.3)' }}
      >
        {saving ? 'שומר...' : survey.answered ? (dirty ? 'עדכן זמינות' : 'שמרת ✓') : 'שמור זמינות'}
      </button>
    </div>
  );
}

function MyDayCard({ day, past, onOpenEquipment }) {
  const times = formatTimeRange(day.start_time, day.end_time);
  const devices = day.devices || [];
  return (
    <div className={`bg-white rounded-2xl border border-slate-100 px-4 py-4 ${past ? 'opacity-60' : ''}`} style={CARD_SHADOW}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-extrabold text-slate-800">{formatWorkDate(day.work_date)}</p>
          {times && <p className="text-xs text-slate-500 mt-0.5">{times}</p>}
        </div>
        <span className={`text-xs font-bold px-2.5 py-1 rounded-lg flex-shrink-0 ${
          day.test_count == null ? 'bg-slate-100 text-slate-500' : 'bg-violet-50 text-brand-purple'
        }`}>
          {day.test_count == null ? 'טרם נקבע' : `${day.test_count} בדיקות`}
        </span>
      </div>

      <div className="mt-3"><BranchLine branch={day.branch} link /></div>
      {day.note && <p className="text-xs text-slate-500 mt-2">{day.note}</p>}

      <p className="text-xs text-slate-600 mt-3 flex items-start gap-1.5">
        <span className="material-symbols-outlined text-sm text-slate-400">group</span>
        {day.coworkers?.length ? `עובדים איתך: ${day.coworkers.join(', ')}` : 'אין עובדים נוספים ביום זה'}
      </p>

      {devices.length > 0 && (
        <div className="mt-3">
          <p className="text-xs font-semibold text-slate-700 mb-1.5">מכשירים נדרשים</p>
          <div className="flex flex-wrap gap-1.5">
            {devices.map(dev => (
              <span
                key={dev.id}
                className={`text-xs font-semibold px-2 py-1 rounded-lg ${dev.has ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'}`}
              >
                {dev.has ? '✓' : '✗'} {dev.name}
              </span>
            ))}
          </div>
        </div>
      )}

      {day.missing_devices && !past && (
        <div className="mt-3 flex items-start gap-2 bg-amber-50 text-amber-700 rounded-xl px-3 py-2.5">
          <span className="material-symbols-outlined text-base">warning</span>
          <p className="text-xs font-semibold">חסרים לך מכשירים הנדרשים בסניף הזה</p>
        </div>
      )}

      {!past && (
        <button
          onClick={onOpenEquipment}
          className="mt-3 flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-xl bg-purple-50 text-brand-purple active:scale-95 transition-all"
        >
          <span className="material-symbols-outlined text-sm">inventory</span>
          הזמנת ציוד
        </button>
      )}
    </div>
  );
}

export default function ScreeningDaysEmployee({ onOpenEquipment }) {
  const navigate = useNavigate();
  const { data, loading, error, reload } = useFetch('/screening-surveys/mine');
  const openEquipment = onOpenEquipment || (() => navigate('/portal?tab=equipment'));

  if (loading && !data) {
    return (
      <div className="flex justify-center py-10">
        <span className="material-symbols-outlined text-3xl text-slate-300 animate-spin">progress_activity</span>
      </div>
    );
  }
  if (error && !data) return <EmptyCard icon="error" text={error} />;

  const openSurveys = data?.open_surveys || [];
  const today = localToday();
  const myDays = data?.my_days || [];
  const upcoming = myDays.filter(d => d.work_date >= today);
  const past = myDays.filter(d => d.work_date < today).reverse();

  return (
    <div>
      <h2 className="text-base font-extrabold text-slate-700 mb-3 px-1 flex items-center gap-2">
        <span className="material-symbols-outlined text-brand-purple text-lg" style={{ fontVariationSettings: "'FILL' 1" }}>how_to_vote</span>
        סקרי זמינות פתוחים
      </h2>
      {openSurveys.length === 0 ? (
        <EmptyCard icon="how_to_vote" text="אין כרגע סקרים פתוחים" />
      ) : (
        <div className="flex flex-col gap-3">
          {openSurveys.map(s => (
            <OpenSurveyCard
              key={`${s.id}:${s.answered}:${s.none_available}:${(s.my_day_ids || []).join(',')}`}
              survey={s}
              onSaved={reload}
            />
          ))}
        </div>
      )}

      <h2 className="text-base font-extrabold text-slate-700 mt-8 mb-3 px-1 flex items-center gap-2">
        <span className="material-symbols-outlined text-brand-purple text-lg" style={{ fontVariationSettings: "'FILL' 1" }}>event_available</span>
        הימים שלי
      </h2>
      {upcoming.length === 0 ? (
        <EmptyCard icon="event_available" text="אין לך ימי סקר קרובים" />
      ) : (
        <div className="flex flex-col gap-3">
          {upcoming.map(d => <MyDayCard key={d.day_id} day={d} onOpenEquipment={openEquipment} />)}
        </div>
      )}

      {past.length > 0 && (
        <>
          <h3 className="text-sm font-extrabold text-slate-500 mt-6 mb-3 px-1">ימים שעברו (30 יום אחרונים)</h3>
          <div className="flex flex-col gap-3">
            {past.map(d => <MyDayCard key={d.day_id} day={d} past onOpenEquipment={openEquipment} />)}
          </div>
        </>
      )}
    </div>
  );
}
