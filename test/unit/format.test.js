import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ticketBody, headings, shotsMarkdown } from '../../runtime/trackers/format.js';

const prefix = 'https://hub.example.workers.dev/shots/';
const base = {
  reporter: '박테스터', clientId: 'sim-park-0001', caseId: 'TC-03', area: 'area:today', severity: 'severity:high',
  steps: '1. book 14:00', expected: '14:00', actual: '05:00',
};

test('Korean body has every section, severity in words, the client marker', () => {
  const body = ticketBody({ ...base, screenshotUrls: [`${prefix}abc-123-def-456`] }, { lang: 'ko', areaName: '오늘의 예약 현황', shotPrefix: prefix });
  for (const h of ['제보자', '관련 테스트 케이스', '영역', '심각도', '재현 절차', '기대 결과', '실제 결과', '스크린샷', '환경', '에이전트 분석']) {
    assert.match(body, new RegExp(`### ${h}`));
  }
  assert.match(body, /### 심각도\n\n높음/);
  assert.match(body, /오늘의 예약 현황/);
  assert.match(body, /!\[image 1\]\(https:\/\/hub\.example\.workers\.dev\/shots\/abc-123-def-456\)/);
  assert.match(body, /<!-- qa-hub client=sim-park-0001 -->$/);
});

test('missing severity and optional fields show "none", never "undefined"', () => {
  const body = ticketBody({ ...base, severity: undefined, caseId: undefined }, { lang: 'ko', shotPrefix: prefix });
  assert.ok(!body.includes('undefined'), body);
  assert.match(body, /### 심각도\n\n_없음_/);
});

test('only image URLs from this hub are embedded', () => {
  const h = headings('en');
  assert.equal(shotsMarkdown(['https://evil.example/x.png', 42, null], prefix, h), h.none);
  assert.equal(shotsMarkdown([`${prefix}k1`, 'https://evil.example/x.png', `${prefix}k2`], prefix, h),
    `![image 1](${prefix}k1)\n![image 2](${prefix}k2)`);
});

test('unknown language falls back to English', () => {
  assert.equal(headings('fr').reporter, 'Reporter');
});
