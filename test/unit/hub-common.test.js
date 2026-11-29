// Browser helpers of the hub (hub/common.js), run in Node with a minimal window.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

let m;
before(async () => {
  globalThis.window = { QA_CONFIG: { apiBase: 'https://hub.example.workers.dev' } };
  m = await import('../../hub/common.js');
});

test('ticket images render only from this hub, by key', () => {
  const html = m.md('![image 1](http://127.0.0.1:8787/shots/b1e70b61-a0f6-409c-bb81-93114295f4ce)\n\n![x](https://evil.example/a.png)');
  assert.match(html, /<img src="https:\/\/hub\.example\.workers\.dev\/shots\/b1e70b61-a0f6-409c-bb81-93114295f4ce"/);
  assert.ok(!html.includes('<img src="https://evil.example'), 'foreign images stay text');
});

test('markdown is escaped; italics do not break snake_case', () => {
  const html = m.md('<script>alert(1)</script> _없음_ and snake_case_name');
  assert.ok(!html.includes('<script>'));
  assert.match(html, /<i>없음<\/i>/);
  assert.match(html, /snake_case_name/);
});

test('context tags added by the hub are split off chat messages', () => {
  assert.deepEqual(m.splitContext('[TC-05 겹치는 예약 막기] 30분 겹치는데 예약돼요'), { ctx: 'TC-05', rest: '30분 겹치는데 예약돼요' });
  assert.deepEqual(m.splitContext('[QA-12 시간 표시] 이제 돼요'), { ctx: 'QA-12', rest: '이제 돼요' });
  assert.deepEqual(m.splitContext('[#7 title] ok'), { ctx: '#7', rest: 'ok' });
  assert.deepEqual(m.splitContext('[참고] 그냥 대괄호'), { ctx: null, rest: '[참고] 그냥 대괄호' });
});

test('times are shown in the hub time zone', () => {
  assert.equal(m.fmtTime('2026-11-29T16:30:00Z', 'Asia/Seoul'), '11-30 01:30');
  assert.equal(m.fmtTime('2026-11-29T16:30:00Z', 'Asia/Seoul', 'time'), '01:30');
  assert.equal(m.fmtTime('', 'Asia/Seoul'), '');
});
