// Fix → re-verify without a manual step: `qa-hub serve` watches for fixes and asks the reporter to re-check.
//
//   builtin tracker  commits in the project repository that say "fixes QA-3" (also fix/fixed/close(s|d)/resolve(s|d))
//   github tracker   qa issues closed as completed (e.g. by a merged PR with "Fixes #12"), via the gh CLI
//
// config.reverify = { on: 'merge' | 'deploy' | 'off', interval: '1m', branch?: 'main' }
//   branch  the commits to watch (default: whatever is checked out). Set it to the branch the test target is built
//           from, so a "fixes QA-3" on a feature branch does not ask the tester before the fix is there.
//   merge   the test target follows the code (dev server, auto-deployed staging): ask right away
//   deploy  hold detected fixes until the developer's agent runs `qa-hub deployed`
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { run } from './util.js';

const KEYWORD = /\b(?:fix(?:e[sd])?|close[sd]?|resolve[sd]?)\b:?\s+((?:QA-\d+)(?:\s*(?:,|and|&)\s*QA-\d+)*)/gi;

/** Ticket keys a commit message says it fixes. */
export function fixKeys(text) {
  const keys = [];
  for (const m of String(text ?? '').matchAll(KEYWORD)) for (const k of m[1].match(/QA-\d+/gi)) keys.push(k.toUpperCase());
  return [...new Set(keys)];
}

/** `git log --format=%H%x1f%s%x1f%b%x1e` → [{sha, subject, body}] (oldest first) */
export function parseLog(out) {
  return String(out ?? '').split('\x1e').map((r) => r.trim()).filter(Boolean)
    .map((r) => {
      const [sha, subject = '', body = ''] = r.split('\x1f');
      return { sha: sha.trim(), subject: subject.trim(), body: body.trim() };
    })
    .reverse();
}

export function createFixWatch({ inst, api, tracker, reverify, setTicketState, emit, log }) {
  const file = inst.state('fix-watch.json');
  let st = null;
  const load = async () => (st ??= existsSync(file) ? JSON.parse(await readFile(file, 'utf8')) : { head: null, githubSince: null, pending: [] });
  const save = () => writeFile(file, JSON.stringify(st, null, 2));
  const git = (args) => run('git', args, { cwd: inst.root });

  /** Open tickets only: something already fixed, verified or closed is not asked again. */
  async function isOpen(key) {
    const t = await api.get(`/api/tickets/${encodeURIComponent(key)}`).catch((e) => {
      if (e.status === 404) return null; // no such ticket
      throw e; // hub unreachable: retry later instead of skipping the fix
    });
    return t?.key && ['open', 'reopened'].includes(t.state);
  }

  async function found(key, source) {
    if (!(await isOpen(key))) return;
    if (st.pending.some((p) => p.key === key)) return;
    const held = reverify().on === 'deploy';
    emit({ kind: 'fix_detected', key, source, held });
    log(`fix detected: ${key} (${source})${held ? ' — held until "qa-hub deployed"' : ''}`);
    if (held) st.pending.push({ key, source, at: new Date().toISOString() });
    else await setTicketState({ key, state: 'fix-ready', note: `Fix detected by qa-hub: ${source}` });
  }

  async function fromCommits() {
    let head;
    try {
      head = (await git(['rev-parse', '--verify', `${reverify().branch || 'HEAD'}^{commit}`])).trim();
    } catch {
      return; // not a git repository (yet) or no commits
    }
    if (!st.head) {
      st.head = head; // start from now: old commits are not news
      return;
    }
    if (head === st.head) return;
    let out = '';
    try {
      out = await git(['log', '--format=%H%x1f%s%x1f%b%x1e', `${st.head}..${head}`]);
    } catch {
      /* history rewritten: just move on */
    }
    // move the mark only after every fix was handled: if the hub is unreachable, the next tick tries the same range
    for (const c of parseLog(out)) {
      for (const key of fixKeys(`${c.subject}\n${c.body}`)) await found(key, `commit ${c.sha.slice(0, 7)} "${c.subject.slice(0, 80)}"`);
    }
    st.head = head;
  }

  async function fromGithub() {
    const now = new Date().toISOString();
    if (!st.githubSince) {
      st.githubSince = now;
      return;
    }
    const closed = await tracker.closedSince(st.githubSince).catch((e) => (log('fix watch: gh failed:', e.message), null));
    if (!closed) return;
    st.githubSince = now;
    for (const i of closed) {
      if (i.stateReason && i.stateReason !== 'COMPLETED') continue; // "not planned" is not a fix
      await found(i.key, `issue #${i.number} closed${i.closedBy ? ` by ${i.closedBy}` : ''}`);
    }
  }

  async function tick() {
    if (reverify().on === 'off') return;
    await load();
    if (tracker.id === 'github') await fromGithub();
    else await fromCommits();
    await save();
  }

  /** `qa-hub deployed`: ask the reporters of every held fix to re-check. */
  async function release(note) {
    await load();
    const list = st.pending.splice(0);
    for (const p of list) {
      if (await isOpen(p.key)) await setTicketState({ key: p.key, state: 'fix-ready', note: `${note ? `Deployed: ${note}. ` : 'Deployed. '}Fix: ${p.source}` });
    }
    await save();
    return list;
  }

  async function pending() {
    await load();
    return st.pending;
  }

  return { tick, release, pending };
}
