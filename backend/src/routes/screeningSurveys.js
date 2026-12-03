// ימי סקר: admin builds a survey of screening days, employees vote, admin assigns
// and publishes. Planning only (no link to entries/pay). Tables are service-role
// only; headcount must never reach employees (see lib/screeningSurveys.js buildMine).
const express = require('express');
const { z } = require('zod');
const supabase = require('../supabase');
const auth = require('../middleware/auth');
const adminAuth = require('../middleware/adminAuth');
const asyncHandler = require('../middleware/asyncHandler');
const { autofill } = require('../lib/screeningAutofill');
const { transition, diffAssignments, buildMine, buildDetail, minusDays } = require('../lib/screeningSurveys');
const { sendPushToUsers } = require('../lib/webPush');

const router = express.Router();

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}(:\d{2})?$/;
const guid = (message) => z.guid({ message });
const uuid = guid('מזהה לא תקין');

const SurveySchema = z.object({
  title: z.string().trim().min(1, 'נדרשת כותרת לסקר').max(200),
  deadline: z.string().regex(DATE, 'תאריך יעד לא תקין').nullable().optional(),
});

const DayFields = {
  branch_id: guid('נדרש סניף'),
  work_date: z.string().regex(DATE, 'נדרש תאריך תקין'),
  start_time: z.string().regex(TIME, 'שעת התחלה לא תקינה').nullable().optional(),
  end_time: z.string().regex(TIME, 'שעת סיום לא תקינה').nullable().optional(),
  headcount: z.number().int().min(1, 'מספר העובדים הנדרש חייב להיות לפחות 1'),
  note: z.string().max(500).nullable().optional(),
};
const DaySchema = z.object(DayFields);
const DayPatchSchema = z.object(DayFields).partial().extend({ notify: z.boolean().optional().default(false) });

const VoteSchema = z.object({
  day_ids: z.array(uuid).max(200).default([]),
  none_available: z.boolean().default(false),
}).refine((v) => !(v.none_available && v.day_ids.length), {
  message: 'לא ניתן לבחור ימים יחד עם "אף יום לא מתאים"',
}).refine((v) => v.none_available || v.day_ids.length, {
  message: 'יש לבחור לפחות יום אחד או לסמן "אף יום לא מתאים"',
});

const NotifySchema = z.object({ notify: z.boolean().optional().default(false) });

const AssignmentsSchema = z.object({
  assignments: z.array(z.object({
    user_id: uuid,
    test_count: z.number().int().min(0, 'מספר בדיקות לא תקין').nullable().optional(),
  })).max(200),
  notify: z.boolean().optional().default(false),
}).refine((b) => new Set(b.assignments.map((a) => a.user_id)).size === b.assignments.length, {
  message: 'עובד מופיע יותר מפעם אחת',
});

const firstIssue = (parsed) => parsed.error.issues[0].message;
const israelToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });
const heDate = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('he-IL');
const displayName = (p) => `${p.first_name || ''} ${p.last_name || ''}`.trim() || p.username || '';

