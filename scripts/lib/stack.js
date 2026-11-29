// A throwaway QA stack on this machine: a copy of examples/huddle, a local Worker (wrangler dev), `qa-hub serve`,
// and helpers to play testers over the relay. Used by scripts/e2e.js (fake model) and scripts/eval.js (real models).
import { spawn } from 'node:child_process';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { HARNESS, run, sleep } from '../../runtime/lib/util.js';
import { stateDirFor } from '../../runtime/lib/instance.js';

export const CLI = join(HARNESS, 'runtime', 'cli.js');
export const FAKE_CLAUDE = join(HARNESS, 'test', 'fixtures', process.platform === 'win32' ? 'fake-claude.cmd' : 'fake-claude.js');
const DETACH = process.platform !== 'win32'; // own process group, so wrangler → workerd can be stopped together

export async function until(what, fn, ms = 60000) {
  const end = Date.now() + ms;
  for (;;) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {
      /* not yet */
    }
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(300);
  }
}

async function stopTree(p) {
  if (p.exitCode !== null || p.signalCode !== null) return;
  if (process.platform === 'win32') spawn('taskkill', ['/PID', String(p.pid), '/T', '/F']);
  else {
    const kill = (sig) => {
      try {
        process.kill(-p.pid, sig);
      } catch {
        /* already gone */
      }
    };
    kill('SIGTERM');
    await Promise.race([new Promise((r) => p.once('exit', r)), sleep(3000)]);
    kill('SIGKILL');
  }
  p.stdout?.destroy();
  p.stderr?.destroy();
  p.unref();
}

/**
 * @param {object} o
 * @param {number} [o.port=8799]       Worker port (the control API uses port + 1)
 * @param {string} [o.wrangler]        command that runs wrangler (default "npx -y wrangler@4")
 * @param {boolean} [o.externalWorker] do not start wrangler: print how to start it and wait (e.g. wrangler in WSL on Windows ARM64)
 * @param {object} [o.subsession]      config.subsession (default: the fake model)
 * @param {string} [o.work]            folder for the copy (default: a new temp folder)
 * @param {(m:string)=>void} [o.log]
 */
