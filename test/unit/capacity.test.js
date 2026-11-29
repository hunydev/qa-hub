import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recommendedSlots, slotCheck, SLOT_MB } from '../../runtime/lib/capacity.js';

const GB = 2 ** 30;

test('init picks a quarter of the RAM for sub-sessions, 2 to 6 slots', () => {
  assert.equal(recommendedSlots(4 * GB), 2);
  assert.equal(recommendedSlots(8 * GB), 2);
  assert.equal(recommendedSlots(16 * GB), 4);
  assert.equal(recommendedSlots(32 * GB), 6);
  assert.equal(recommendedSlots(128 * GB), 6);
});

test('doctor compares the slots with free memory', () => {
  assert.deepEqual(slotCheck(3, 2 * GB), { slots: 3, needMb: 3 * SLOT_MB, freeMb: 2048, fits: true });
  assert.equal(slotCheck(6, 2 * GB).fits, false);
});
