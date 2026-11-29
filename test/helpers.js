// Shared helpers for the unit tests (node:test, no dependencies).
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { HARNESS } from '../runtime/lib/util.js';

export { HARNESS };

/**
 * Copy examples/huddle (without local state) to a temp folder. Its local state goes to <root>/.state (config.stateDir),
 * not to this machine's state home. Returns { root, dir, state, cleanup }.
 */
export function huddleCopy() {
  const root = mkdtempSync(join(tmpdir(), 'qa-hub-test-'));
  cpSync(join(HARNESS, 'examples', 'huddle'), root, {
    recursive: true,
    filter: (src) => !src.includes(`${sep}.qa-hub${sep}state`) && !src.includes(`${sep}node_modules`),
  });
  const dir = join(root, '.qa-hub');
  const state = join(root, '.state');
  const cfgFile = join(dir, 'qa-hub.config.json');
  writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(readFileSync(cfgFile, 'utf8')), stateDir: state }, null, 2));
  return { root, dir, state, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}