export async function startStack(o = {}) {
  const port = Number(o.port ?? 8799);
  const api = `http://127.0.0.1:${port}`;
  const log = o.log ?? (() => {});
  const work = o.work ?? mkdtempSync(join(tmpdir(), 'qa-hub-stack-'));
  mkdirSync(work, { recursive: true });
  const root = join(work, 'huddle');
  const dir = join(root, '.qa-hub');
  const persist = join(work, 'wrangler-state');
  const procs = [];
  const logs = { wrangler: '', serve: '' };
  const wranglerCmd = o.wrangler ?? process.env.WRANGLER ?? 'npx -y wrangler@4';
  const qa = (...args) => run(process.execPath, [CLI, ...args], { cwd: root });
  const startProc = (name, child) => {
    procs.push(child);
    child.stdout.on('data', (d) => (logs[name] += d));
    child.stderr.on('data', (d) => (logs[name] += d));
    return child;
  };
  const wrangler = (args) =>
    startProc('wrangler', spawn(`${wranglerCmd} ${args}`, { cwd: workerDir, shell: true, detached: DETACH, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } }));

  rmSync(root, { recursive: true, force: true });
  cpSync(join(HARNESS, 'examples', 'huddle'), root, { recursive: true, filter: (s) => !s.includes(`${sep}.qa-hub${sep}state`) });
  // local state goes to a folder of this run, not the user's own state home (inherited by qa-hub and serve)
  process.env.QA_HUB_STATE_HOME = join(work, 'state-home');
  const state = stateDirFor(dir);
  const workerDir = join(state, 'worker');
  if (process.platform !== 'win32') chmodSync(join(HARNESS, 'test', 'fixtures', 'fake-claude.js'), 0o755);
  const cfgFile = join(dir, 'qa-hub.config.json');
  const cfg = JSON.parse(readFileSync(cfgFile, 'utf8'));
  cfg.hub.apiBase = api;
  cfg.tracker = { type: 'builtin' };
  cfg.subsession = o.subsession ?? { runner: 'claude', command: FAKE_CLAUDE, maxConcurrent: 2 };
  cfg.local = { controlPort: port + 1 };
  cfg.reverify = { on: 'merge', interval: '2s' }; // the fix watch reacts quickly in tests
  writeFileSync(cfgFile, JSON.stringify(cfg, null, 2));

  // --origins: a hub site on another origin (GitHub Pages), for the CORS checks
  await qa('infra', 'config', '--d1', '00000000-0000-4000-8000-000000000000', '--kv', '0'.repeat(32), '--assets', '--origins', 'http://hub.example.test');
  await qa('infra', 'secrets');
  await qa('hub', 'build');
  const secrets = JSON.parse(readFileSync(join(state, 'secrets.json'), 'utf8'));
  const bulk = JSON.parse(readFileSync(join(workerDir, 'secrets.json'), 'utf8'));
  writeFileSync(join(workerDir, '.dev.vars'), Object.entries(bulk).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join('\n'));
  copyFileSync(join(HARNESS, 'worker', 'schema.sql'), join(workerDir, 'schema.sql'));

  const daemonOk = async () => (await fetch(`${api}/api/admin/overview`, { headers: { authorization: `Bearer ${secrets.daemonToken}` } })).ok;
  if (o.externalWorker) {
    log(`start the Worker yourself, in ${workerDir}:\n` +
      `  wrangler d1 execute qa-hub-huddle --local --file schema.sql --config wrangler.jsonc --persist-to <state dir>\n` +
      `  wrangler dev --config wrangler.jsonc --ip 0.0.0.0 --port ${port} --persist-to <state dir>\n` +
      '(the state dir must be on a local Linux/macOS/Windows file system, not /mnt/c) — waiting for it…');
    await until('the external Worker (with this run\'s secrets)', daemonOk, 10 * 60000);
  } else {
    const d1 = wrangler(`d1 execute qa-hub-huddle --local --file schema.sql --config wrangler.jsonc --persist-to "${persist}"`);
    const code = await new Promise((r) => d1.on('close', r));
    if (code !== 0) throw new Error(`d1 execute failed:\n${logs.wrangler}`);
    wrangler(`dev --config wrangler.jsonc --ip ${o.ip ?? '127.0.0.1'} --port ${port} --persist-to "${persist}"`);
    await until('wrangler dev', async () => (await fetch(`${api}/api/health`)).ok && daemonOk(), 180000).catch((e) => {
      throw new Error(`${e.message}\n${logs.wrangler.slice(-3000)}`);
    });
  }
  await qa('publish');
  const as = (role) => (role === 'daemon' ? { authorization: `Bearer ${secrets.daemonToken}` } : role === 'tester' ? { 'x-access-code': secrets.accessCode } : {});
  const get = async (path, role = 'daemon') => {
    const r = await fetch(api + path, { headers: as(role) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  let serveProc;
  async function startServe() {
    const before = (logs.serve.match(/relay connected/g) ?? []).length;
    serveProc = startProc('serve', spawn(process.execPath, [CLI, 'serve'], { cwd: root, detached: DETACH }));
    await until('serve to reach the relay', () => (logs.serve.match(/relay connected/g) ?? []).length > before, 30000).catch((e) => {
      throw new Error(`${e.message}\n${logs.serve}`);
    });
  }
  async function stopServe() {
    await stopTree(serveProc);
    await until('the relay to see the runtime offline', async () => (await get('/api/status')).body?.daemonOnline === false, 30000);
  }
  await startServe();

  const upload = async (body, type, role = 'tester') => fetch(`${api}/api/shots`, { method: 'POST', headers: { ...as(role), 'content-type': type }, body });

  /** A tester connected to the relay. */
  function tester(name, clientId, code = secrets.accessCode) {
    const ws = new WebSocket(`${api.replace('http', 'ws')}/ws`);
    const replies = [];
    const timeline = []; // statuses with arrival time (load test)
    const statuses = [];
    const ready = new Promise((resolve, reject) => {
      ws.onmessage = (ev) => {
        if (ev.data === 'pong') return;
        const m = JSON.parse(ev.data);
        if (m.type === 'welcome') resolve(m);
        if (m.type === 'reply') replies.push({ ...m, at: Date.now() });
        if (m.type === 'status') statuses.push(m.state), timeline.push({ state: m.state, at: Date.now() });
      };
      ws.onclose = (ev) => reject(new Error(`closed ${ev.code}`));
      ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', code, name, clientId }));
    });
    const closed = new Promise((r) => ws.addEventListener('close', (ev) => r(ev.code)));
    return {
      clientId,
      closed,
      ready,
      statuses,
      timeline,
      replies,
      /** Wait for the next reply (after sending a message, if given). Throws on a system reply (failed turn). */
      async next(text, shots = [], ms = 90000, { allowSystem = false } = {}) {
        const seen = replies.length;
        if (text !== undefined) ws.send(JSON.stringify({ type: 'chat', text, shots }));
        await until(`${name}'s reply`, () => replies.length > seen, ms);
        const r = replies[seen];
        if (r.system && !allowSystem) throw new Error(`system reply (turn failed): ${r.text}\n--- serve log ---\n${logs.serve.slice(-3000)}`);
        return allowSystem ? r : r.text;
      },
      close: () => ws.close(),
    };
  }

  async function stop({ keep = false } = {}) {
    await Promise.all(procs.map(stopTree));
    if (!keep && !o.work) rmSync(work, { recursive: true, force: true, maxRetries: 5 });
  }

  return { api, port, work, root, dir, state, workerDir, secrets, logs, qa, as, get, upload, tester, stop, startServe, stopServe,
    servePid: () => serveProc?.pid, exists: (p) => existsSync(join(dir, p)) };
}
