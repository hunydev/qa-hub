import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixKeys, parseLog, createFixWatch } from '../../runtime/lib/fixwatch.js';

test('commit messages: keyword + ticket key, several keys, no false hits', () => {
  assert.deepEqual(fixKeys('Fix overlap boundary (fixes QA-3)'), ['QA-3']);
  assert.deepEqual(fixKeys('Closes QA-4, QA-5 and QA-6\n\nresolved: qa-7'), ['QA-4', 'QA-5', 'QA-6', 'QA-7']);
  assert.deepEqual(fixKeys('Fixed QA-8. Also fixes QA-8'), ['QA-8']);
  assert.deepEqual(fixKeys('Refactor time.js, see QA-3'), [], 'a mention is not a fix');
  assert.deepEqual(fixKeys('prefix QA-3 handling'), []);
});

test('git log output is parsed oldest first', () => {
  const out = 'bbb\x1fsecond\x1fbody 2\x1e\naaa\x1ffirst\x1f\x1e\n';
  assert.deepEqual(parseLog(out).map((c) => [c.sha, c.subject, c.body]), [['aaa', 'first', ''], ['bbb', 'second', 'body 2']]);
});

describe('fix watch', () => {
  let dir;
  let calls;
  let events;
  let tickets;
  let mode;
  let branch;
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { cwd: dir, stdio: 'pipe' });
  const commit = (msg) => {
    writeFileSync(join(dir, 'f.txt'), `${Math.random()}`);
    git('add', '-A');
    git('commit', '-q', '-m', msg);
  };
  const watch = (tracker = { id: 'builtin' }) => createFixWatch({
    inst: { root: dir, state: (f) => join(dir, '.state', f) },
    api: { get: async (p) => tickets[decodeURIComponent(p.split('/').pop())] ?? null },
    tracker,
    reverify: () => ({ on: mode, branch }),
    setTicketState: async (a) => calls.push(a),
    emit: (e) => events.push(e),
    log: () => {},
  });

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'qa-hub-fix-'));
    mkdirSync(join(dir, '.state'));
    calls = [];
    events = [];
    mode = 'merge';
    branch = undefined;
    tickets = { 'QA-3': { key: 'QA-3', state: 'open' }, 'QA-4': { key: 'QA-4', state: 'verified' }, 'QA-5': { key: 'QA-5', state: 'reopened' } };
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test('no repository yet: nothing happens', async () => {
    await watch().tick();
    assert.deepEqual(calls, []);
  });

  test('merge mode: a new "fixes" commit asks for re-verification of open tickets only', async () => {
    git('init', '-q');
    commit('fixes QA-3 before the watch started');
    const w = watch();
    await w.tick(); // starts from the current HEAD
    assert.deepEqual(calls, []);
    commit('Fix overlap boundary, fixes QA-3 and QA-4');
    commit('Resolves QA-5');
    await w.tick();
    assert.deepEqual(calls.map((c) => [c.key, c.state]), [['QA-3', 'fix-ready'], ['QA-5', 'fix-ready']]);
    assert.match(calls[0].note, /commit [0-9a-f]{7} "Fix overlap boundary, fixes QA-3 and QA-4"/);
    assert.ok(events.every((e) => e.kind === 'fix_detected' && !e.held));
    await w.tick();
    assert.equal(calls.length, 2, 'the same commits are not processed twice');
  });

  test('reverify.branch: a "fixes" commit on a feature branch waits until it reaches that branch', async () => {
    git('init', '-q', '-b', 'main');
    commit('base');
    branch = 'main';
    const w = watch();
    await w.tick();
    git('switch', '-q', '-c', 'feature');
    commit('wip, fixes QA-3');
    await w.tick();
    assert.deepEqual(calls, [], 'not on main yet');
    git('switch', '-q', 'main');
    git('merge', '-q', '--ff-only', 'feature');
    await w.tick();
    assert.deepEqual(calls.map((c) => c.key), ['QA-3']);
  });

  test('hub unreachable: the commits are tried again on the next tick, not skipped', async () => {
    git('init', '-q');
    commit('base');
    let down = true;
    const w = createFixWatch({
      inst: { root: dir, state: (f) => join(dir, '.state', f) },
      api: { get: async (p) => {
        if (down) throw Object.assign(new Error('GET → 503'), { status: 503 });
        return tickets[decodeURIComponent(p.split('/').pop())] ?? null;
      } },
      tracker: { id: 'builtin' }, reverify: () => ({ on: 'merge' }), setTicketState: async (a) => calls.push(a), emit: () => {}, log: () => {},
    });
    await w.tick();
    commit('fixes QA-3');
    await assert.rejects(w.tick());
    down = false;
    await w.tick();
    assert.deepEqual(calls.map((c) => c.key), ['QA-3']);
  });

  test('deploy mode: fixes are held until "qa-hub deployed"', async () => {
    mode = 'deploy';
    git('init', '-q');
    commit('base');
    const w = watch();
    await w.tick();
    commit('fixes QA-3');
    await w.tick();
    assert.deepEqual(calls, []);
    assert.equal(events[0].held, true);
    assert.deepEqual((await w.pending()).map((p) => p.key), ['QA-3']);
    const released = await w.release('build 42');
    assert.deepEqual(released.map((p) => p.key), ['QA-3']);
    assert.match(calls[0].note, /^Deployed: build 42\. Fix: commit/);
    assert.deepEqual(await w.pending(), []);
  });

  test('off: nothing is watched', async () => {
    mode = 'off';
    git('init', '-q');
    commit('base');
    const w = watch();
    await w.tick();
    commit('fixes QA-3');
    await w.tick();
    assert.deepEqual(calls, []);
  });

  test('github: issues closed as completed since the last check; "not planned" is skipped', async () => {
    tickets['gh-12'] = { key: 'gh-12', state: 'open' };
    tickets['gh-13'] = { key: 'gh-13', state: 'open' };
    tickets['gh-14'] = { key: 'gh-14', state: 'closed' }; // closed from qa-hub itself
    let since = null;
    const tracker = {
      id: 'github',
      closedSince: async (iso) => {
        since = iso;
        return [
          { key: 'gh-12', number: 12, stateReason: 'COMPLETED' },
          { key: 'gh-13', number: 13, stateReason: 'NOT_PLANNED' },
          { key: 'gh-14', number: 14, stateReason: 'COMPLETED' },
        ];
      },
    };
    const w = watch(tracker);
    await w.tick();
    assert.equal(since, null, 'the first check only records the time');
    await w.tick();
    assert.ok(since);
    assert.deepEqual(calls.map((c) => c.key), ['gh-12']);
    assert.match(calls[0].note, /issue #12 closed/);
  });
});
