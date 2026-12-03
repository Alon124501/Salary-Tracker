// Pure helpers for ימי סקר (screening surveys). No DB access; routes/screeningSurveys.js
// loads the rows and passes them in.
const { onTimeOff, missingDeviceIds } = require('./screeningEligibility');

// action -> { from: allowed current statuses, to: next status, error: Hebrew message }
const TRANSITIONS = {
  open:    { from: ['draft'],  to: 'open',      error: 'ניתן לפתוח רק סקר בטיוטה' },
  close:   { from: ['open'],   to: 'closed',    error: 'ניתן לסגור רק סקר פתוח' },
  reopen:  { from: ['closed'], to: 'open',      error: 'ניתן לפתוח מחדש רק סקר סגור שטרם פורסם' },
  publish: { from: ['closed'], to: 'published', error: 'ניתן לפרסם רק סקר סגור' },
};

/** @returns {{status:string}|{error:string}} */
function transition(current, action) {
  const rule = TRANSITIONS[action];
  if (!rule) return { error: 'פעולה לא מוכרת' };
  return rule.from.includes(current) ? { status: rule.to } : { error: rule.error };
}

/** Status moves available from `current`, in TRANSITIONS order. @returns {{action:string, to:string}[]} */
function allowedTransitions(current) {
  return Object.entries(TRANSITIONS)
    .filter(([, rule]) => rule.from.includes(current))
    .map(([action, rule]) => ({ action, to: rule.to }));
}

/**
 * Compare a day's assignment rows before/after a save.
 * @param {{user_id:string, test_count?:number|null}[]} oldRows
 * @param {{user_id:string, test_count?:number|null}[]} newRows
 * @returns {{added:string[], removed:string[], changed:string[]}} user ids; changed = test_count differs
 */
function diffAssignments(oldRows, newRows) {
  const count = (r) => (r.test_count ?? null);
  const oldMap = new Map(oldRows.map((r) => [r.user_id, count(r)]));
  const newMap = new Map(newRows.map((r) => [r.user_id, count(r)]));
  const added = [...newMap.keys()].filter((u) => !oldMap.has(u));
  const removed = [...oldMap.keys()].filter((u) => !newMap.has(u));
  const changed = [...newMap.keys()].filter((u) => oldMap.has(u) && oldMap.get(u) !== newMap.get(u));
  return { added, removed, changed };
}

