import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs, duration, resolveCommand, run } from '../../runtime/lib/util.js';

test('parseArgs: positionals, flags, values, = form', () => {
  assert.deepEqual(parseArgs(['answer', 'q-1', '--decision', 'bug', '--note=a=b', '--force', '--k', '5']),
    { _: ['answer', 'q-1'], decision: 'bug', note: 'a=b', force: true, k: '5' });
  assert.deepEqual(parseArgs(['--dry-run', '--x', '--y', 'v']), { _: [], 'dry-run': true, x: true, y: 'v' });
});

test('duration parses s/m/h/d and falls back', () => {
  assert.equal(duration('30s'), 30e3);
  assert.equal(duration('15m'), 9e5);
  assert.equal(duration('4h'), 1.44e7);
  assert.equal(duration('1d'), 8.64e7);
  assert.equal(duration('soon', 42), 42);
  assert.equal(duration(undefined, 7), 7);
});

test('run resolves stdout, and stdout + stderr on request', async () => {
  const script = 'process.stdout.write("out"); process.stderr.write("err")';
  assert.equal(await run(process.execPath, ['-e', script]), 'out');
  assert.match(await run(process.execPath, ['-e', script], { stderr: true }), /out[\s\S]*err/);
  await assert.rejects(run(process.execPath, ['-e', 'process.exit(3)']), /failed \(3\)/);
});

test('resolveCommand runs an npm .cmd shim through node on Windows', { skip: process.platform !== 'win32' }, () => {
  const d = mkdtempSync(join(tmpdir(), 'qa-hub-shim-'));
  try {
    writeFileSync(join(d, 'tool.js'), '');
    writeFileSync(join(d, 'tool.cmd'), '@ECHO off\r\nSET dp0=%~dp0\r\n"%_prog%" "%dp0%\\tool.js" %*\r\n');
    assert.deepEqual(resolveCommand(join(d, 'tool.cmd')), [process.execPath, [join(d, 'tool.js')]]);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test('resolveCommand leaves plain commands alone elsewhere', { skip: process.platform === 'win32' }, () => {
  assert.deepEqual(resolveCommand('claude'), ['claude', []]);
});

test('readable codes: groups of 4 from an alphabet without look-alikes; old short codes are flagged', async () => {
  const { readableCode, weakAccessCode } = await import('../../runtime/lib/util.js');
  const c = readableCode(3);
  assert.match(c, /^[a-hj-km-np-z2-9]{4}-[a-hj-km-np-z2-9]{4}-[a-hj-km-np-z2-9]{4}$/);
  assert.notEqual(readableCode(3), c);
  assert.equal(weakAccessCode('huddle-2d7f4e'), true, 'qa-hub < 0.1.10: 6 hex characters');
  assert.equal(weakAccessCode(`huddle-${c}`), false);
  assert.equal(weakAccessCode('short'), true);
});
