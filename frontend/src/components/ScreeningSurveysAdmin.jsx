import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import api from '../api.js';
import { useFetch } from '../hooks/useFetch.js';
import { useToast } from '../context/ToastContext.jsx';
import AnimatedModal from './AnimatedModal.jsx';
import { parseDate, toHHMM, formatTimeRange } from '../utils/date.js';
import { branchLabel } from '../utils/screening.js';

// ── Pure helpers ───────────────────────────────────────────────────────────

const STATUS_LABELS = { draft: 'טיוטה', open: 'פתוח להצבעה', closed: 'סגור', published: 'פורסם' };
const STATUS_CHIP = {
  draft: 'bg-slate-100 text-slate-600',
  open: 'bg-emerald-50 text-emerald-700',
  closed: 'bg-amber-50 text-amber-700',
  published: 'bg-brand-purple/10 text-brand-purple',
};

// Button look per status action. Which actions are allowed comes from the
// backend (`allowed_transitions` in the survey detail).
// `notify` = the move offers the "שלח התראה לעובדים" checkbox.
const ACTION_UI = {
  open:    { label: 'פתח להצבעה', icon: 'how_to_vote', notify: true },
  close:   { label: 'סגור הצבעה', icon: 'lock', notify: false },
  reopen:  { label: 'פתח מחדש', icon: 'lock_open', notify: false },
  publish: { label: 'פרסם שיבוץ', icon: 'campaign', notify: true },
};

export function statusActions(allowedTransitions = []) {
  return allowedTransitions
    .filter(({ action }) => ACTION_UI[action])
    .map(({ action }) => ({ action, ...ACTION_UI[action] }));
}

// Same rule as the backend's screening_day_update: a date or branch change
// (fields left out = unchanged) wipes the day's votes + assignments.
export function dayEditClears(day, patch) {
  return (patch.work_date !== undefined && patch.work_date !== day.work_date)
    || (patch.branch_id !== undefined && patch.branch_id !== day.branch_id);
}

export function clearedMessage(day) {
  const v = day.voters.length;
  const a = day.assignments.length;
  if (!v && !a) return null;
  return `פעולה זו תמחק ${v} סימוני זמינות ו-${a} שיבוצים של היום הזה.`;
}

function errMsg(err, fallback) {
  const raw = err?.response?.data?.error;
  return typeof raw === 'string' ? raw : fallback;
}

function dayLabel(value) {
  const d = parseDate(value);
  return d ? d.toLocaleDateString('he-IL', { weekday: 'short', day: 'numeric', month: 'numeric', year: 'numeric' }) : '';
}

function shortDate(value) {
  const d = parseDate(value);
  return d ? d.toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric', year: '2-digit' }) : '';
}

// ── Small UI pieces ────────────────────────────────────────────────────────

const card = 'bg-white rounded-2xl border border-slate-100';
const cardShadow = { boxShadow: '0 2px 8px rgba(0,0,0,0.04)' };
const inputCls = 'w-full px-3 py-2.5 text-sm rounded-xl border border-slate-200 focus:border-brand-purple/50 focus:outline-none bg-white';

function StatusChip({ status }) {
  return (
    <span className={`text-[11px] font-bold px-2.5 py-1 rounded-xl shrink-0 ${STATUS_CHIP[status] || STATUS_CHIP.draft}`}>
      {STATUS_LABELS[status] || status}
    </span>
  );
}

function Tag({ tone = 'slate', children }) {
  const tones = {
    slate: 'bg-slate-100 text-slate-600',
    purple: 'bg-brand-purple/10 text-brand-purple',
    amber: 'bg-amber-50 text-amber-700',
    rose: 'bg-rose-50 text-rose-700',
  };
  return <span className={`text-[10px] font-bold px-2 py-0.5 rounded-lg ${tones[tone]}`}>{children}</span>;
}

function PersonTags({ assigned, voted, timeOff, missing }) {
  return (
    <>
      {assigned && <Tag tone="purple">משובץ</Tag>}
      {voted === false && <Tag>לא סימן זמינות</Tag>}
      {timeOff && <Tag tone="amber">חופשה</Tag>}
      {missing?.length > 0 && <Tag tone="rose">חסר ציוד: {missing.join(', ')}</Tag>}
    </>
  );
}

function NotifyCheckbox({ checked, onChange, label = 'שלח התראה לעובדים' }) {
  return (
    <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)}
        className="w-4 h-4 accent-[#8B35D9]" />
      {label}
    </label>
  );
}

