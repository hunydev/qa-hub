import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateBooking } from '../../../packages/shared/src/validation.js';

const room = { id: 'room-b', capacity: 8 };
const base = {
  title: '주간 회의',
  roomId: 'room-b',
  owner: '홍길동',
  start: '2026-12-01T01:00:00Z',
  end: '2026-12-01T02:00:00Z',
  attendees: 5,
};

test('정상 예약은 통과한다', () => {
  assert.deepEqual(validateBooking(base, room), []);
});

test('종료가 시작보다 빠르면 실패한다', () => {
  const errors = validateBooking({ ...base, end: '2026-12-01T00:30:00Z' }, room);
  assert.ok(errors.length > 0);
});

test('4시간을 넘으면 실패한다', () => {
  const errors = validateBooking({ ...base, end: '2026-12-01T06:00:00Z' }, room);
  assert.ok(errors.some((e) => e.includes('최대')));
});
