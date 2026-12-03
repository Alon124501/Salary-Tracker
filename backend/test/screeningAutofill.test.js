const test = require('node:test');
const assert = require('node:assert');
const { autofill } = require('../src/lib/screeningAutofill');

// Deterministic RNG: always 0, so random tie-breaks keep input order.
const zero = () => 0;
const day = (id, work_date, headcount, required_device_ids = []) => ({ id, work_date, headcount, required_device_ids });
const votesFor = (day_id, users) => users.map((user_id) => ({ day_id, user_id }));
const run = (o) => autofill({ votes: [], assignments: [], userDevices: {}, timeOff: [], random: zero, ...o });
const pairs = (rows) => rows.map((r) => `${r.day_id}:${r.user_id}`).sort();

test('fills up to headcount and no more', () => {
  const out = run({ days: [day('d1', '2026-12-10', 2)], votes: votesFor('d1', ['a', 'b', 'c']) });
  assert.strictEqual(out.length, 2);
  for (const r of out) {
    assert.strictEqual(r.day_id, 'd1');
    assert.strictEqual(r.test_count, null);
  }
});

test('keeps manual picks, counts them toward headcount, returns only new rows', () => {
  const out = run({
    days: [day('d1', '2026-12-10', 2)],
    votes: votesFor('d1', ['a', 'b', 'c']),
    assignments: [{ day_id: 'd1', user_id: 'b', test_count: 5 }],
  });
  assert.deepStrictEqual(pairs(out), ['d1:a']);
});

test('day already full adds nothing', () => {
  const out = run({
    days: [day('d1', '2026-12-10', 1)],
    votes: votesFor('d1', ['a', 'b']),
    assignments: [{ day_id: 'd1', user_id: 'x', test_count: null }],
  });
  assert.deepStrictEqual(out, []);
});

test('skips employees who did not vote for that day', () => {
  const out = run({
    days: [day('d1', '2026-12-10', 3), day('d2', '2026-12-11', 3)],
    votes: [...votesFor('d1', ['a']), ...votesFor('d2', ['b'])],
  });
  assert.deepStrictEqual(pairs(out), ['d1:a', 'd2:b']);
});

test('skips employees missing any required device', () => {
  const out = run({
    days: [day('d1', '2026-12-10', 3, ['dev1', 'dev2'])],
    votes: votesFor('d1', ['a', 'b', 'c']),
    userDevices: { a: ['dev1', 'dev2', 'dev3'], b: ['dev1'] },
  });
  assert.deepStrictEqual(pairs(out), ['d1:a']);
});

test('skips employees with time off covering the date, edges inclusive', () => {
  const out = run({
    days: [day('d1', '2026-12-10', 4)],
    votes: votesFor('d1', ['start', 'end', 'before', 'after']),
    timeOff: [
      { user_id: 'start', start_date: '2026-12-10', end_date: '2026-12-12' },
      { user_id: 'end', start_date: '2026-12-08', end_date: '2026-12-10' },
      { user_id: 'before', start_date: '2026-12-01', end_date: '2026-12-09' },
      { user_id: 'after', start_date: '2026-12-11', end_date: '2026-12-15' },
    ],
  });
  assert.deepStrictEqual(pairs(out), ['d1:after', 'd1:before']);
});

test('never puts one employee on two days with the same date', () => {
  const out = run({
    days: [day('d1', '2026-12-10', 1), day('d2', '2026-12-10', 1), day('d3', '2026-12-10', 1)],
    votes: [...votesFor('d1', ['a']), ...votesFor('d2', ['a', 'b']), ...votesFor('d3', ['c'])],
    assignments: [{ day_id: 'd3', user_id: 'b', test_count: null }],
  });
  // a goes to d1 (new); d2 cannot take a (new same-date) nor b (existing same-date on d3).
  assert.deepStrictEqual(pairs(out), ['d1:a']);
});

test('prefers employees with fewer assigned days in the survey (existing count)', () => {
  const out = run({
    days: [day('d1', '2026-12-10', 1), day('d2', '2026-12-11', 1)],
    votes: votesFor('d2', ['a', 'b']),
    assignments: [{ day_id: 'd1', user_id: 'a', test_count: null }],
  });
  assert.deepStrictEqual(pairs(out), ['d2:b']);
});

test('processes days by date so new picks count toward fairness', () => {
  // Input order is reversed on purpose; d1 (earlier date) must be filled first.
  const out = run({
    days: [day('d2', '2026-12-12', 1), day('d1', '2026-12-10', 1)],
    votes: [...votesFor('d1', ['a', 'b']), ...votesFor('d2', ['a', 'b'])],
  });
  assert.deepStrictEqual(pairs(out), ['d1:a', 'd2:b']);
});

test('breaks ties with the injected random source', () => {
  const seq = [0.9, 0.1];
  let i = 0;
  const out = run({
    days: [day('d1', '2026-12-10', 1)],
    votes: votesFor('d1', ['a', 'b']),
    random: () => seq[i++],
  });
  assert.deepStrictEqual(pairs(out), ['d1:b']);
});