// Run a query and return data, or throw (asyncHandler forwards to the global handler).
async function dataOrThrow(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

// Expected DB errors -> HTTP status + Hebrew message. SV* codes are raised by the
// functions in supabase/migrations/20261203b_screening_survey_functions.sql.
const DB_ERRORS = {
  SV404: { status: 404, error: 'הפריט לא נמצא' },
  SV001: { status: 400, error: 'הסקר סגור להצבעה' },
  SV002: { status: 400, error: 'יום לא שייך לסקר' },
  23503: { status: 400, error: 'פריט מקושר לא נמצא' },
  23514: { status: 400, error: 'ערך לא תקין' },
};

// Answer a failed write: known codes get their Hebrew message (`messages` overrides
// per call, e.g. which row was missing); anything else is logged and a generic 500.
function sendDbError(res, error, messages = {}) {
  const known = DB_ERRORS[error.code];
  if (known) return res.status(known.status).json({ error: messages[error.code] || known.error });
  console.error('[screening-surveys] db error:', error);
  return res.status(500).json({ error: 'שגיאת שרת פנימית' });
}

async function pushTo(userIds, payload) {
  try {
    await sendPushToUsers(userIds, payload);
  } catch (err) {
    console.error('[screening-surveys] push failed:', err.message);
  }
}

async function loadEmployees() {
  const rows = await dataOrThrow(supabase.from('profiles').select('id, first_name, last_name, username').eq('is_admin', false));
  return rows.map((p) => ({ id: p.id, name: displayName(p) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'he'));
}

async function loadBranches(branchIds) {
  if (!branchIds.length) return { branches: [], companies: [] };
  const branches = await dataOrThrow(supabase.from('screening_branches')
    .select('id, name, address, company_id, required_device_ids').in('id', branchIds));
  const companyIds = [...new Set(branches.map((b) => b.company_id).filter(Boolean))];
  const companies = companyIds.length
    ? await dataOrThrow(supabase.from('screening_companies').select('id, name, logo_url').in('id', companyIds))
    : [];
  return { branches, companies };
}

// null only when the row doesn't exist (or the id isn't a uuid); DB errors throw.
async function getSurvey(surveyId) {
  if (!uuid.safeParse(surveyId).success) return null;
  return dataOrThrow(supabase.from('screening_surveys').select('*').eq('id', surveyId).maybeSingle());
}

async function getDay(dayId) {
  if (!uuid.safeParse(dayId).success) return null;
  return dataOrThrow(supabase.from('screening_survey_days').select('*').eq('id', dayId).maybeSingle());
}

async function isAdmin(userId) {
  const row = await dataOrThrow(supabase.from('profiles').select('is_admin').eq('id', userId).maybeSingle());
  return !!row?.is_admin;
}

// "6.12.2026 — סניף" for push bodies.
async function dayWhere(day) {
  const branch = await dataOrThrow(supabase.from('screening_branches').select('name').eq('id', day.branch_id).maybeSingle());
  return `${heDate(day.work_date)}${branch?.name ? ` — ${branch.name}` : ''}`;
}

async function approvedTimeOff(dates) {
  if (!dates.length) return [];
  const sorted = [...dates].sort();
  return dataOrThrow(supabase.from('time_off_requests')
    .select('user_id, start_date, end_date')
    .eq('status', 'approved')
    .lte('start_date', sorted[sorted.length - 1])
    .gte('end_date', sorted[0]));
}

async function loadUserDevices() {
  const rows = await dataOrThrow(supabase.from('user_devices').select('user_id, device_id'));
  const map = {};
  for (const r of rows) (map[r.user_id] ||= []).push(r.device_id);
  return map;
}

async function loadDetail(survey) {
  const days = await dataOrThrow(supabase.from('screening_survey_days').select('*').eq('survey_id', survey.id));
  const dayIds = days.map((d) => d.id);
  const [{ branches, companies }, devices, employees, votes, responses, assignments, userDevices, timeOff] = await Promise.all([
    loadBranches([...new Set(days.map((d) => d.branch_id))]),
    dataOrThrow(supabase.from('device_catalog').select('id, name')),
    loadEmployees(),
    dayIds.length ? dataOrThrow(supabase.from('screening_survey_votes').select('day_id, user_id').in('day_id', dayIds)) : [],
    dataOrThrow(supabase.from('screening_survey_responses').select('user_id, none_available, updated_at').eq('survey_id', survey.id)),
    dayIds.length ? dataOrThrow(supabase.from('screening_day_assignments').select('day_id, user_id, test_count').in('day_id', dayIds)) : [],
    loadUserDevices(),
    approvedTimeOff(days.map((d) => d.work_date)),
  ]);
  return buildDetail({ survey, days, branches, companies, devices, employees, votes, responses, assignments, userDevices, timeOff });
}

// ── Employee ────────────────────────────────────────────────────────────────

// GET /api/screening-surveys/mine — open surveys to vote on + my published days
router.get('/mine', auth, asyncHandler(async (req, res) => {
  const userId = req.userId;
  // Admins don't vote or get assigned through here, so the Dashboard card stays hidden.
  if (await isAdmin(userId)) return res.json({ open_surveys: [], my_days: [] });
  const today = israelToday();
  const surveys = await dataOrThrow(supabase.from('screening_surveys')
    .select('id, title, status, deadline').in('status', ['open', 'published']));
  const openIds = surveys.filter((s) => s.status === 'open').map((s) => s.id);
  const pubIds = surveys.filter((s) => s.status === 'published').map((s) => s.id);

  const [openDays, pubDays] = await Promise.all([
    openIds.length ? dataOrThrow(supabase.from('screening_survey_days').select('*').in('survey_id', openIds)) : [],
    pubIds.length ? dataOrThrow(supabase.from('screening_survey_days').select('*').in('survey_id', pubIds).gte('work_date', minusDays(today, 30))) : [],
  ]);

  const myAssign = pubDays.length
    ? await dataOrThrow(supabase.from('screening_day_assignments').select('day_id').eq('user_id', userId).in('day_id', pubDays.map((d) => d.id)))
    : [];
  const myDayIds = myAssign.map((a) => a.day_id);
  const myPubDays = pubDays.filter((d) => myDayIds.includes(d.id));
  const days = [...openDays, ...myPubDays];

  const [assignments, votes, responses, myDevices, devices, { branches, companies }] = await Promise.all([
    myDayIds.length ? dataOrThrow(supabase.from('screening_day_assignments').select('day_id, user_id, test_count').in('day_id', myDayIds)) : [],
    openDays.length ? dataOrThrow(supabase.from('screening_survey_votes').select('day_id').eq('user_id', userId).in('day_id', openDays.map((d) => d.id))) : [],
    openIds.length ? dataOrThrow(supabase.from('screening_survey_responses').select('survey_id, none_available').eq('user_id', userId).in('survey_id', openIds)) : [],
    dataOrThrow(supabase.from('user_devices').select('device_id').eq('user_id', userId)),
    dataOrThrow(supabase.from('device_catalog').select('id, name')),
    loadBranches([...new Set(days.map((d) => d.branch_id))]),
  ]);

  const coworkerIds = [...new Set(assignments.map((a) => a.user_id))];
  const people = coworkerIds.length
    ? await dataOrThrow(supabase.from('profiles').select('id, first_name, last_name, username').in('id', coworkerIds))
    : [];
  const names = Object.fromEntries(people.map((p) => [p.id, displayName(p)]));

  res.json(buildMine({
    userId, today, surveys, days, branches, companies, votes, responses, assignments, names,
    myDeviceIds: myDevices.map((d) => d.device_id), devices,
  }));
}));

// PUT /api/screening-surveys/:id/vote — replace my votes for an open survey (employees only)
router.put('/:id/vote', auth, asyncHandler(async (req, res) => {
  if (await isAdmin(req.userId)) return res.status(403).json({ error: 'מנהלים אינם מסמנים זמינות בסקר' });
  const parsed = VoteSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: firstIssue(parsed) });
  if (!uuid.safeParse(req.params.id).success) return res.status(404).json({ error: 'הסקר לא נמצא' });

  // One transaction: checks the survey is open and the days are its own, then replaces.
  const dayIds = [...new Set(parsed.data.day_ids)];
  const { error } = await supabase.rpc('screening_vote_replace', {
    p_survey_id: req.params.id,
    p_user_id: req.userId,
    p_day_ids: dayIds,
    p_none: parsed.data.none_available,
  });
  if (error) return sendDbError(res, error, { SV404: 'הסקר לא נמצא' });
  res.json({ ok: true, day_ids: dayIds, none_available: parsed.data.none_available });
}));

