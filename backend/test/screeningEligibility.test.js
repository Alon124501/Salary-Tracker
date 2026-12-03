const test = require('node:test');
const assert = require('node:assert');
const { onTimeOff, missingDeviceIds } = require('../src/lib/screeningEligibility');

const timeOff = [{ user_id: 'a', start_date: '2026-12-09', end_date: '2026-12-11' }];

test('onTimeOff: approved range covers its start, end and middle dates', () => {
  assert.strictEqual(onTimeOff(timeOff, 'a', '2026-12-09'), true);
  assert.strictEqual(onTimeOff(timeOff, 'a', '2026-12-10'), true);
  assert.strictEqual(onTimeOff(timeOff, 'a', '2026-12-11'), true);
});

test('onTimeOff: other dates and other users are free', () => {
  assert.strictEqual(onTimeOff(timeOff, 'a', '2026-12-08'), false);
  assert.strictEqual(onTimeOff(timeOff, 'a', '2026-12-12'), false);
  assert.strictEqual(onTimeOff(timeOff, 'b', '2026-12-10'), false);
});

test('missingDeviceIds: required devices the user does not own, in required order', () => {
  const userDevices = { a: ['dev2'] };
  assert.deepStrictEqual(missingDeviceIds(userDevices, 'a', ['dev1', 'dev2', 'dev3']), ['dev1', 'dev3']);
  assert.deepStrictEqual(missingDeviceIds(userDevices, 'a', ['dev2']), []);
});

test('missingDeviceIds: unknown user misses everything, no requirement misses nothing', () => {
  assert.deepStrictEqual(missingDeviceIds({}, 'x', ['dev1']), ['dev1']);
  assert.deepStrictEqual(missingDeviceIds({}, 'x', undefined), []);
});
