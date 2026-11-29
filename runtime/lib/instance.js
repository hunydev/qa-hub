// Instance = <project>/.qa-hub/  (config and content, committed with the project)
// Local state (secrets, sessions, captures, generated files) lives outside the project, in a per-user folder,
// so the sub-sessions, which read the project, never see it. See stateDirFor().
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { cp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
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

/** Folder that holds the state of every instance on this machine. $QA_HUB_STATE_HOME overrides it. */
export function stateHome(env = process.env, platform = process.platform, home = homedir()) {
  if (env.QA_HUB_STATE_HOME) return resolve(env.QA_HUB_STATE_HOME);
  if (platform === 'win32') return join(env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'qa-hub');
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'qa-hub');
  return join(env.XDG_STATE_HOME || join(home, '.local', 'state'), 'qa-hub');
}

/**
 * State folder of one instance: <state home>/<project folder name>-<hash of the instance path>.
 * config.stateDir (relative to .qa-hub/) puts it somewhere else, e.g. "state" for the old in-project layout.
 */
export function stateDirFor(dir, config = {}, env = process.env, platform = process.platform) {
  if (config.stateDir) return resolve(dir, config.stateDir);
  let real = resolve(dir);
  try {
    real = realpathSync.native(dir);
  } catch {
    /* not created yet */
  }
  const id = createHash('sha256').update(platform === 'win32' ? real.toLowerCase() : real).digest('hex').slice(0, 10);
  const name = basename(dirname(real)).toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'project';
  return join(stateHome(env, platform), `${name}-${id}`);
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

/**
 * Versions before 0.1.12 kept state in .qa-hub/state/. Move it once to the new place.
 * Left alone while a serve started from the old place is still running (it would lose its files).
 */
export async function migrateState(legacy, stateDir) {
  if (legacy === stateDir || !existsSync(legacy)) return stateDir;
  if (existsSync(stateDir) && readdirSync(stateDir).length) {
    console.error(`qa-hub: ${legacy} is left over from an older version; the state in use is ${stateDir}. Delete the old folder when you no longer need it.`);
    return stateDir;
  }
  try {
    const { pid } = JSON.parse(readFileSync(join(legacy, 'control.json'), 'utf8'));
    if (alive(pid)) {
      console.error(`qa-hub: local state is still in ${legacy} because qa-hub serve (pid ${pid}) uses it. Run "qa-hub stop", then any qa-hub command moves it.`);
      return legacy;
    }
  } catch {
    /* no serve */
  }
  await mkdir(dirname(stateDir), { recursive: true });
  await rm(stateDir, { recursive: true, force: true }); // an empty folder from an earlier run
  try {
    await rename(legacy, stateDir);
  } catch {
    await cp(legacy, stateDir, { recursive: true }); // another drive
    await rm(legacy, { recursive: true, force: true });
  }
  // the generated Worker config points at the harness with a relative path: make it relative to the new place
  const wranglerFile = join(stateDir, 'worker', 'wrangler.jsonc');
  if (existsSync(wranglerFile)) {
    try {
      const conf = JSON.parse(readFileSync(wranglerFile, 'utf8'));
      const rel = (p) => relative(join(stateDir, 'worker'), p).replace(/\\/g, '/');
      conf.main = rel(resolve(legacy, 'worker', conf.main));
      if (conf.assets?.directory) conf.assets.directory = rel(join(stateDir, 'hub-dist'));
      writeFileSync(wranglerFile, JSON.stringify(conf, null, 2));
    } catch {
      /* hand-edited: "qa-hub infra config" writes it again */
    }
  }
  console.error(`qa-hub: moved local state out of the project: ${legacy} → ${stateDir}`);
  return stateDir;
}

export async function loadInstance(explicit) {
  const dir = findInstanceDir(explicit);
  const config = JSON.parse(await readFile(join(dir, CONFIG_FILE), 'utf8'));
  setTimeZone(config.timezone); // display zone for logs, decisions, reports (default: this machine's)
  const stateDir = await migrateState(join(dir, 'state'), stateDirFor(dir, config));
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