// ── Admin ───────────────────────────────────────────────────────────────────

// GET /api/screening-surveys — all surveys with counts, newest first
router.get('/', auth, adminAuth, asyncHandler(async (req, res) => {
  const surveys = await dataOrThrow(supabase.from('screening_surveys').select('*').order('created_at', { ascending: false }));
  const ids = surveys.map((s) => s.id);
  const [days, responses] = await Promise.all([
    ids.length ? dataOrThrow(supabase.from('screening_survey_days').select('id, survey_id, work_date').in('survey_id', ids)) : [],
    ids.length ? dataOrThrow(supabase.from('screening_survey_responses').select('survey_id').in('survey_id', ids)) : [],
  ]);
  const assignments = days.length
    ? await dataOrThrow(supabase.from('screening_day_assignments').select('day_id').in('day_id', days.map((d) => d.id)))
    : [];
  const surveyOfDay = new Map(days.map((d) => [d.id, d.survey_id]));
  res.json(surveys.map((s) => {
    const sDates = days.filter((d) => d.survey_id === s.id).map((d) => d.work_date).sort();
    return {
      ...s,
      day_count: sDates.length,
      first_date: sDates[0] || null,
      last_date: sDates[sDates.length - 1] || null,
      response_count: responses.filter((r) => r.survey_id === s.id).length,
      assignment_count: assignments.filter((a) => surveyOfDay.get(a.day_id) === s.id).length,
    };
  }));
}));

