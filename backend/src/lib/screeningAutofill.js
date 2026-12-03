// Auto-fill for screening survey days (ימי סקר). Pure: no DB, no side effects.

/**
 * Suggest new assignments for a survey's days. Existing assignments are never
 * changed or removed; they count toward each day's headcount and toward fairness.
 *
 * A candidate for a day must: have voted for that day, own every device in
 * `required_device_ids`, have no approved time off covering `work_date`
 * (inclusive), not already be on that day, and not be assigned (existing or new)
 * to another day with the same `work_date`.
 *
 * Days are processed by `work_date`, then `id`. Candidates are ordered by fewest
 * assigned days in this survey (existing + picked so far), ties broken by a
 * `random()` key per candidate (lower key first; equal keys keep vote order).
 *
 * @param {object} p
 * @param {{id:string, work_date:string, headcount:number, required_device_ids?:string[]}[]} p.days
 *   work_date is 'YYYY-MM-DD'.
 * @param {{day_id:string, user_id:string}[]} p.votes
 * @param {{day_id:string, user_id:string, test_count:number|null}[]} [p.assignments] existing rows, kept untouched
 * @param {Object<string, string[]>} [p.userDevices] user_id -> owned device ids
 * @param {{user_id:string, start_date:string, end_date:string}[]} [p.timeOff] approved only, inclusive dates
 * @param {() => number} [p.random] RNG in [0,1), injectable for deterministic tests
 * @returns {{day_id:string, user_id:string, test_count:null}[]} only the new rows
 */
function autofill({ days = [], votes = [], assignments = [], userDevices = {}, timeOff = [], random = Math.random } = {}) {
  const all = assignments.map((a) => ({ day_id: a.day_id, user_id: a.user_id }));
  const dateOf = new Map(days.map((d) => [d.id, d.work_date]));
  const out = [];

  const daysAssigned = (user_id) => all.filter((a) => a.user_id === user_id).length;
  const busyOnDate = (user_id, date) => all.some((a) => a.user_id === user_id && dateOf.get(a.day_id) === date);
  const offOn = (user_id, date) => timeOff.some((t) => t.user_id === user_id && t.start_date <= date && date <= t.end_date);
  const hasDevices = (user_id, required) => {
    const owned = new Set(userDevices[user_id] || []);
    return (required || []).every((id) => owned.has(id));
  };

  const ordered = [...days].sort((a, b) =>
    a.work_date < b.work_date ? -1 : a.work_date > b.work_date ? 1 : String(a.id).localeCompare(String(b.id)));

  for (const d of ordered) {
    let slots = d.headcount - all.filter((a) => a.day_id === d.id).length;
    if (slots <= 0) continue;
    const candidates = votes
      .filter((v) => v.day_id === d.id)
      .map((v) => v.user_id)
      .filter((u) => !busyOnDate(u, d.work_date) && !offOn(u, d.work_date) && hasDevices(u, d.required_device_ids))
      .map((user_id) => ({ user_id, count: daysAssigned(user_id), key: random() }))
      .sort((a, b) => a.count - b.count || a.key - b.key);
    for (const { user_id } of candidates) {
      if (slots <= 0) break;
      const row = { day_id: d.id, user_id, test_count: null };
      out.push(row);
      all.push(row);
      slots--;
    }
  }
  return out;
}

module.exports = { autofill };
