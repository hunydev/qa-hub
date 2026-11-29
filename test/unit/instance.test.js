// Where an instance keeps its local state, and the one-time move out of the project (versions before 0.1.12).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { stateHome, stateDirFor, migrateState } from '../../runtime/lib/instance.js';
import { denyRules, permissionPath } from '../../runtime/lib/guard.js';

test('state home per platform, and the override', () => {
  assert.equal(stateHome({ LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' }, 'win32', 'C:\\Users\\a'), join('C:\\Users\\a\\AppData\\Local', 'qa-hub'));
  assert.equal(stateHome({}, 'darwin', '/Users/a'), join('/Users/a', 'Library', 'Application Support', 'qa-hub'));
  assert.equal(stateHome({}, 'linux', '/home/a'), join('/home/a', '.local', 'state', 'qa-hub'));
  assert.equal(stateHome({ XDG_STATE_HOME: '/x' }, 'linux', '/home/a'), join('/x', 'qa-hub'));
  assert.equal(stateHome({ QA_HUB_STATE_HOME: '/y' }, 'linux', '/home/a'), resolve('/y'));
});

test('each instance gets its own folder outside the project; config.stateDir overrides', () => {
  const env = { QA_HUB_STATE_HOME: join(tmpdir(), 'qa-hub-home') };
  const a = stateDirFor(join(tmpdir(), 'My Shop', '.qa-hub'), {}, env);
  const b = stateDirFor(join(tmpdir(), 'other', 'My Shop', '.qa-hub'), {}, env);
  assert.match(a, /my-shop-[0-9a-f]{10}$/);
  assert.notEqual(a, b, 'same folder name, different project');
  assert.equal(stateDirFor(join(tmpdir(), 'My Shop', '.qa-hub'), {}, env), a, 'stable');
  assert.equal(stateDirFor('/p/.qa-hub', { stateDir: 'state' }, env), resolve('/p/.qa-hub', 'state'));
});

test('old .qa-hub/state/ is moved once, and the Worker config is re-pointed', async () => {
  const root = mkdtempSync(join(tmpdir(), 'qa-hub-mig-'));
  try {
    const legacy = join(root, 'proj', '.qa-hub', 'state');
    const next = join(root, 'home', 'proj-1234');
    mkdirSync(join(legacy, 'worker'), { recursive: true });
    writeFileSync(join(legacy, 'secrets.json'), '{"daemonToken":"t"}');
    writeFileSync(join(legacy, 'worker', 'wrangler.jsonc'), JSON.stringify({ main: '../../../../harness/worker/src/index.js', assets: { directory: '../hub-dist' } }));
    assert.equal(await migrateState(legacy, next), next);
    assert.ok(!existsSync(legacy));
    assert.equal(readFileSync(join(next, 'secrets.json'), 'utf8'), '{"daemonToken":"t"}');
    const conf = JSON.parse(readFileSync(join(next, 'worker', 'wrangler.jsonc'), 'utf8'));
    assert.equal(resolve(next, 'worker', conf.main), resolve(root, 'harness', 'worker', 'src', 'index.js'));
    assert.equal(resolve(next, 'worker', conf.assets.directory), join(next, 'hub-dist'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('not moved while a serve started from the old place runs, or when the new place is in use', async () => {
  const root = mkdtempSync(join(tmpdir(), 'qa-hub-mig-'));
  const err = console.error;
  console.error = () => {};
  try {
    const legacy = join(root, 'state');
    mkdirSync(legacy);
    writeFileSync(join(legacy, 'control.json'), JSON.stringify({ pid: process.pid }));
    assert.equal(await migrateState(legacy, join(root, 'new')), legacy, 'serve (this process) still uses it');
    writeFileSync(join(legacy, 'control.json'), JSON.stringify({ pid: 999999999 }));
    mkdirSync(join(root, 'used'));
    writeFileSync(join(root, 'used', 'secrets.json'), '{}');
    assert.equal(await migrateState(legacy, join(root, 'used')), join(root, 'used'));
    assert.ok(existsSync(legacy), 'the old folder is left for the user to delete');
  } finally {
    console.error = err;
    rmSync(root, { recursive: true, force: true });
  }
});

test('Claude permission paths: relative inside the project, //absolute outside', () => {
  const root = resolve('/work/shop');
  assert.equal(permissionPath(root, join(root, '.qa-hub', 'state')), './.qa-hub/state');
  const out = permissionPath(root, resolve('/home/a/.local/state/qa-hub/shop-1'));
  assert.match(out, /^\/\/([a-z]\/)?home\/a\/\.local\/state\/qa-hub\/shop-1$/i);
  if (process.platform === 'win32') assert.equal(permissionPath('C:\\p', 'D:\\S\\x'), '//d/S/x');
  assert.deepEqual(denyRules(root, join(root, 's')), ['./s/secrets.json', './s/**/secrets.json', './s/control.json', './s/worker/**']);
});
