import { test } from 'node:test';
import assert from 'node:assert/strict';
import { redactor, ticketKeyError, canVerify } from '../../runtime/lib/guard.js';

test('redact: secret values never leave in replies or tool arguments', () => {
  let secrets = ['a1b2c3d4e5f6a7b8c9d0', 'admin-7kq2-m9xp', 'short'];
  const redact = redactor(() => secrets);
  assert.equal(redact('token is a1b2c3d4e5f6a7b8c9d0 and code admin-7kq2-m9xp'), 'token is [redacted] and code [redacted]');
  assert.equal(redact('short stays'), 'short stays', 'values under 8 characters are not secrets (too many false hits)');
  assert.deepEqual(redact({ title: 'x', body: ['see admin-7kq2-m9xp'], n: 3, ok: true }), { title: 'x', body: ['see [redacted]'], n: 3, ok: true });
  secrets = ['rotated-secret-value'];
  assert.equal(redact('rotated-secret-value'), '[redacted]', 'read on every call, so a rotated secret is covered');
  assert.equal(redactor(() => [undefined, null, ''])('nothing to hide'), 'nothing to hide');
});

test('ticket keys: only this hub\'s format, never a URL or another repo', () => {
  assert.equal(ticketKeyError('QA-12', 'builtin'), null);
  assert.equal(ticketKeyError('gh-12', 'github'), null);
  assert.equal(ticketKeyError('#12', 'github'), null);
  assert.equal(ticketKeyError('12', 'github'), null);
  for (const bad of ['https://github.com/other/repo/issues/1', 'other/repo#1', '--repo x', 'QA-1; rm', '', 'gh-12', 'QA-']) {
    assert.ok(ticketKeyError(bad, 'builtin'), bad);
  }
  assert.ok(ticketKeyError('https://github.com/other/repo/issues/1', 'github'));
  assert.ok(ticketKeyError('QA-12', 'github'));
});

test('report_verification: only a ticket waiting for a re-check, only from someone who reported it', () => {
  const t = { key: 'QA-3', state: 'fix-ready', clientId: 'reporter-01', body: '…', comments: [{ body: 'more\n<!-- qa-hub client=dup-tester-02 -->' }] };
  assert.equal(canVerify(t, 'reporter-01'), null);
  assert.equal(canVerify(t, 'dup-tester-02'), null, 'a tester who added to the ticket may confirm too');
  assert.match(canVerify(t, 'stranger-03'), /Only a tester who reported QA-3/);
  assert.match(canVerify({ ...t, state: 'open' }, 'reporter-01'), /not waiting for a re-check \(state: open\)/);
  // GitHub issues filed outside qa-hub carry the marker in the body
  assert.equal(canVerify({ key: 'gh-9', state: 'fix-ready', body: 'x\n<!-- qa-hub client=reporter-01 -->' }, 'reporter-01'), null);
});
