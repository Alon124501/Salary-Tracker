export function formatDate(value) {
  if (!value) return '';
  let d;
  if (value instanceof Date) {
    d = value;
  } else {
    // Plain date-only 'YYYY-MM-DD' strings must be parsed as local calendar
    // dates, not UTC midnight — otherwise timezones behind UTC show the
    // previous day. Full timestamps (has a time component) go through the
    // normal Date parser so they still convert to the viewer's local time.
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(value);
  }
  if (isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getFullYear()}`;
}

// 'YYYY-MM-DD' of a Date in the viewer's local calendar.
export function localDateStr(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Today as 'YYYY-MM-DD' in the viewer's local calendar.
export function localToday() {
  return localDateStr(new Date());
}

// 'YYYY-MM-DD' -> local Date (not UTC midnight), or null.
export function parseDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

// "יום ראשון, 6 בדצמבר 2026".
export function formatWorkDate(value) {
  const d = parseDate(value);
  return d ? d.toLocaleDateString('he-IL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : (value || '');
}

// 'HH:MM:SS' -> 'HH:MM' ('' for empty).
export function toHHMM(time) {
  return time ? time.slice(0, 5) : '';
}

// 'HH:MM:SS' | null pair -> "08:00–14:00", "מ-08:00", "עד 14:00" or ''.
export function formatTimeRange(start, end) {
  const s = toHHMM(start);
  const e = toHHMM(end);
  if (s && e) return `${s}–${e}`;
  if (s) return `מ-${s}`;
  if (e) return `עד ${e}`;
  return '';
}
