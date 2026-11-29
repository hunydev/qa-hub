// Instance = <project>/.qa-hub/  (config, content, local state)
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { setTimeZone } from './time.js';

export const CONFIG_FILE = 'qa-hub.config.json';

/** Find the .qa-hub directory: --instance, $QA_HUB_INSTANCE, or walk up from cwd. */
export function findInstanceDir(explicit) {
  const given = explicit ?? process.env.QA_HUB_INSTANCE;
  if (given) {
    const d = resolve(given);
    if (existsSync(join(d, CONFIG_FILE))) return d;
    if (existsSync(join(d, '.qa-hub', CONFIG_FILE))) return join(d, '.qa-hub');
    throw new Error(`No ${CONFIG_FILE} in ${d}`);
  }
  let d = process.cwd();
  for (;;) {
    if (existsSync(join(d, '.qa-hub', CONFIG_FILE))) return join(d, '.qa-hub');
    const up = dirname(d);
    if (up === d) throw new Error('No .qa-hub/ found. Run "qa-hub init" in your project, or pass --instance <dir>.');
    d = up;
  }
}

export async function loadInstance(explicit) {
  const dir = findInstanceDir(explicit);
  const config = JSON.parse(await readFile(join(dir, CONFIG_FILE), 'utf8'));
  setTimeZone(config.timezone); // display zone for logs, decisions, reports (default: this machine's)
  const stateDir = join(dir, 'state');
  await mkdir(stateDir, { recursive: true });
  const secretsFile = join(stateDir, 'secrets.json');
  const secrets = existsSync(secretsFile) ? JSON.parse(await readFile(secretsFile, 'utf8')) : {};
  return {
    dir,
    root: dirname(dir), // project root (the code the agents read)
    config,
    secrets,
    stateDir,
    state: (...p) => join(stateDir, ...p),
    path: (p) => resolve(dir, p),
    async saveSecrets(next) {
      Object.assign(secrets, next);
      await writeFile(secretsFile, JSON.stringify(secrets, null, 2));
    },
  };
}

export const SEVERITIES = { 'severity:high': 'high', 'severity:medium': 'medium', 'severity:low': 'low' };
