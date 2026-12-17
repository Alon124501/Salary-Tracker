const test = require('node:test');
const assert = require('node:assert');
const { claimChanges, normalizePhone } = require('../src/lib/shipments');

test('receiver gets each received type once', () => {
  const out = claimChanges({ fromUserId: 'a', receivedDeviceIds: ['h', 'h', 'e'], sourceRemainingDeviceIds: ['h', 'e'] });
  assert.deepStrictEqual(out.add.sort(), ['e', 'h']);
});

test('source keeps a type while it still holds a unit of it', () => {
  const out = claimChanges({ fromUserId: 'a', receivedDeviceIds: ['h', 'e'], sourceRemainingDeviceIds: ['h'] });
  assert.deepStrictEqual(out.remove, ['e']);
});

test('source loses a type when no units of it are left', () => {
  const out = claimChanges({ fromUserId: 'a', receivedDeviceIds: ['h'], sourceRemainingDeviceIds: [] });
  assert.deepStrictEqual(out.remove, ['h']);
});

test('warehouse source removes nothing', () => {
  const out = claimChanges({ fromUserId: null, receivedDeviceIds: ['h'], sourceRemainingDeviceIds: [] });
  assert.deepStrictEqual(out, { add: ['h'], remove: [] });
});

test('normalizePhone turns Israeli numbers into wa.me digits', () => {
  assert.strictEqual(normalizePhone('050-123 4567'), '972501234567');
  assert.strictEqual(normalizePhone('+972 50 123 4567'), '972501234567');
  assert.strictEqual(normalizePhone(''), '');
});
