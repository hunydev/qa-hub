import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fmtDate, fmtDateTime, fmtClock, setTimeZone, getTimeZone } from '../../runtime/lib/time.js';
import { loadInstance } from '../../runtime/lib/instance.js';
import { loadContent, renderSubsessionPrompt } from '../../runtime/lib/content.js';
import { huddleCopy } from '../helpers.js';

test('UTC timestamps are shown in the configured zone (KST crosses midnight)', () => {
  const iso = '2026-11-29T16:30:05Z'; // 01:30 next day in Seoul
  assert.equal(fmtDate(iso, 'Asia/Seoul'), '2026-11-30');
  assert.equal(fmtDateTime(iso, 'Asia/Seoul'), '2026-11-30 01:30');
  assert.equal(fmtClock(iso, 'Asia/Seoul'), '01:30:05');
  assert.equal(fmtDateTime(iso, 'UTC'), '2026-11-29 16:30');
  assert.equal(fmtDate('not a date', 'UTC'), '');
});

test('setTimeZone rejects unknown zones and keeps the previous one', () => {
  const before = getTimeZone();
  assert.throws(() => setTimeZone('Mars/Base'), /not an IANA time zone/);
  assert.equal(getTimeZone(), before);
});

test('config.timezone applies to the process, the published content and the sub-session prompt', async () => {
  const copy = huddleCopy();
  try {
    const inst = await loadInstance(copy.dir);
    assert.equal(getTimeZone(), 'Asia/Seoul');
    const content = await loadContent(inst);
    assert.equal(content.timezone, 'Asia/Seoul');
    assert.match(await renderSubsessionPrompt(inst, content, 'claude'), /use Asia\/Seoul \(GMT\+9\)/);

    const f = join(copy.dir, 'qa-hub.config.json');
    writeFileSync(f, readFileSync(f, 'utf8').replace('"Asia/Seoul"', '"Seoul"'));
    await assert.rejects(loadInstance(copy.dir), /config.timezone "Seoul" is not an IANA time zone/);
  } finally {
    copy.cleanup();
  }
});
