const test = require('node:test');
const assert = require('node:assert');
const S = require('../src/lib/screeningSurveys');

test('transition: allowed moves give the next status', () => {
  assert.deepStrictEqual(S.transition('draft', 'open'), { status: 'open' });
  assert.deepStrictEqual(S.transition('open', 'close'), { status: 'closed' });
  assert.deepStrictEqual(S.transition('closed', 'reopen'), { status: 'open' });
  assert.deepStrictEqual(S.transition('closed', 'publish'), { status: 'published' });
});

test('transition: publish requires closed, reopen refuses published', () => {
  assert.ok(S.transition('open', 'publish').error);
  assert.ok(S.transition('draft', 'publish').error);
  assert.ok(S.transition('published', 'reopen').error);
  assert.ok(S.transition('published', 'close').error);
  assert.ok(S.transition('open', 'open').error);
});

test('diffAssignments: added, removed, and test_count changes', () => {
  const old = [
    { user_id: 'a', test_count: null },
    { user_id: 'b', test_count: 5 },
    { user_id: 'c', test_count: 3 },
  ];
  const next = [
    { user_id: 'b', test_count: 6 },
    { user_id: 'c', test_count: 3 },
    { user_id: 'd', test_count: null },
  ];
  assert.deepStrictEqual(S.diffAssignments(old, next), { added: ['d'], removed: ['a'], changed: ['b'] });
});

function mineFixture(overrides = {}) {
  return {
    userId: 'me',
    today: '2026-12-03',
    surveys: [
      { id: 's-open', title: 'דצמבר', status: 'open', deadline: '2026-12-08' },
      { id: 's-pub', title: 'נובמבר', status: 'published', deadline: null },
      { id: 's-draft', title: 'טיוטה', status: 'draft', deadline: null },
    ],
    days: [
      { id: 'o1', survey_id: 's-open', branch_id: 'b1', work_date: '2026-12-10', start_time: '08:00:00', end_time: null, headcount: 3, note: 'הערה' },
      { id: 'o2', survey_id: 's-open', branch_id: 'b1', work_date: '2026-12-11', start_time: null, end_time: null, headcount: 2, note: null },
      { id: 'p1', survey_id: 's-pub', branch_id: 'b1', work_date: '2026-12-05', start_time: null, end_time: null, headcount: 2, note: null },
      { id: 'p2', survey_id: 's-pub', branch_id: 'b1', work_date: '2026-10-01', start_time: null, end_time: null, headcount: 2, note: null },
      { id: 'p3', survey_id: 's-pub', branch_id: 'b1', work_date: '2026-12-06', start_time: null, end_time: null, headcount: 2, note: null },
      { id: 'd1', survey_id: 's-draft', branch_id: 'b1', work_date: '2026-12-20', start_time: null, end_time: null, headcount: 2, note: null },
    ],
    branches: [{ id: 'b1', name: 'סניף', address: 'רחוב 1', company_id: 'c1', required_device_ids: ['dev1', 'dev2'] }],
    companies: [{ id: 'c1', name: 'חברה', logo_url: 'http://logo' }],
    votes: [{ day_id: 'o2', user_id: 'me' }],
    responses: [{ survey_id: 's-open', user_id: 'me', none_available: false }],
    assignments: [
      { day_id: 'p1', user_id: 'me', test_count: 7 },
      { day_id: 'p1', user_id: 'u2', test_count: 4 },
      { day_id: 'p2', user_id: 'me', test_count: null },
      { day_id: 'p3', user_id: 'u3', test_count: null },
    ],
    names: { me: 'אני', u2: 'דנה כהן', u3: 'יוסי' },
    myDeviceIds: ['dev1'],
    devices: [{ id: 'dev1', name: 'אקו' }, { id: 'dev2', name: 'מיטה' }],
    ...overrides,
  };
}

test('buildMine: never includes headcount anywhere', () => {
  const out = S.buildMine(mineFixture());
  assert.ok(!JSON.stringify(out).includes('headcount'));
});