// GET /api/screening-surveys/:id — full admin detail
router.get('/:id', auth, adminAuth, asyncHandler(async (req, res) => {
  const survey = await getSurvey(req.params.id);
  if (!survey) return res.status(404).json({ error: 'הסקר לא נמצא' });
  res.json(await loadDetail(survey));
}));

// POST /api/screening-surveys — create a draft survey
router.post('/', auth, adminAuth, asyncHandler(async (req, res) => {
  const parsed = SurveySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: firstIssue(parsed) });
  const row = await dataOrThrow(supabase.from('screening_surveys')
    .insert({ title: parsed.data.title, deadline: parsed.data.deadline ?? null, created_by: req.userId })
    .select().single());
  res.json(row);
}));

// PUT /api/screening-surveys/:id — edit title / deadline
router.put('/:id', auth, adminAuth, asyncHandler(async (req, res) => {
  const parsed = SurveySchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: firstIssue(parsed) });
  if (!(await getSurvey(req.params.id))) return res.status(404).json({ error: 'הסקר לא נמצא' });
  const updates = {};
  if (parsed.data.title !== undefined) updates.title = parsed.data.title;
  if (parsed.data.deadline !== undefined) updates.deadline = parsed.data.deadline;
  const row = await dataOrThrow(supabase.from('screening_surveys').update(updates).eq('id', req.params.id).select().single());
  res.json(row);
}));

// DELETE /api/screening-surveys/:id — cascades to days, votes, responses, assignments
router.delete('/:id', auth, adminAuth, asyncHandler(async (req, res) => {
  if (!(await getSurvey(req.params.id))) return res.status(404).json({ error: 'הסקר לא נמצא' });
  await dataOrThrow(supabase.from('screening_surveys').delete().eq('id', req.params.id));
  res.json({ ok: true });
}));

// POST /api/screening-surveys/:id/days — add a day
router.post('/:id/days', auth, adminAuth, asyncHandler(async (req, res) => {
  const parsed = DaySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: firstIssue(parsed) });
  const survey = await getSurvey(req.params.id);
  if (!survey) return res.status(404).json({ error: 'הסקר לא נמצא' });
  const { error } = await supabase.from('screening_survey_days').insert({ survey_id: survey.id, ...parsed.data });
  if (error) return sendDbError(res, error, { 23503: 'הסניף לא נמצא' });
  res.json(await loadDetail(survey));
}));

// PUT /api/screening-surveys/days/:dayId — edit a day. A date/branch change clears its
// votes + assignments (one transaction) and returns `cleared_user_ids` (assigned users
// removed); with notify on a published survey they get a push.
router.put('/days/:dayId', auth, adminAuth, asyncHandler(async (req, res) => {
  const parsed = DayPatchSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: firstIssue(parsed) });
  const { notify, ...patch } = parsed.data;
  if (!Object.keys(patch).length) return res.status(400).json({ error: 'אין שינויים לשמירה' });
  const day = await getDay(req.params.dayId);
  if (!day) return res.status(404).json({ error: 'היום לא נמצא' });
  const survey = await getSurvey(day.survey_id);

  const { data: result, error } = await supabase.rpc('screening_day_update', { p_day_id: day.id, p_patch: patch });
  if (error) return sendDbError(res, error, { 23503: 'הסניף לא נמצא', SV404: 'היום לא נמצא' });
  const removed = result?.removed_user_ids || [];

  if (notify && survey.status === 'published' && removed.length) {
    await pushTo(removed, { title: 'יום הסקר שלך שונה', body: `${await dayWhere(day)} — השיבוץ שלך ביום זה בוטל` });
  }
  res.json({ ...(await loadDetail(survey)), cleared_user_ids: removed });
}));