// 'YYYY-MM-DD' minus n days (UTC arithmetic, dates only).
function minusDays(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

const byDate = (a, b) => (a.work_date < b.work_date ? -1 : a.work_date > b.work_date ? 1 : 0);

function branchView(branch, companiesById) {
  if (!branch) return null;
  const c = companiesById.get(branch.company_id);
  return {
    id: branch.id,
    name: branch.name,
    address: branch.address ?? null,
    company: c ? { id: c.id, name: c.name, logo_url: c.logo_url ?? null } : null,
  };
}

/**
 * Shape the employee's GET /mine payload. Whitelists fields so headcount never leaks.
 * @param {object} p
 * @param {string} p.userId
 * @param {string} p.today 'YYYY-MM-DD'
 * @param {object[]} p.surveys any statuses; only open (voting) and published (my days) are used
 * @param {object[]} p.days screening_survey_days rows of those surveys
 * @param {object[]} p.branches {id,name,address,company_id,required_device_ids}
 * @param {object[]} p.companies {id,name,logo_url}
 * @param {{day_id:string}[]} p.votes my votes
 * @param {{survey_id:string, none_available:boolean}[]} p.responses my responses
 * @param {{day_id:string,user_id:string,test_count:number|null}[]} p.assignments all rows of published days I'm on
 * @param {Object<string,string>} p.names user_id -> display name
 * @param {string[]} p.myDeviceIds
 * @param {{id:string,name:string}[]} p.devices device_catalog
 */
function buildMine({ userId, today, surveys, days, branches, companies, votes, responses, assignments, names, myDeviceIds, devices }) {
  const companiesById = new Map(companies.map((c) => [c.id, c]));
  const branchesById = new Map(branches.map((b) => [b.id, b]));
  const devicesById = new Map(devices.map((d) => [d.id, d]));
  const myVoteIds = new Set(votes.map((v) => v.day_id));
  const owned = new Set(myDeviceIds);
  const dayBase = (d) => ({
    id: d.id,
    work_date: d.work_date,
    start_time: d.start_time ?? null,
    end_time: d.end_time ?? null,
    note: d.note ?? null,
    branch: branchView(branchesById.get(d.branch_id), companiesById),
  });

  const open_surveys = surveys.filter((s) => s.status === 'open').map((s) => {
    const sDays = days.filter((d) => d.survey_id === s.id).sort(byDate);
    const resp = responses.find((r) => r.survey_id === s.id);
    return {
      id: s.id,
      title: s.title,
      deadline: s.deadline ?? null,
      answered: !!resp,
      none_available: !!resp?.none_available,
      my_day_ids: sDays.filter((d) => myVoteIds.has(d.id)).map((d) => d.id),
      days: sDays.map(dayBase),
    };
  });

  const from = minusDays(today, 30);
  const published = new Map(surveys.filter((s) => s.status === 'published').map((s) => [s.id, s]));
  const my_days = days
    .filter((d) => published.has(d.survey_id) && d.work_date >= from)
    .map((d) => ({ d, mine: assignments.find((a) => a.day_id === d.id && a.user_id === userId) }))
    .filter(({ mine }) => mine)
    .sort((x, y) => byDate(x.d, y.d))
    .map(({ d, mine }) => {
      const { id, ...rest } = dayBase(d);
      const required = branchesById.get(d.branch_id)?.required_device_ids || [];
      const deviceList = required.map((devId) => ({
        id: devId,
        name: devicesById.get(devId)?.name ?? '',
        has: owned.has(devId),
      }));
      return {
        day_id: id,
        survey_id: d.survey_id,
        survey_title: published.get(d.survey_id).title,
        ...rest,
        test_count: mine.test_count ?? null,
        coworkers: assignments
          .filter((a) => a.day_id === d.id && a.user_id !== userId)
          .map((a) => names[a.user_id] || ''),
        devices: deviceList,
        missing_devices: deviceList.some((x) => !x.has),
      };
    });

  return { open_surveys, my_days };
}

/**
 * Shape the admin GET /:id payload.
 * @param {object} p
 * @param {object} p.survey screening_surveys row
 * @param {object[]} p.days its days
 * @param {object[]} p.branches / p.companies / p.devices as in buildMine
 * @param {{id:string,name:string}[]} p.employees non-admin employees
 * @param {{day_id:string,user_id:string}[]} p.votes
 * @param {{user_id:string,none_available:boolean,updated_at:string}[]} p.responses
 * @param {{day_id:string,user_id:string,test_count:number|null}[]} p.assignments
 * @param {Object<string,string[]>} p.userDevices user_id -> owned device ids
 * @param {{user_id:string,start_date:string,end_date:string}[]} p.timeOff approved only
 */
function buildDetail({ survey, days, branches, companies, devices, employees, votes, responses, assignments, userDevices, timeOff }) {
  const companiesById = new Map(companies.map((c) => [c.id, c]));
  const branchesById = new Map(branches.map((b) => [b.id, b]));
  const devicesById = new Map(devices.map((d) => [d.id, d]));
  const nameOf = new Map(employees.map((e) => [e.id, e.name]));
  const name = (u) => nameOf.get(u) || '';
  const offOn = (u, date) => onTimeOff(timeOff, u, date);
  const missing = (u, required) =>
    missingDeviceIds(userDevices, u, required).map((devId) => devicesById.get(devId)?.name ?? '');
  // Only employees vote; rows from anyone else (e.g. an admin, before admins were blocked) are ignored.
  const employeeVotes = votes.filter((v) => nameOf.has(v.user_id));
  const employeeResponses = responses.filter((r) => nameOf.has(r.user_id));

  const outDays = [...days].sort(byDate).map((d) => {
    const branch = branchesById.get(d.branch_id);
    const required = branch?.required_device_ids || [];
    const dayVotes = employeeVotes.filter((v) => v.day_id === d.id).map((v) => v.user_id);
    const dayAssign = assignments.filter((a) => a.day_id === d.id);
    const assignedIds = new Set(dayAssign.map((a) => a.user_id));
    return {
      id: d.id,
      survey_id: d.survey_id,
      branch_id: d.branch_id,
      work_date: d.work_date,
      start_time: d.start_time ?? null,
      end_time: d.end_time ?? null,
      headcount: d.headcount,
      note: d.note ?? null,
      branch: branchView(branch, companiesById),
      required_devices: required.map((id) => ({ id, name: devicesById.get(id)?.name ?? '' })),
      voters: dayVotes.map((u) => ({
        user_id: u,
        name: name(u),
        assigned: assignedIds.has(u),
        time_off: offOn(u, d.work_date),
        missing_devices: missing(u, required),
      })),
      assignments: dayAssign.map((a) => ({
        user_id: a.user_id,
        name: name(a.user_id),
        test_count: a.test_count ?? null,
        voted: dayVotes.includes(a.user_id),
        time_off: offOn(a.user_id, d.work_date),
        missing_devices: missing(a.user_id, required),
      })),
      // Flags for every employee, so the assignment editor can tag anyone ticked by hand.
      employee_flags: Object.fromEntries(employees.map((e) => [e.id, {
        time_off: offOn(e.id, d.work_date),
        missing_devices: missing(e.id, required),
      }])),
    };
  });

  const respondedIds = new Set(employeeResponses.map((r) => r.user_id));
  return {
    survey,
    allowed_transitions: allowedTransitions(survey.status),
    days: outDays,
    employees: employees.map((e) => ({ id: e.id, name: e.name })),
    answered: employeeResponses.map((r) => ({
      user_id: r.user_id,
      name: name(r.user_id),
      none_available: !!r.none_available,
      updated_at: r.updated_at,
    })),
    not_answered: employees.filter((e) => !respondedIds.has(e.id)).map((e) => ({ user_id: e.id, name: e.name })),
  };
}

// The "date or branch change clears votes + assignments" rule lives in the
// screening_day_update DB function (supabase/migrations/20261203b_...), which
// applies it atomically; the admin UI mirrors it to warn before saving.

module.exports = { transition, allowedTransitions, diffAssignments, buildMine, buildDetail, minusDays };