function Spinner() {
  return (
    <div className="flex justify-center py-10">
      <span className="material-symbols-outlined text-3xl text-slate-300 animate-spin">progress_activity</span>
    </div>
  );
}

// confirm: {title, message, confirmLabel?, notifyLabel?, onConfirm(notify)}.
// notifyLabel shows an unchecked "notify" checkbox whose value goes to onConfirm.
function ConfirmModal({ confirm, onClose }) {
  const [busy, setBusy] = useState(false);
  const [notify, setNotify] = useState(false);
  useEffect(() => { setNotify(false); }, [confirm]);
  async function run() {
    setBusy(true);
    try { await confirm.onConfirm(notify); onClose(); } finally { setBusy(false); }
  }
  return (
    <AnimatedModal open={!!confirm} onBackdropClick={busy ? undefined : onClose} zIndex={60}>
      {confirm && (
        <div className="bg-white rounded-3xl w-full max-w-sm p-6 shadow-2xl">
          <div className="w-12 h-12 bg-red-100 rounded-2xl flex items-center justify-center mb-4">
            <span className="material-symbols-outlined text-red-600" style={{ fontVariationSettings: "'FILL' 1" }}>warning</span>
          </div>
          <h3 className="text-lg font-bold text-slate-800 mb-1">{confirm.title}</h3>
          <p className="text-sm text-slate-500 mb-6">{confirm.message}</p>
          {confirm.notifyLabel && (
            <div className="-mt-3 mb-5">
              <NotifyCheckbox checked={notify} onChange={setNotify} label={confirm.notifyLabel} />
            </div>
          )}
          <div className="flex gap-3">
            <button onClick={onClose} disabled={busy}
              className="flex-1 px-4 py-2.5 rounded-2xl text-sm font-bold bg-slate-100 text-slate-600 hover:bg-slate-200 transition-all disabled:opacity-50">
              ביטול
            </button>
            <button onClick={run} disabled={busy}
              className="flex-1 px-4 py-2.5 rounded-2xl text-sm font-bold bg-red-500 text-white hover:bg-red-600 transition-all disabled:opacity-50">
              {busy ? 'מבצע…' : confirm.confirmLabel || 'אישור'}
            </button>
          </div>
        </div>
      )}
    </AnimatedModal>
  );
}

// ── Survey list ────────────────────────────────────────────────────────────

function SurveyRow({ survey, onOpen }) {
  const range = survey.first_date
    ? (survey.first_date === survey.last_date ? shortDate(survey.first_date) : `${shortDate(survey.first_date)} – ${shortDate(survey.last_date)}`)
    : 'אין ימים';
  return (
    <button onClick={() => onOpen(survey.id)} className={`${card} w-full text-start px-4 py-3.5 active:scale-[0.99] transition-all`} style={cardShadow}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-bold text-slate-800 truncate">{survey.title}</p>
        <StatusChip status={survey.status} />
      </div>
      <p className="text-xs text-slate-400 mt-1">
        {range}
        {survey.deadline && ` · הצבעה עד ${shortDate(survey.deadline)}`}
      </p>
      <div className="flex gap-3 mt-2 text-[11px] text-slate-500">
        <span className="flex items-center gap-1"><span className="material-symbols-outlined text-sm">calendar_month</span>{survey.day_count} ימים</span>
        <span className="flex items-center gap-1"><span className="material-symbols-outlined text-sm">how_to_vote</span>{survey.response_count} ענו</span>
        <span className="flex items-center gap-1"><span className="material-symbols-outlined text-sm">assignment_ind</span>{survey.assignment_count} שיבוצים</span>
      </div>
    </button>
  );
}