// DELETE /api/screening-surveys/days/:dayId[?notify=true] — votes + assignments cascade.
// notify (query param: Axios DELETE has no body) pushes the assigned users of a published survey.
router.delete('/days/:dayId', auth, adminAuth, asyncHandler(async (req, res) => {
  const day = await getDay(req.params.dayId);
  if (!day) return res.status(404).json({ error: 'היום לא נמצא' });
  const survey = await getSurvey(day.survey_id);
  const notify = req.query.notify === 'true' && survey.status === 'published';
  const assigned = notify
    ? await dataOrThrow(supabase.from('screening_day_assignments').select('user_id').eq('day_id', day.id))
    : [];
  const where = assigned.length ? await dayWhere(day) : '';
  await dataOrThrow(supabase.from('screening_survey_days').delete().eq('id', day.id));
  if (assigned.length) {
    await pushTo(assigned.map((a) => a.user_id), { title: 'יום הסקר שלך בוטל', body: where });
  }
  res.json(await loadDetail(survey));
}));

// Status changes: open / close / reopen / publish
const STAMP = { open: 'opened_at', close: 'closed_at', publish: 'published_at' };

function statusRoute(action) {
  return asyncHandler(async (req, res) => {
    const body = NotifySchema.safeParse(req.body || {});
    if (!body.success) return res.status(400).json({ error: firstIssue(body) });
    const survey = await getSurvey(req.params.id);
    if (!survey) return res.status(404).json({ error: 'הסקר לא נמצא' });
    const next = transition(survey.status, action);
    if (next.error) return res.status(400).json({ error: next.error });

    if (action === 'open' || action === 'publish') {
      const { count, error } = await supabase.from('screening_survey_days')
        .select('id', { count: 'exact', head: true }).eq('survey_id', survey.id);
      if (error) throw error;
      if (!count) return res.status(400).json({ error: 'יש להוסיף לפחות יום אחד לסקר' });
    }

    const updates = { status: next.status };
    if (STAMP[action]) updates[STAMP[action]] = new Date().toISOString();
    if (action === 'reopen') updates.closed_at = null;
    // Matches 0 rows only when someone else changed the status since we read it.
    const updatedRows = await dataOrThrow(supabase.from('screening_surveys')
      .update(updates).eq('id', survey.id).eq('status', survey.status).select());
    if (!updatedRows.length) return res.status(409).json({ error: 'מצב הסקר השתנה, רענן ונסה שוב' });
    const updated = updatedRows[0];

    if (body.data.notify && action === 'open') {
      const employees = await loadEmployees();
      await pushTo(employees.map((e) => e.id), {
        title: 'סקר ימי בדיקות פתוח',
        body: `${updated.title} — סמנו באילו ימים תוכלו לעבוד`,
      });
    }
    if (body.data.notify && action === 'publish') {
      const days = await dataOrThrow(supabase.from('screening_survey_days').select('id').eq('survey_id', survey.id));
      const rows = await dataOrThrow(supabase.from('screening_day_assignments').select('user_id').in('day_id', days.map((d) => d.id)));
      await pushTo([...new Set(rows.map((r) => r.user_id))], {
        title: 'פורסם שיבוץ ימי בדיקות',
        body: `${updated.title} — הימים שלך מחכים בפורטל`,
      });
    }
    res.json(await loadDetail(updated));
  });
}
router.post('/:id/open', auth, adminAuth, statusRoute('open'));
router.post('/:id/close', auth, adminAuth, statusRoute('close'));
router.post('/:id/reopen', auth, adminAuth, statusRoute('reopen'));
router.post('/:id/publish', auth, adminAuth, statusRoute('publish'));