test('buildMine: open surveys only, with my votes and answered state', () => {
  const { open_surveys } = S.buildMine(mineFixture());
  assert.strictEqual(open_surveys.length, 1);
  const s = open_surveys[0];
  assert.strictEqual(s.id, 's-open');
  assert.strictEqual(s.deadline, '2026-12-08');
  assert.strictEqual(s.answered, true);
  assert.strictEqual(s.none_available, false);
  assert.deepStrictEqual(s.my_day_ids, ['o2']);
  assert.deepStrictEqual(s.days.map((d) => d.id), ['o1', 'o2']);
  assert.deepStrictEqual(s.days[0].branch, { id: 'b1', name: 'סניף', address: 'רחוב 1', company: { id: 'c1', name: 'חברה', logo_url: 'http://logo' } });
  assert.strictEqual(s.days[0].start_time, '08:00:00');
  assert.strictEqual(s.days[0].note, 'הערה');
});

test('buildMine: unanswered survey', () => {
  const { open_surveys } = S.buildMine(mineFixture({ votes: [], responses: [] }));
  assert.strictEqual(open_surveys[0].answered, false);
  assert.deepStrictEqual(open_surveys[0].my_day_ids, []);
});

test('buildMine: my published days within 30 days back, with coworkers and devices', () => {
  const { my_days } = S.buildMine(mineFixture());
  assert.deepStrictEqual(my_days.map((d) => d.day_id), ['p1']);
  const d = my_days[0];
  assert.strictEqual(d.test_count, 7);
  assert.strictEqual(d.survey_title, 'נובמבר');
  assert.deepStrictEqual(d.coworkers, ['דנה כהן']);
  assert.deepStrictEqual(d.devices, [{ id: 'dev1', name: 'אקו', has: true }, { id: 'dev2', name: 'מיטה', has: false }]);
  assert.strictEqual(d.missing_devices, true);
  assert.strictEqual(d.branch.company.name, 'חברה');
});

test('buildMine: a day exactly 30 days back is kept, 31 dropped', () => {
  const f = mineFixture();
  f.days.find((d) => d.id === 'p2').work_date = '2026-11-03';
  assert.ok(S.buildMine(f).my_days.some((d) => d.day_id === 'p2'));
  f.days.find((d) => d.id === 'p2').work_date = '2026-11-02';
  assert.ok(!S.buildMine(f).my_days.some((d) => d.day_id === 'p2'));
});

function detailFixture() {
  return {
    survey: { id: 's1', title: 'דצמבר', status: 'closed', deadline: null },
    days: [
      { id: 'd2', survey_id: 's1', branch_id: 'b1', work_date: '2026-12-11', start_time: null, end_time: null, headcount: 1, note: null },
      { id: 'd1', survey_id: 's1', branch_id: 'b1', work_date: '2026-12-10', start_time: null, end_time: null, headcount: 2, note: null },
    ],
    branches: [{ id: 'b1', name: 'סניף', address: null, company_id: 'c1', required_device_ids: ['dev1'] }],
    companies: [{ id: 'c1', name: 'חברה', logo_url: null }],
    devices: [{ id: 'dev1', name: 'אקו' }],
    employees: [{ id: 'a', name: 'אבי' }, { id: 'b', name: 'בתיה' }, { id: 'c', name: 'גיל' }],
    votes: [{ day_id: 'd1', user_id: 'a' }, { day_id: 'd1', user_id: 'b' }],
    responses: [
      { survey_id: 's1', user_id: 'a', none_available: false, updated_at: 't1' },
      { survey_id: 's1', user_id: 'c', none_available: true, updated_at: 't2' },
    ],
    assignments: [{ day_id: 'd1', user_id: 'a', test_count: 5 }, { day_id: 'd1', user_id: 'c', test_count: null }],
    userDevices: { a: ['dev1'] },
    timeOff: [{ user_id: 'b', start_date: '2026-12-09', end_date: '2026-12-10' }],
  };
}