function SurveyList({ onOpen }) {
  const showToast = useToast();
  const { data: surveys = [], loading, error, reload } = useFetch('/screening-surveys');
  const [title, setTitle] = useState('');
  const [deadline, setDeadline] = useState('');
  const [creating, setCreating] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  async function create(e) {
    e.preventDefault();
    if (!title.trim()) return;
    setCreating(true);
    try {
      const { data } = await api.post('/screening-surveys', { title: title.trim(), deadline: deadline || null });
      setTitle(''); setDeadline('');
      reload({ background: true });
      onOpen(data.id);
    } catch (err) {
      showToast(errMsg(err, 'שגיאה ביצירת הסקר'), 'error');
    } finally {
      setCreating(false);
    }
  }

  const active = surveys.filter(s => s.status !== 'published');
  const history = surveys.filter(s => s.status === 'published');

  return (
    <div className="space-y-4">
      <form onSubmit={create} className={`${card} p-4 space-y-3`} style={cardShadow}>
        <p className="text-sm font-bold text-slate-800 flex items-center gap-1.5">
          <span className="material-symbols-outlined text-brand-purple text-base">add_circle</span>
          סקר חדש
        </p>
        <input value={title} onChange={e => setTitle(e.target.value)} placeholder="כותרת (למשל: ימי סקר ינואר)" className={inputCls} />
        <div>
          <label className="block text-[10px] font-semibold text-slate-400 mb-1">תאריך יעד להצבעה (לא חובה)</label>
          <input type="date" value={deadline} onChange={e => setDeadline(e.target.value)} className={inputCls} />
        </div>
        <button type="submit" disabled={creating || !title.trim()}
          className="w-full py-2.5 rounded-xl text-sm font-bold text-white brand-gradient active:scale-95 transition-all disabled:opacity-50">
          {creating ? 'יוצר…' : 'צור סקר'}
        </button>
      </form>

      {loading && !surveys.length ? <Spinner /> : error ? (
        <div className="bg-rose-50 rounded-2xl border border-rose-100 py-8 text-center text-rose-600 text-sm">{error}</div>
      ) : (
        <>
          {active.length === 0 ? (
            <div className={`${card} py-10 flex flex-col items-center gap-2 text-slate-400`} style={cardShadow}>
              <span className="material-symbols-outlined text-3xl opacity-30">how_to_vote</span>
              <p className="text-sm">אין סקרים פעילים</p>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {active.map(survey => <SurveyRow key={survey.id} survey={survey} onOpen={onOpen} />)}
            </div>
          )}

          {history.length > 0 && (
            <div>
              <button onClick={() => setShowHistory(v => !v)}
                className="flex items-center gap-1 text-sm font-bold text-slate-500 py-2">
                <span className="material-symbols-outlined text-base">{showHistory ? 'expand_less' : 'expand_more'}</span>
                היסטוריה ({history.length})
              </button>
              {showHistory && (
                <div className="flex flex-col gap-2">
                  {history.map(survey => <SurveyRow key={survey.id} survey={survey} onOpen={onOpen} />)}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ── Day form (add / edit) ──────────────────────────────────────────────────

function useBranchGroups(enabled) {
  const [groups, setGroups] = useState(null);
  useEffect(() => {
    if (!enabled || groups) return;
    let cancelled = false;
    (async () => {
      try {
        const { data: companies } = await api.get('/screening/companies');
        const branches = await Promise.all(companies.map(c =>
          api.get(`/screening/companies/${c.id}/branches`).then(r => r.data).catch(() => [])));
        if (!cancelled) setGroups(companies.map((c, i) => ({ company: c, branches: branches[i] })).filter(g => g.branches.length));
      } catch {
        if (!cancelled) setGroups([]);
      }
    })();
    return () => { cancelled = true; };
  }, [enabled, groups]);
  return groups;
}

const EMPTY_DAY = { branch_id: '', work_date: '', start_time: '', end_time: '', headcount: '1', note: '' };

function DayFormModal({ state, published, onClose, onSave }) {
  const open = !!state;
  const groups = useBranchGroups(open);
  const [form, setForm] = useState(EMPTY_DAY);
  const [notify, setNotify] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!state) return;
    setNotify(false);
    const d = state.day;
    setForm(d ? {
      branch_id: d.branch_id, work_date: d.work_date, start_time: toHHMM(d.start_time), end_time: toHHMM(d.end_time),
      headcount: String(d.headcount), note: d.note || '',
    } : EMPTY_DAY);
  }, [state]);

  const set = k => e => setForm(f => ({ ...f, [k]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    try { await onSave(form, removesAssigned && notify); } finally { setSaving(false); }
  }

  const valid = form.branch_id && form.work_date && Number(form.headcount) >= 1;
  // A date/branch change on a published survey drops the assigned employees: offer to tell them.
  const removesAssigned = !!(published && state?.day?.assignments.length && dayEditClears(state.day, form));

  return (
    <AnimatedModal open={open} onBackdropClick={saving ? undefined : onClose} zIndex={50}>
      {state && (
        <form onSubmit={submit} className="bg-white rounded-3xl w-[min(28rem,calc(100vw-2rem))] p-5 shadow-2xl space-y-3 max-h-[85vh] overflow-y-auto">
          <h3 className="text-base font-extrabold text-slate-900">{state.day ? 'עריכת יום' : 'הוספת יום'}</h3>
          <div>
            <label className="block text-[10px] font-semibold text-slate-400 mb-1">סניף</label>
            {groups === null ? (
              <p className="text-xs text-slate-400 py-2">טוען סניפים…</p>
            ) : (
              <select value={form.branch_id} onChange={set('branch_id')} className={inputCls}>
                <option value="">בחר סניף</option>
                {groups.map(g => (
                  <optgroup key={g.company.id} label={g.company.name}>
                    {g.branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </optgroup>
                ))}
              </select>
            )}
          </div>
          <div>
            <label className="block text-[10px] font-semibold text-slate-400 mb-1">תאריך</label>
            <input type="date" value={form.work_date} onChange={set('work_date')} className={inputCls} />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[10px] font-semibold text-slate-400 mb-1">שעת התחלה (לא חובה)</label>
              <input type="time" value={form.start_time} onChange={set('start_time')} className={inputCls} />
            </div>
            <div>
              <label className="block text-[10px] font-semibold text-slate-400 mb-1">שעת סיום (לא חובה)</label>
              <input type="time" value={form.end_time} onChange={set('end_time')} className={inputCls} />
            </div>
          </div>
          <div>
            <label className="block text-[10px] font-semibold text-slate-400 mb-1">מספר עובדים נדרש (לא מוצג לעובדים)</label>
            <input type="number" min="1" step="1" value={form.headcount} onChange={set('headcount')} className={inputCls} />
          </div>
          <div>
            <label className="block text-[10px] font-semibold text-slate-400 mb-1">הערה (לא חובה)</label>
            <textarea value={form.note} onChange={set('note')} rows={2} maxLength={500} className={inputCls} />
          </div>
          {removesAssigned && (
            <NotifyCheckbox checked={notify} onChange={setNotify} label="שלח התראה לעובדים שהשיבוץ שלהם יבוטל" />
          )}
          <div className="flex gap-3 pt-1">
            <button type="button" onClick={onClose} disabled={saving}
              className="flex-1 px-4 py-2.5 rounded-2xl text-sm font-bold bg-slate-100 text-slate-600 disabled:opacity-50">
              ביטול
            </button>
            <button type="submit" disabled={saving || !valid}
              className="flex-1 px-4 py-2.5 rounded-2xl text-sm font-bold text-white brand-gradient disabled:opacity-50">
              {saving ? 'שומר…' : 'שמירה'}
            </button>
          </div>
        </form>
      )}
    </AnimatedModal>
  );
}

function dayPayload(form) {
  return {
    branch_id: form.branch_id,
    work_date: form.work_date,
    start_time: form.start_time || null,
    end_time: form.end_time || null,
    headcount: Number(form.headcount),
    note: form.note.trim() || null,
  };
}

// ── Assignment editor ──────────────────────────────────────────────────────

function AssignmentEditor({ day, employees, published, onSave, onCancel }) {
  const [picked, setPicked] = useState(() =>
    new Map(day.assignments.map(a => [a.user_id, a.test_count == null ? '' : String(a.test_count)])));
  const [notify, setNotify] = useState(false);
  const [saving, setSaving] = useState(false);

  const voterById = new Map(day.voters.map(v => [v.user_id, v]));
  const flags = day.employee_flags || {};
  // Voters first, then everyone else, each alphabetical.
  const rows = [...employees].sort((a, b) =>
    (voterById.has(b.id) - voterById.has(a.id)) || (a.name || '').localeCompare(b.name || '', 'he'));

  function toggle(id) {
    setPicked(m => {
      const n = new Map(m);
      if (n.has(id)) n.delete(id); else n.set(id, '');
      return n;
    });
  }

  async function save() {
    setSaving(true);
    try {
      await onSave({
        assignments: [...picked].map(([user_id, c]) => ({ user_id, test_count: c === '' ? null : Number(c) })),
        notify: published && notify,
      });
    } finally {
      setSaving(false);
    }
  }

  const over = picked.size > day.headcount;
  const badCount = [...picked.values()].some(c => c !== '' && !(Number.isInteger(Number(c)) && Number(c) >= 0));

  return (
    <div className="mt-3 border-t border-slate-100 pt-3 space-y-2">
      <p className="text-xs font-bold text-slate-600">עריכת שיבוץ ({picked.size}/{day.headcount})</p>
      <div className="flex flex-col gap-1 max-h-80 overflow-y-auto">
        {rows.map(emp => {
          const voted = voterById.has(emp.id);
          const info = flags[emp.id];
          const on = picked.has(emp.id);
          return (
            <div key={emp.id} className={`flex items-center gap-2 px-2 py-1.5 rounded-xl ${on ? 'bg-brand-purple/5' : ''}`}>
              <label className="flex items-center gap-2 flex-1 min-w-0 cursor-pointer">
                <input type="checkbox" checked={on} onChange={() => toggle(emp.id)} className="w-4 h-4 accent-[#8B35D9] shrink-0" />
                <span className="text-sm text-slate-700 truncate">{emp.name}</span>
                <span className="flex flex-wrap gap-1">
                  <PersonTags voted={voted} timeOff={info?.time_off} missing={info?.missing_devices} />
                </span>
              </label>
              {on && (
                <input type="number" min="0" step="1" inputMode="numeric" placeholder="בדיקות"
                  value={picked.get(emp.id)}
                  onChange={e => { const val = e.target.value; setPicked(m => new Map(m).set(emp.id, val)); }}
                  className="w-20 px-2 py-1 text-sm rounded-lg border border-slate-200 focus:border-brand-purple/50 focus:outline-none shrink-0" />
              )}
            </div>
          );
        })}
      </div>
      {over && (
        <p className="text-xs font-bold text-amber-700 bg-amber-50 rounded-xl px-3 py-2 flex items-center gap-1">
          <span className="material-symbols-outlined text-sm">warning</span>
          שובצו {picked.size} עובדים, יותר מהנדרש ({day.headcount}). אפשר לשמור בכל זאת.
        </p>
      )}
      {badCount && <p className="text-xs text-rose-600">מספר בדיקות חייב להיות מספר שלם, 0 ומעלה</p>}
      {published && <NotifyCheckbox checked={notify} onChange={setNotify} label="שלח התראה לעובדים שהשיבוץ שלהם השתנה" />}
      <div className="flex gap-2">
        <button onClick={onCancel} disabled={saving}
          className="flex-1 py-2 rounded-xl text-sm font-bold bg-slate-100 text-slate-600 disabled:opacity-50">ביטול</button>
        <button onClick={save} disabled={saving || badCount}
          className="flex-1 py-2 rounded-xl text-sm font-bold text-white brand-gradient disabled:opacity-50">
          {saving ? 'שומר…' : 'שמור שיבוץ'}
        </button>
      </div>
    </div>
  );
}

// ── Day card ───────────────────────────────────────────────────────────────

function DayCard({ day, employees, published, onEdit, onDelete, onSaveAssignments }) {
  const [editing, setEditing] = useState(false);
  const assigned = day.assignments.length;
  const over = assigned > day.headcount;
  const full = assigned === day.headcount;
  const times = formatTimeRange(day.start_time, day.end_time);

  return (
    <div className={`${card} p-4`} style={cardShadow}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-extrabold text-slate-800">{dayLabel(day.work_date)}{times && <span className="font-medium text-slate-500"> · {times}</span>}</p>
          <Link to={`/screening-locations?branch=${day.branch_id}`} className="text-xs font-bold text-brand-purple hover:underline">
            {branchLabel(day.branch) || 'סניף'}
          </Link>
          {day.branch?.address && <p className="text-[11px] text-slate-400">{day.branch.address}</p>}
        </div>
        <span className={`text-xs font-extrabold px-2.5 py-1 rounded-xl shrink-0 ${
          over ? 'bg-amber-50 text-amber-700' : full ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
        }`} title="משובצים / נדרשים">
          {assigned}/{day.headcount}
        </span>
      </div>
      {day.note && <p className="text-xs text-slate-500 mt-2">{day.note}</p>}
      {day.required_devices?.length > 0 && (
        <p className="text-[11px] text-slate-400 mt-1">ציוד נדרש: {day.required_devices.map(d => d.name).join(', ')}</p>
      )}

      <div className="mt-3">
        <p className="text-[11px] font-bold text-slate-500 mb-1">סימנו זמינות ({day.voters.length})</p>
        {day.voters.length === 0 ? (
          <p className="text-xs text-slate-400">אף אחד עדיין</p>
        ) : (
          <div className="flex flex-col gap-1">
            {day.voters.map(v => (
              <div key={v.user_id} className="flex flex-wrap items-center gap-1.5">
                <span className="text-sm text-slate-700">{v.name}</span>
                <PersonTags assigned={v.assigned} timeOff={v.time_off} missing={v.missing_devices} />
              </div>
            ))}
          </div>
        )}
      </div>

      {day.assignments.length > 0 ? (
        <div className="mt-3">
          <p className="text-[11px] font-bold text-slate-500 mb-1">משובצים</p>
          <div className="flex flex-col gap-1">
            {day.assignments.map(a => (
              <div key={a.user_id} className="flex flex-wrap items-center gap-1.5">
                <span className="text-sm text-slate-700">{a.name}</span>
                <span className="text-[11px] text-slate-400">{a.test_count == null ? 'בדיקות: טרם נקבע' : `${a.test_count} בדיקות`}</span>
                <PersonTags voted={a.voted} timeOff={a.time_off} missing={a.missing_devices} />
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {editing ? (
        <AssignmentEditor
          day={day}
          employees={employees}
          published={published}
          onCancel={() => setEditing(false)}
          onSave={async body => { if (await onSaveAssignments(day.id, body)) setEditing(false); }}
        />
      ) : (
        <div className="flex gap-2 mt-3">
          <button onClick={() => setEditing(true)}
            className="flex-1 flex items-center justify-center gap-1 py-2 rounded-xl text-sm font-bold text-brand-purple bg-brand-purple/10 active:scale-95 transition-all">
            <span className="material-symbols-outlined text-base">group_add</span>
            ערוך שיבוץ
          </button>
          <button onClick={() => onEdit(day)} aria-label="עריכת יום"
            className="px-3 py-2 rounded-xl text-slate-500 bg-slate-100 active:scale-95 transition-all">
            <span className="material-symbols-outlined text-base">edit</span>
          </button>
          <button onClick={() => onDelete(day)} aria-label="מחיקת יום"
            className="px-3 py-2 rounded-xl text-rose-600 bg-rose-50 active:scale-95 transition-all">
            <span className="material-symbols-outlined text-base">delete</span>
          </button>
        </div>
      )}
    </div>
  );
}

// ── Survey detail ──────────────────────────────────────────────────────────

function SurveyDetail({ surveyId, onBack }) {
  const showToast = useToast();
  const [detail, setDetail] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [busy, setBusy] = useState(null); // action name in flight
  const [notify, setNotify] = useState({ open: false, publish: false });
  const [titleForm, setTitleForm] = useState(null); // {title, deadline} while editing
  const [dayModal, setDayModal] = useState(null);   // {day?: Day}
  const [confirm, setConfirm] = useState(null);

  const base = `/screening-surveys/${surveyId}`;

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const { data } = await api.get(base);
      setDetail(data);
    } catch (err) {
      setLoadError(errMsg(err, 'שגיאה בטעינת הסקר'));
    }
  }, [base]);

  useEffect(() => { load(); }, [load]);

  // Runs a mutation returning DetailResponse; returns the response or null on error.
  async function mutate(name, fn, fallback) {
    setBusy(name);
    try {
      const { data } = await fn();
      if (data?.survey && data?.days) setDetail(data);
      return data;
    } catch (err) {
      showToast(errMsg(err, fallback), 'error');
      if (err?.response?.status === 409) load();
      return null;
    } finally {
      setBusy(null);
    }
  }

  if (loadError) {
    return (
      <div className="space-y-3">
        <BackButton onBack={onBack} />
        <div className="bg-rose-50 rounded-2xl border border-rose-100 py-8 text-center text-rose-600 text-sm">{loadError}</div>
      </div>
    );
  }
  if (!detail) return <Spinner />;

  const { survey, days, employees, answered, not_answered } = detail;
  const published = survey.status === 'published';

  async function saveTitle() {
    const data = await mutate('title', () => api.put(base, {
      title: titleForm.title.trim(), deadline: titleForm.deadline || null,
    }), 'שגיאה בשמירת הסקר');
    if (data) {
      setDetail(d => ({ ...d, survey: { ...d.survey, ...data } }));
      setTitleForm(null);
    }
  }

  async function runStatus(a) {
    const body = a.notify ? { notify: !!notify[a.action] } : {};
    const data = await mutate(a.action, () => api.post(`${base}/${a.action}`, body), 'שגיאה בעדכון מצב הסקר');
    if (data) {
      showToast(`${a.label}: בוצע`, 'success');
      setNotify({ open: false, publish: false });
    }
  }

  async function runAutofill() {
    const data = await mutate('autofill', () => api.post(`${base}/autofill`), 'שגיאה בשיבוץ האוטומטי');
    if (data) showToast(`נוספו ${data.added ?? 0} שיבוצים`, 'success');
  }

  // notify: the admin ticked "tell the removed employees" (only offered on published surveys).
  async function saveDay(form, notifyRemoved) {
    const payload = dayPayload(form);
    const day = dayModal?.day;
    if (!day) {
      const data = await mutate('day', () => api.post(`${base}/days`, payload), 'שגיאה בהוספת היום');
      if (data) setDayModal(null);
      return;
    }
    const doSave = async () => {
      const data = await mutate('day', () => api.put(`/screening-surveys/days/${day.id}`, { ...payload, notify: !!notifyRemoved }), 'שגיאה בעדכון היום');
      if (data) setDayModal(null);
    };
    const msg = dayEditClears(day, payload) ? clearedMessage(day) : null;
    if (msg) {
      setConfirm({
        title: 'שינוי תאריך או סניף',
        message: `${msg} להמשיך?`,
        confirmLabel: 'שמור ונקה',
        onConfirm: doSave,
      });
    } else {
      await doSave();
    }
  }

  function deleteDay(day) {
    const msg = clearedMessage(day);
    setConfirm({
      title: 'מחיקת יום',
      message: `למחוק את ${dayLabel(day.work_date)} ב${day.branch?.name || 'סניף'}? ${msg || ''}`.trim(),
      confirmLabel: 'מחיקה',
      notifyLabel: published && day.assignments.length ? 'שלח התראה לעובדים שהשיבוץ שלהם יבוטל' : undefined,
      // Axios DELETE: notify goes in the query string, not a body.
      onConfirm: notifyRemoved => mutate('day',
        () => api.delete(`/screening-surveys/days/${day.id}`, { params: notifyRemoved ? { notify: 'true' } : {} }),
        'שגיאה במחיקת היום'),
    });
  }

  function deleteSurvey() {
    setConfirm({
      title: 'מחיקת סקר',
      message: `למחוק את "${survey.title}" עם כל הימים, הסימונים והשיבוצים? אי אפשר לבטל.`,
      confirmLabel: 'מחיקה',
      onConfirm: async () => {
        try {
          await api.delete(base);
          showToast('הסקר נמחק', 'success');
          onBack();
        } catch (err) {
          showToast(errMsg(err, 'שגיאה במחיקת הסקר'), 'error');
        }
      },
    });
  }

  async function saveAssignments(dayId, body) {
    const data = await mutate(`assign-${dayId}`, () => api.put(`/screening-surveys/days/${dayId}/assignments`, body), 'שגיאה בשמירת השיבוץ');
    if (data) showToast('השיבוץ נשמר', 'success');
    return !!data;
  }

  const actions = statusActions(detail.allowed_transitions);

  return (
    <div className="space-y-4">
      <BackButton onBack={onBack} />

      {/* Header: title, deadline, status */}
      <div className={`${card} p-4 space-y-3`} style={cardShadow}>
        {titleForm ? (
          <div className="space-y-2">
            <input value={titleForm.title} onChange={e => setTitleForm(f => ({ ...f, title: e.target.value }))} className={inputCls} placeholder="כותרת" />
            <div>
              <label className="block text-[10px] font-semibold text-slate-400 mb-1">תאריך יעד להצבעה (לא חובה)</label>
              <input type="date" value={titleForm.deadline} onChange={e => setTitleForm(f => ({ ...f, deadline: e.target.value }))} className={inputCls} />
            </div>
            <div className="flex gap-2">
              <button onClick={() => setTitleForm(null)} className="flex-1 py-2 rounded-xl text-sm font-bold bg-slate-100 text-slate-600">ביטול</button>
              <button onClick={saveTitle} disabled={busy === 'title' || !titleForm.title.trim()}
                className="flex-1 py-2 rounded-xl text-sm font-bold text-white brand-gradient disabled:opacity-50">
                {busy === 'title' ? 'שומר…' : 'שמירה'}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-base font-extrabold text-slate-900">{survey.title}</h2>
              <p className="text-xs text-slate-400 mt-0.5">{survey.deadline ? `הצבעה עד ${dayLabel(survey.deadline)}` : 'ללא תאריך יעד'}</p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <StatusChip status={survey.status} />
              <button onClick={() => setTitleForm({ title: survey.title, deadline: survey.deadline || '' })} aria-label="עריכת כותרת"
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100">
                <span className="material-symbols-outlined text-base">edit</span>
              </button>
            </div>
          </div>
        )}

        {actions.length > 0 && (
          <div className="flex flex-col gap-2">
            {actions.map(a => (
              <div key={a.action} className="space-y-1.5">
                <button onClick={() => runStatus(a)} disabled={!!busy}
                  className={`w-full flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-sm font-bold active:scale-95 transition-all disabled:opacity-50 ${
                    a.action === 'reopen' || a.action === 'close' ? 'bg-slate-100 text-slate-700' : 'text-white brand-gradient'
                  }`}>
                  <span className="material-symbols-outlined text-base">{a.icon}</span>
                  {busy === a.action ? 'מבצע…' : a.label}
                </button>
                {a.notify && (
                  <NotifyCheckbox checked={notify[a.action]} onChange={v => setNotify(n => ({ ...n, [a.action]: v }))}
                    label={a.action === 'open' ? 'שלח התראה לעובדים (כל העובדים)' : 'שלח התראה לעובדים (המשובצים)'} />
                )}
              </div>
            ))}
          </div>
        )}

        {(survey.status === 'open' || survey.status === 'closed') && (
          <button onClick={runAutofill} disabled={!!busy}
            className="w-full flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-sm font-bold text-brand-purple bg-brand-purple/10 active:scale-95 transition-all disabled:opacity-50">
            <span className="material-symbols-outlined text-base">auto_fix_high</span>
            {busy === 'autofill' ? 'משבץ…' : 'שבץ אוטומטית'}
          </button>
        )}
      </div>

      {/* Days */}
      <div className="flex items-center justify-between">
        <p className="text-sm font-bold text-slate-700">ימים ({days.length})</p>
        <button onClick={() => setDayModal({})}
          className="flex items-center gap-1 px-3 py-1.5 rounded-xl text-sm font-bold text-white brand-gradient active:scale-95 transition-all">
          <span className="material-symbols-outlined text-base">add</span>
          הוסף יום
        </button>
      </div>
      {days.length === 0 ? (
        <div className={`${card} py-8 flex flex-col items-center gap-2 text-slate-400`} style={cardShadow}>
          <span className="material-symbols-outlined text-3xl opacity-30">event</span>
          <p className="text-sm">עדיין אין ימים בסקר</p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {[...days].sort((a, b) => a.work_date.localeCompare(b.work_date)).map(day => (
            <DayCard key={day.id} day={day} employees={employees} published={published}
              onEdit={d => setDayModal({ day: d })} onDelete={deleteDay} onSaveAssignments={saveAssignments} />
          ))}
        </div>
      )}

      {/* Answered / not answered */}
      <div className={`${card} p-4 grid grid-cols-1 sm:grid-cols-2 gap-4`} style={cardShadow}>
        <div>
          <p className="text-[11px] font-bold text-emerald-700 mb-1">ענו ({answered.length})</p>
          {answered.length === 0 ? <p className="text-xs text-slate-400">אף אחד עדיין</p> : (
            <div className="flex flex-col gap-1">
              {answered.map(r => (
                <div key={r.user_id} className="flex flex-wrap items-center gap-1.5">
                  <span className="text-sm text-slate-700">{r.name}</span>
                  {r.none_available && <Tag tone="amber">אף יום לא מתאים</Tag>}
                </div>
              ))}
            </div>
          )}
        </div>
        <div>
          <p className="text-[11px] font-bold text-rose-700 mb-1">לא ענו ({not_answered.length})</p>
          {not_answered.length === 0 ? <p className="text-xs text-slate-400">כולם ענו</p> : (
            <div className="flex flex-col gap-1">
              {not_answered.map(r => <span key={r.user_id} className="text-sm text-slate-700">{r.name}</span>)}
            </div>
          )}
        </div>
      </div>

      <button onClick={deleteSurvey} className="w-full py-2.5 rounded-xl text-sm font-bold text-rose-600 bg-rose-50 active:scale-95 transition-all">
        מחיקת הסקר
      </button>

      <DayFormModal state={dayModal} published={published} onClose={() => setDayModal(null)} onSave={saveDay} />
      <ConfirmModal confirm={confirm} onClose={() => setConfirm(null)} />
    </div>
  );
}

function BackButton({ onBack }) {
  return (
    <button onClick={onBack} className="flex items-center gap-1 text-sm font-bold text-slate-500">
      <span className="material-symbols-outlined text-base">chevron_right</span>
      כל הסקרים
    </button>
  );
}

// ── Root ───────────────────────────────────────────────────────────────────

export default function ScreeningSurveysAdmin() {
  const [selectedId, setSelectedId] = useState(null);
  return selectedId
    ? <SurveyDetail surveyId={selectedId} onBack={() => setSelectedId(null)} />
    : <SurveyList onOpen={setSelectedId} />;
}