// POST /api/screening-surveys/:id/autofill — fill empty slots from voters, keep manual picks
router.post('/:id/autofill', auth, adminAuth, asyncHandler(async (req, res) => {
  const survey = await getSurvey(req.params.id);
  if (!survey) return res.status(404).json({ error: 'הסקר לא נמצא' });
  if (survey.status === 'draft') return res.status(400).json({ error: 'לא ניתן לשבץ סקר בטיוטה' });
  if (survey.status === 'published') return res.status(400).json({ error: 'לא ניתן לשבץ אוטומטית סקר שפורסם' });

  const surveyDays = await dataOrThrow(supabase.from('screening_survey_days').select('id, branch_id, work_date, headcount').eq('survey_id', survey.id));
  if (!surveyDays.length) return res.json(await loadDetail(survey));
  const dates = [...new Set(surveyDays.map((d) => d.work_date))];

  // Days of other surveys on the same dates, so an employee already placed there
  // counts as busy. headcount 0 means autofill never fills them.
  const otherDays = (await dataOrThrow(supabase.from('screening_survey_days').select('id, work_date')
    .in('work_date', dates).neq('survey_id', survey.id))).map((d) => ({ ...d, headcount: 0 }));
  const allDayIds = [...surveyDays, ...otherDays].map((d) => d.id);

  const [{ branches }, votes, assignments, userDevices, timeOff] = await Promise.all([
    loadBranches([...new Set(surveyDays.map((d) => d.branch_id))]),
    dataOrThrow(supabase.from('screening_survey_votes').select('day_id, user_id').in('day_id', surveyDays.map((d) => d.id))),
    dataOrThrow(supabase.from('screening_day_assignments').select('day_id, user_id, test_count').in('day_id', allDayIds)),
    loadUserDevices(),
    approvedTimeOff(dates),
  ]);
  const required = new Map(branches.map((b) => [b.id, b.required_device_ids || []]));
  const days = [
    ...surveyDays.map((d) => ({ id: d.id, work_date: d.work_date, headcount: d.headcount, required_device_ids: required.get(d.branch_id) || [] })),
    ...otherDays,
  ];

  const rows = autofill({ days, votes, assignments, userDevices, timeOff });
  // Written under the day locks; rows past a headcount filled meanwhile are skipped.
  const added = rows.length
    ? await dataOrThrow(supabase.rpc('screening_assignments_add', {
      p_rows: rows.map(({ day_id, user_id }) => ({ day_id, user_id })),
    }))
    : 0;
  const detail = await loadDetail(survey);
  res.json({ ...detail, added });
}));

// PUT /api/screening-surveys/days/:dayId/assignments — replace a day's assignment set
router.put('/days/:dayId/assignments', auth, adminAuth, asyncHandler(async (req, res) => {
  const parsed = AssignmentsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: firstIssue(parsed) });
  const day = await getDay(req.params.dayId);
  if (!day) return res.status(404).json({ error: 'היום לא נמצא' });
  const survey = await getSurvey(day.survey_id);

  const next = parsed.data.assignments.map((a) => ({ user_id: a.user_id, test_count: a.test_count ?? null }));
  // One transaction under the day lock; returns the previous rows. A failure leaves them intact.
  const { data: old, error } = await supabase.rpc('screening_assignments_replace', { p_day_id: day.id, p_rows: next });
  if (error) return sendDbError(res, error, { 23503: 'העובד לא נמצא', SV404: 'היום לא נמצא' });
  const diff = diffAssignments(old || [], next);

  if (parsed.data.notify && survey.status === 'published') {
    const where = await dayWhere(day);
    await pushTo(diff.added, { title: 'שובצת ליום בדיקות', body: where });
    await pushTo(diff.removed, { title: 'השיבוץ שלך בוטל', body: where });
    await pushTo(diff.changed, { title: 'עודכן מספר הבדיקות', body: where });
  }
  res.json(await loadDetail(survey));
}));

module.exports = router;
