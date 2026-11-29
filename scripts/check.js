// Syntax check of every JS file in the harness (no test framework needed).
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const roots = ['runtime', 'worker/src', 'hub', 'scripts', 'test'];
const files = [];
const walk = (d) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (p.endsWith('.js')) files.push(p);
  }
};
roots.forEach(walk);
let failed = 0;
for (const f of files) {
  try {
    execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
  } catch (e) {
    failed++;
    console.log(`✘ ${f}\n${e.stderr}`);
  }
}
console.log(failed ? `${failed} file(s) failed` : `✔ ${files.length} files ok`);
process.exit(failed ? 1 : 0);