test('buildDetail: days sorted by date with headcount, branch and required devices', () => {
  const out = S.buildDetail(detailFixture());
  assert.deepStrictEqual(out.days.map((d) => d.id), ['d1', 'd2']);
  assert.strictEqual(out.days[0].headcount, 2);
  assert.strictEqual(out.days[0].branch.name, 'סניף');
  assert.deepStrictEqual(out.days[0].required_devices, [{ id: 'dev1', name: 'אקו' }]);
});

test('buildDetail: voters and assignments carry flags', () => {
  const d1 = S.buildDetail(detailFixture()).days[0];
  assert.deepStrictEqual(d1.voters, [
    { user_id: 'a', name: 'אבי', assigned: true, time_off: false, missing_devices: [] },
    { user_id: 'b', name: 'בתיה', assigned: false, time_off: true, missing_devices: ['אקו'] },
  ]);
  assert.deepStrictEqual(d1.assignments, [
    { user_id: 'a', name: 'אבי', test_count: 5, voted: true, time_off: false, missing_devices: [] },
    { user_id: 'c', name: 'גיל', test_count: null, voted: false, time_off: false, missing_devices: ['אקו'] },
  ]);
});

test('buildDetail: answered and not-answered employees', () => {
  const out = S.buildDetail(detailFixture());
  assert.deepStrictEqual(out.answered, [
    { user_id: 'a', name: 'אבי', none_available: false, updated_at: 't1' },
    { user_id: 'c', name: 'גיל', none_available: true, updated_at: 't2' },
  ]);
  assert.deepStrictEqual(out.not_answered, [{ user_id: 'b', name: 'בתיה' }]);
});

test('diffAssignments: undefined test_count counts as null (no change)', () => {
  assert.deepStrictEqual(
    S.diffAssignments([{ user_id: 'a', test_count: null }], [{ user_id: 'a' }]),
    { added: [], removed: [], changed: [] });
});

test('allowedTransitions: the moves offered per status', () => {
  assert.deepStrictEqual(S.allowedTransitions('draft'), [{ action: 'open', to: 'open' }]);
  assert.deepStrictEqual(S.allowedTransitions('open'), [{ action: 'close', to: 'closed' }]);
  assert.deepStrictEqual(S.allowedTransitions('closed'), [
    { action: 'reopen', to: 'open' },
    { action: 'publish', to: 'published' },
  ]);
  assert.deepStrictEqual(S.allowedTransitions('published'), []);
});

test('buildDetail: survey carries allowed_transitions for its status', () => {
  const out = S.buildDetail(detailFixture());
  assert.deepStrictEqual(out.allowed_transitions, [
    { action: 'reopen', to: 'open' },
    { action: 'publish', to: 'published' },
  ]);
});

test('buildDetail: employee_flags per day for every employee, voters or not', () => {
  const [d1, d2] = S.buildDetail(detailFixture()).days;
  assert.deepStrictEqual(d1.employee_flags, {
    a: { time_off: false, missing_devices: [] },
    b: { time_off: true, missing_devices: ['אקו'] },
    c: { time_off: false, missing_devices: ['אקו'] },
  });
  assert.deepStrictEqual(d2.employee_flags.b, { time_off: false, missing_devices: ['אקו'] });
});

test('buildDetail: votes and responses from non-employees (admins) are left out', () => {
  const f = detailFixture();
  f.votes.push({ day_id: 'd1', user_id: 'admin' });
  f.responses.push({ survey_id: 's1', user_id: 'admin', none_available: false, updated_at: 't3' });
  const out = S.buildDetail(f);
  assert.deepStrictEqual(out.days[0].voters.map((v) => v.user_id), ['a', 'b']);
  assert.deepStrictEqual(out.answered.map((r) => r.user_id), ['a', 'c']);
});
