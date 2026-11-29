// Shared helpers for the unit tests (node:test, no dependencies).
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { HARNESS } from '../runtime/lib/util.js';

export { HARNESS };

/** Copy examples/huddle (without local state) to a temp folder. Returns { root, dir, cleanup }. */
export function huddleCopy() {
  const root = mkdtempSync(join(tmpdir(), 'qa-hub-test-'));
  cpSync(join(HARNESS, 'examples', 'huddle'), root, {
    recursive: true,
    filter: (src) => !src.includes(`${sep}.qa-hub${sep}state`) && !src.includes(`${sep}node_modules`),
  });
  return { root, dir: join(root, '.qa-hub'), cleanup: () => rmSync(root, { recursive: true, force: true }) };
}
