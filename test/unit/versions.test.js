// The version is written in several places; a stale one made `doctor` report the wrong Worker version once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HARNESS } from '../helpers.js';

const read = (p) => readFileSync(join(HARNESS, p), 'utf8');
const version = JSON.parse(read('package.json')).version;

test('plugin manifest matches package.json', () => {
  assert.equal(JSON.parse(read('.claude-plugin/plugin.json')).version, version);
});

test('Worker /api/health reports the package version', () => {
  assert.equal(read('worker/src/index.js').match(/'\/api\/health'\) return json\(\{ ok: true, version: '([^']+)'/)?.[1], version);
});

test('MCP servers report the package version', () => {
  for (const f of ['runtime/mcp/subsession.js', 'runtime/mcp/supervisor.js']) {
    assert.equal(read(f).match(/new Server\(\{ name: '[^']+', version: '([^']+)'/)?.[1], version, f);
  }
});
