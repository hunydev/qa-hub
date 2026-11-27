import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overlaps, durationMinutes } from '../src/time.js';

test('겹치는 구간을 감지한다', () => {
  assert.equal(
    overlaps('2026-12-01T01:00:00Z', '2026-12-01T02:00:00Z', '2026-12-01T01:30:00Z', '2026-12-01T03:00:00Z'),
    true,
  );
});

test('완전히 떨어진 구간은 겹치지 않는다', () => {
  assert.equal(
    overlaps('2026-12-01T01:00:00Z', '2026-12-01T02:00:00Z', '2026-12-01T05:00:00Z', '2026-12-01T06:00:00Z'),
    false,
  );
});

test('예약 길이를 분 단위로 계산한다', () => {
  assert.equal(durationMinutes('2026-12-01T01:00:00Z', '2026-12-01T02:30:00Z'), 90);
});
