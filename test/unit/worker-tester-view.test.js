// What the Worker lets a tester see (pure helpers in worker/src/util.js; no Cloudflare runtime needed)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ticketForTester, stripForTester, namesOnly, rateLimiter, queueKey } from '../../worker/src/util.js';
import { ticketBody } from '../../runtime/trackers/format.js';

const body = (lang) => ticketBody({
  reporter: '김민지', clientId: 'secret-client-id-1', caseId: 'B-2', area: 'area:booking', severity: 'severity:high',
  steps: '1. book 14:00', expected: '14:00', actual: '05:00', environment: 'Chrome', agentNotes: 'src/time.js:42 formats in UTC',
  screenshotUrls: [],
}, { lang, areaName: 'Booking', shotPrefix: 'https://x/shots/' });

test('a tester never gets another tester\'s clientId, and gets `mine` instead', () => {
  const t = { key: 'QA-3', title: 't', reporter: '김민지', clientId: 'secret-client-id-1', state: 'open' };
  assert.deepEqual(ticketForTester(t, 'secret-client-id-1'), { key: 'QA-3', title: 't', reporter: '김민지', state: 'open', mine: true });
  assert.equal(ticketForTester(t, 'someone-else-0001').mine, false);
  assert.equal(ticketForTester(t, null).mine, false);
  assert.equal('clientId' in ticketForTester(t, null), false);
  assert.deepEqual(namesOnly([{ clientId: 'abc-123-456', name: 'A' }]), [{ name: 'A' }]);
});

for (const lang of ['en', 'ko']) {
  test(`ticket body for testers (${lang}): no agent analysis, no client marker, the rest intact`, () => {
    const full = body(lang);
    assert.match(full, /src\/time\.js:42/);
    const seen = stripForTester(full);
    assert.doesNotMatch(seen, /src\/time\.js|Agent analysis|에이전트 분석/);
    assert.doesNotMatch(seen, /secret-client-id-1|qa-hub client=/);
    assert.match(seen, /05:00/);
    assert.match(seen, /김민지/, 'the footer line stays');
  });
}

test('comments for testers lose the client marker', () => {
  const t = ticketForTester({ key: 'QA-1', clientId: 'x', body: 'b', comments: [{ author: 'A', body: 'more\n<!-- qa-hub client=dup-02 -->' }] }, 'x');
  assert.equal(t.comments[0].body, 'more');
});

test('chat rate limit: per tester, per minute', () => {
  const allow = rateLimiter(3, 60000);
  assert.deepEqual([1, 2, 3, 4].map((i) => allow('a', 1000 + i)), [true, true, true, false]);
  assert.equal(allow('b', 1005), true, 'other testers are not affected');
  assert.equal(allow('a', 62000), true, 'the window slides');
});

test('queued messages sort in arrival order', async () => {
  const a = queueKey('chat:');
  await new Promise((r) => setTimeout(r, 5));
  const b = queueKey('chat:');
  assert.match(a, /^chat:[0-9a-z]{10}-[0-9a-f]{8}$/);
  assert.ok(a < b);
});
