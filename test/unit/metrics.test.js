import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readTurns, summarize, byDay, overBudget, liveConfig, usageLine } from '../../runtime/lib/metrics.js';
import { setTimeZone } from '../../runtime/lib/time.js';

before(() => setTimeZone('Asia/Seoul'));

// 2026-11-29 in Seoul = 2026-11-28T15:00Z … 2026-11-29T15:00Z
const turns = [
  { at: '2026-11-28T14:59:00Z', clientId: 'a', name: '김', ms: 9000, costUsd: 0.5 }, // 11-28 23:59 KST
  { at: '2026-11-28T15:01:00Z', clientId: 'a', name: '김', ms: 10000, costUsd: 0.01, inputTokens: 100, outputTokens: 20 },
  { at: '2026-11-29T01:00:00Z', clientId: 'a', name: '김', ms: 20000, costUsd: 0.02 },
  { at: '2026-11-29T02:00:00Z', clientId: 'b', name: '박', ms: 30000, costUsd: 0.04 },
  { at: '2026-11-29T03:00:00Z', clientId: 'b', name: '박', failed: true, error: 'claude exited 1: not logged in' },
];

test('a day is counted in the display time zone; failures are separate', () => {
  const s = summarize(turns, { day: '2026-11-29' });
  assert.equal(s.turns, 3);
  assert.equal(s.failed, 1);
  assert.equal(s.costUsd, 0.07);
  assert.equal(s.tokens, 120);
  assert.equal(s.msMedian, 20000);
  assert.equal(s.msP90, 30000);
  assert.equal(s.lastError, 'claude exited 1: not logged in');
  assert.deepEqual(s.testers.map((x) => [x.name, x.turns, x.failed]), [['박', 1, 1], ['김', 2, 0]]);
});

test('names come from the runtime when given', () => {
  assert.equal(summarize(turns, { day: '2026-11-29', names: { a: '김테스터' } }).testers.find((x) => x.clientId === 'a').name, '김테스터');
});

test('per-day rows, newest first', () => {
  assert.deepEqual(byDay(turns).map((d) => [d.day, d.turns, d.testers]), [['2026-11-29', 3, 2], ['2026-11-28', 1, 1]]);
});

test('budgets: daily USD, per-tester USD, per-tester turns', () => {
  const today = summarize(turns, { day: '2026-11-29' });
  assert.equal(overBudget(today, null, 'a'), null);
  assert.equal(overBudget(today, { dailyUsd: 1 }, 'a'), null);
  assert.deepEqual(overBudget(today, { dailyUsd: 0.05 }, 'a'), { limit: 'dailyUsd', used: 0.07, max: 0.05 });
  assert.equal(overBudget(today, { perTesterDailyUsd: 0.035 }, 'a'), null);
  assert.equal(overBudget(today, { perTesterDailyUsd: 0.035 }, 'b').limit, 'perTesterDailyUsd');
  assert.equal(overBudget(today, { perTesterDailyTurns: 2 }, 'a').limit, 'perTesterDailyTurns');
  assert.equal(overBudget(today, { perTesterDailyTurns: 2 }, 'new-tester'), null);
});

test('status line', () => {
  const line = usageLine(summarize(turns, { day: '2026-11-29' }), { dailyUsd: 5 });
  assert.match(line, /^Sub-sessions today: 3 turns · \$0\.07 of \$5 · reply 20s median \/ 30s p90 · 1 FAILED/);
});

test('turn log and config are read from disk; the config is re-read when it changes', () => {
  const d = mkdtempSync(join(tmpdir(), 'qa-hub-metrics-'));
  try {
    const log = join(d, 'turns.jsonl');
    writeFileSync(log, `${JSON.stringify(turns[1])}\n{"partial":\n${JSON.stringify(turns[2])}\n`);
    assert.equal(readTurns(log).length, 2);
    assert.deepEqual(readTurns(join(d, 'none.jsonl')), []);

    const cfg = join(d, 'qa-hub.config.json');
    writeFileSync(cfg, JSON.stringify({ subsession: { budget: { dailyUsd: 1 } } }));
    const read = liveConfig(cfg, {});
    assert.equal(read().subsession.budget.dailyUsd, 1);
    writeFileSync(cfg, JSON.stringify({ subsession: { budget: { dailyUsd: 2 } } }));
    const later = new Date(Date.now() + 5000);
    utimesSync(cfg, later, later);
    assert.equal(read().subsession.budget.dailyUsd, 2);
    writeFileSync(cfg, '{ broken');
    utimesSync(cfg, new Date(Date.now() + 9000), new Date(Date.now() + 9000));
    assert.equal(read().subsession.budget.dailyUsd, 2, 'a broken edit keeps the last good config');
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});
