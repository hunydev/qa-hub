import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fmtClock } from './time.js';

/** Harness root (this repository) */
export const HARNESS = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const log = (...a) => console.error(fmtClock(), ...a);

/** Run a command and resolve with its stdout (with `{ stderr: true }`: stdout + stderr, for CLIs that print status to stderr). */
export function run(cmd, args, { input, cwd, env, stderr = false } = {}) {
  const [file, pre] = resolveCommand(cmd);
  return new Promise((resolve, reject) => {
    const child = spawn(file, [...pre, ...args], { cwd, env: env ?? process.env, windowsHide: true });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(stderr ? `${out}\n${err}` : out);
      else reject(new Error(`${cmd} ${args.slice(0, 2).join(' ')} failed (${code}): ${(err || out).trim().slice(0, 800)}`));
    });
    child.stdin.on('error', () => {}); // the process may exit before reading (EPIPE); its exit code tells what happened
    child.stdin.end(input ?? '');
  });
}

/**
 * Resolve a command for spawn() without a shell.
 * On Windows, npm-installed CLIs are .cmd shims that Node cannot spawn directly; we run their JS entry with node instead.
 * Returns [file, prefixArgs].
 */
export function resolveCommand(cmd) {
  if (process.platform !== 'win32' || /[\\/]/.test(cmd) && existsSync(cmd) && !/\.(cmd|bat)$/i.test(cmd)) return [cmd, []];
  const candidates = /[\\/]/.test(cmd) ? [cmd] : (process.env.PATH ?? '').split(delimiter).flatMap((d) => [
    join(d, `${cmd}.exe`), join(d, `${cmd}.cmd`), join(d, cmd),
  ]);
  for (const c of candidates) {
    if (!existsSync(c)) continue;
    if (/\.exe$/i.test(c)) return [c, []];
    if (/\.(cmd|bat)$/i.test(c)) {
      const text = readFileSync(c, 'utf8');
      const m = text.match(/"%(?:dp0|~dp0)%\\([^"]+?\.(?:js|mjs|cjs))"/i);
      if (m) {
        const js = join(dirname(c), m[1]);
        if (existsSync(js)) return [process.execPath, [js]];
      }
    }
  }
  return [cmd, []];
}

/**
 * Kill a child process that runs longer than ms and reject with an error marked `timedOut`.
 * Returns a function to call when the child ends normally.
 */
export function deadline(child, ms, label, reject) {
  if (!ms) return () => {};
  const t = setTimeout(() => {
    child.kill();
    const err = new Error(`${label} took longer than ${Math.round(ms / 1000)}s and was stopped`);
    err.timedOut = true;
    reject(err);
  }, ms);
  return () => clearTimeout(t);
}

/** Minimal argv parser: positional args + --flag / --key value / --key=value */
export function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) {
      args._.push(a);
      continue;
    }
    const [k, v] = a.slice(2).split(/=(.*)/s);
    if (v !== undefined) args[k] = v;
    else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) args[k] = argv[++i];
    else args[k] = true;
  }
  return args;
}

/** "15m" / "4h" / "30s" → milliseconds */
export function duration(s, fallbackMs) {
  const m = String(s ?? '').match(/^(\d+)\s*(s|m|h|d)$/);
  if (!m) return fallbackMs;
  return Number(m[1]) * { s: 1e3, m: 6e4, h: 3.6e6, d: 8.64e7 }[m[2]];
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// no 0/o, 1/l/i: easy to read out loud and type (same alphabet as the Worker's invite codes)
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
/** e.g. "7kq2-m9xp-4hta": `groups` × 4 characters, ~5 bits each */
export function readableCode(groups = 3) {
  const bytes = randomBytes(groups * 4);
  const chars = [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join('');
  return chars.match(/.{4}/g).join('-');
}

/** Codes made by qa-hub before 0.1.10 ended in 6 hex characters (24 bits): guessable without rate limits. */
export const weakAccessCode = (code) => /-[0-9a-f]{6}$/.test(String(code ?? '')) || String(code ?? '').replace(/[^a-z0-9]/gi, '').length < 12;
