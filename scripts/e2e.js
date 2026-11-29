// End-to-end test: a local Worker (wrangler dev) + qa-hub serve + testers over WebSocket + the supervisor CLI.
// The sub-session model is replaced by test/fixtures/fake-claude.js, so no API key is needed.
//
//   node scripts/e2e.js [--wrangler "npx -y wrangler@4"] [--port 8799] [--keep]
//
// Needs a platform where wrangler's local runtime works (Linux, macOS, Windows x64 — on Windows ARM64 use WSL).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { HARNESS, parseArgs, run, sleep } from '../runtime/lib/util.js';

const a = parseArgs(process.argv.slice(2));
const WRANGLER = a.wrangler ?? process.env.WRANGLER ?? 'npx -y wrangler@4';
const PORT = Number(a.port ?? 8799);
const API = `http://127.0.0.1:${PORT}`;
const VERSION = JSON.parse(readFileSync(join(HARNESS, 'package.json'), 'utf8')).version;
const CLI = join(HARNESS, 'runtime', 'cli.js');
const FAKE = join(HARNESS, 'test', 'fixtures', process.platform === 'win32' ? 'fake-claude.cmd' : 'fake-claude.js');

const work = mkdtempSync(join(tmpdir(), 'qa-hub-e2e-'));
const root = join(work, 'huddle');
const dir = join(root, '.qa-hub');
const workerDir = join(dir, 'state', 'worker');
const persist = join(work, 'wrangler-state');
const procs = [];
const logs = { wrangler: '', serve: '' };
let secrets;

const qa = (...args) => run(process.execPath, [CLI, ...args], { cwd: root });
// detached: own process group, so the whole tree (wrangler → workerd) can be stopped at the end
const DETACH = process.platform !== 'win32';
const wrangler = (args) =>
  spawn(`${WRANGLER} ${args}`, { cwd: workerDir, shell: true, detached: DETACH, env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });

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

function startProc(name, child) {
  procs.push(child);
  child.stdout.on('data', (d) => (logs[name] += d));
  child.stderr.on('data', (d) => (logs[name] += d));
  return child;
}
async function until(what, fn, ms = 60000) {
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
const as = (role) => (role === 'daemon' ? { authorization: `Bearer ${secrets.daemonToken}` } : role === 'tester' ? { 'x-access-code': secrets.accessCode } : {});
const get = async (path, role = 'daemon') => {
  const r = await fetch(API + path, { headers: as(role) });
  return { status: r.status, body: await r.json().catch(() => null) };
};

/** A tester connected to the relay. */
function tester(name, clientId) {
  const ws = new WebSocket(`${API.replace('http', 'ws')}/ws`);
  const replies = [];
  const statuses = [];
  let wake = () => {};
  const ready = new Promise((resolve, reject) => {
    ws.onmessage = (ev) => {
      if (ev.data === 'pong') return;
      const m = JSON.parse(ev.data);
      if (m.type === 'welcome') resolve(m);
      if (m.type === 'reply') replies.push(m), wake();
      if (m.type === 'status') statuses.push(m.state);
    };
    ws.onclose = (ev) => reject(new Error(`closed ${ev.code}`));
    ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', code: secrets.accessCode, name, clientId }));
  });
  return {
    ready,
    statuses,
    /** Wait for the next reply (optionally after sending a message). */
    async next(text, shots = [], ms = 60000) {
      const seen = replies.length;
      if (text !== undefined) ws.send(JSON.stringify({ type: 'chat', text, shots }));
      await until(`${name}'s reply`, () => replies.length > seen, ms);
      const r = replies[seen];
      assert.ok(!r.system, `system reply (turn failed): ${r.text}\n--- serve log ---\n${logs.serve.slice(-3000)}`);
      return r.text;
    },
    close: () => ws.close(),
  };
}

// a tiny valid PNG (1×1)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const upload = async (body, type, role = 'tester') =>
  fetch(`${API}/api/shots`, { method: 'POST', headers: { ...as(role), 'content-type': type }, body });

before(async () => {
  cpSync(join(HARNESS, 'examples', 'huddle'), root, { recursive: true, filter: (s) => !s.includes(`${sep}.qa-hub${sep}state`) });
  if (process.platform !== 'win32') chmodSync(FAKE, 0o755);
  const cfgFile = join(dir, 'qa-hub.config.json');
  const cfg = JSON.parse(readFileSync(cfgFile, 'utf8'));
  cfg.hub.apiBase = API;
  cfg.tracker = { type: 'builtin' };
  cfg.subsession = { runner: 'claude', command: FAKE, maxConcurrent: 2 };
  cfg.local = { controlPort: PORT + 1 };
  writeFileSync(cfgFile, JSON.stringify(cfg, null, 2));

  await qa('infra', 'config', '--d1', '00000000-0000-4000-8000-000000000000', '--kv', '0'.repeat(32), '--assets');
  await qa('infra', 'secrets');
  await qa('hub', 'build');
  secrets = JSON.parse(readFileSync(join(dir, 'state', 'secrets.json'), 'utf8'));
  const bulk = JSON.parse(readFileSync(join(workerDir, 'secrets.json'), 'utf8'));
  writeFileSync(join(workerDir, '.dev.vars'), Object.entries(bulk).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join('\n'));

  const schema = join(HARNESS, 'worker', 'schema.sql');
  const d1 = startProc('wrangler', wrangler(`d1 execute qa-hub-huddle --local --file "${schema}" --config wrangler.jsonc --persist-to "${persist}"`));
  const code = await new Promise((r) => d1.on('close', r));
  assert.equal(code, 0, `d1 execute failed:\n${logs.wrangler}`);

  startProc('wrangler', wrangler(`dev --config wrangler.jsonc --ip 127.0.0.1 --port ${PORT} --persist-to "${persist}"`));
  await until('wrangler dev', async () => (await fetch(`${API}/api/health`)).ok, 180000).catch((e) => {
    throw new Error(`${e.message}\n${logs.wrangler.slice(-3000)}`);
  });
  await qa('publish');
  startProc('serve', spawn(process.execPath, [CLI, 'serve'], { cwd: root, detached: DETACH }));
  await until('serve to reach the relay', () => logs.serve.includes('relay connected'), 30000).catch((e) => {
    throw new Error(`${e.message}\n${logs.serve}`);
  });
});

after(async () => {
  await Promise.all(procs.map(stopTree));
  if (a.keep) console.log(`kept ${work}`);
  else rmSync(work, { recursive: true, force: true, maxRetries: 5 });
});

// ---------------- Worker ----------------

test('health reports the harness version; the hub site is served', async () => {
  assert.deepEqual((await get('/api/health', 'none')).body, { ok: true, version: VERSION });
  const r = await fetch(`${API}/`);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /<html/i);
});

test('API access is checked by role', async () => {
  assert.equal((await get('/api/hub', 'none')).status, 401);
  const hub = await get('/api/hub', 'tester');
  assert.equal(hub.status, 200);
  assert.equal(hub.body.service.name, 'Huddle');
  assert.equal(hub.body.timezone, 'Asia/Seoul', 'the display time zone is published to the hub');
  const asTesterPost = await fetch(`${API}/api/tickets`, { method: 'POST', headers: { ...as('tester'), 'content-type': 'application/json' }, body: '{"title":"x","reporter":"x"}' });
  assert.equal(asTesterPost.status, 403);
  assert.equal((await get('/api/questions', 'tester')).status, 403);
});

test('image upload: type and size limits, served with its type', async () => {
  assert.equal((await upload('hello', 'text/plain')).status, 415);
  assert.equal((await upload(PNG, 'image/png', 'none')).status, 401);
  assert.equal((await upload(Buffer.alloc(4 * 1024 * 1024 + 1), 'image/png')).status, 413);
  const r = await upload(PNG, 'image/png');
  assert.equal(r.status, 201);
  const { key } = await r.json();
  const img = await fetch(`${API}/shots/${key}`);
  assert.equal(img.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await img.arrayBuffer()), PNG);
});

test('a tester with a wrong access code is disconnected', async () => {
  const ws = new WebSocket(`${API.replace('http', 'ws')}/ws`);
  const code = await new Promise((resolve) => {
    ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', code: 'wrong', name: 'x', clientId: 'sim-wrong-0001' }));
    ws.onclose = (ev) => resolve(ev.code);
  });
  assert.equal(code, 4003);
});

// ---------------- the QA loop ----------------

let park;
test('a FAQ question is answered from the knowledge base', async () => {
  const kim = tester('김테스터', 'sim-kim-0001');
  assert.equal((await kim.ready).daemonOnline, true);
  assert.equal(await kim.next('FAQ 예약해 둔 게 다 없어졌어요'), 'FAQ faq');
  assert.ok(kim.statuses.includes('checking_docs'));
  kim.close();
});

test('a question the knowledge base cannot answer is noted as an FAQ candidate', async () => {
  const kim = tester('김테스터', 'sim-kim-0001');
  await kim.ready;
  assert.equal(await kim.next('QUESTION 김테스터인데 회의실 두 개를 동시에 예약할 수 있나요?'), 'ANSWERED gap noted');
  const gaps = await qa('knowledge', 'gaps');
  assert.match(gaps, /1× {2}\(tester\)인데 회의실 두 개를 동시에 예약할 수 있나요\?/);
  assert.match(gaps, /answer: 네, 회의실마다 따로 예약하면 돼요\./);
  kim.close();
});

test('a bug report with an image becomes a ticket with the image and the real reporter', async () => {
  park = tester('박테스터', 'sim-park-0001');
  await park.ready;
  const { key } = await (await upload(PNG, 'image/png')).json();
  const reply = await park.next('BUG 14시 예약이 05시로 보여요', [key]);
  assert.match(reply, /Created QA-1/);
  assert.match(reply, /IMAGES 1/, 'serve should download the image and hand the file to the sub-session');
  assert.ok(existsSync(join(dir, 'state', 'shots', `${key}.png`)), 'image saved with its real extension');
  const t = (await get('/api/tickets/QA-1')).body;
  assert.equal(t.reporter, '박테스터');
  assert.equal(t.severity, 'severity:high');
  assert.equal(t.caseId, 'TC-03');
  assert.match(t.body, new RegExp(`/shots/${key}`));
  assert.ok(park.statuses.includes('filing_ticket'));
});

test('a tool call with missing arguments is refused and files nothing', async () => {
  const reply = await park.next('BADARGS');
  assert.match(reply, /"severity" is required/);
  assert.equal((await get('/api/tickets')).body.length, 1);
});

test('a question goes to the supervisor; the answer resumes the sub-session and is remembered', async () => {
  const choi = tester('최테스터', 'sim-choi-0001');
  await choi.ready;
  const watch = qa('watch', '--once', '--timeout', '1m', '--kinds', 'question');
  assert.match(await choi.next('ASK 토요일 주말 예약이 되는데 의도된 건가요?'), /^Question q-\w+ sent/);
  const event = await watch;
  const id = event.match(/QUESTION (q-\w+) from 최테스터/)?.[1];
  assert.ok(id, event);
  assert.ok(choi.statuses.includes('waiting_supervisor'));

  const resumed = choi.next();
  await qa('answer', id, '--decision', 'undecided', '--note', '주말 규칙은 기획 결정 필요');
  assert.equal(await resumed, 'NEEDS-SPEC QA-2');
  const t = (await get('/api/tickets/QA-2')).body;
  assert.equal(t.needsSpec, 1);
  const q = (await get('/api/questions')).body.find((x) => x.id === id);
  assert.equal(q.status, 'answered');

  const decisions = readFileSync(join(dir, 'knowledge', 'decisions.md'), 'utf8');
  assert.match(decisions, /decision: \*\*undecided\*\*/);
  assert.ok(!decisions.includes('최테스터'), 'no tester names in decisions.md');
  choi.close();
});

test('the same question in other words (alias: 일요일 = 주말) is answered from past decisions', async () => {
  const jung = tester('정테스터', 'sim-jung-0001');
  await jung.ready;
  assert.match(await jung.next('ASK 일요일에도 예약이 되는데 의도된 건가요?'), /^Not sent\. The supervisor already decided/);
  assert.equal((await get('/api/questions?status=open')).body.length, 0);
  jung.close();
});

test('a settled decision is promoted into the spec and published to the hub', async () => {
  const id = (await qa('knowledge', 'decisions')).match(/^(q-\w+) {2}\S+ {2}undecided/m)?.[1];
  assert.ok(id, 'decision listed');
  const out = await qa('knowledge', 'promote', id, '--to', 'spec', '--text', '주말·공휴일 예약 허용 여부는 v0.4에서 정한다');
  assert.match(out, /→ \.qa-hub\/spec\.md/);
  assert.match(out, /qa-hub publish/);
  assert.ok(!readFileSync(join(dir, 'knowledge', 'decisions.md'), 'utf8').includes(id));
  assert.match(readFileSync(join(dir, 'decisions-archive.md'), 'utf8'), new RegExp(`${id}[\\s\\S]*promoted: spec`));
  await qa('publish');
  const hub = (await get('/api/hub', 'tester')).body;
  assert.match(hub.spec, /## QA 중 정한 규칙\n\n- 주말·공휴일 예약 허용 여부는 v0\.4에서 정한다/);
});

test('fix-ready asks the reporter to re-check; their answer verifies the ticket', async () => {
  const asked = park.next();
  await qa('ticket', 'QA-1', 'fix-ready', '--note', 'formatTimeRange uses KST');
  assert.equal(await asked, 'RECHECK QA-1');
  assert.match(await park.next('VERIFY QA-1 이제 14:00으로 보여요'), /QA-1 verified as fixed/);
  const t = (await get('/api/tickets/QA-1')).body;
  assert.equal(t.state, 'verified');
  assert.ok(t.comments.some((c) => c.author === '박테스터'));
});

test('marking a ticket fixed on the developer page asks the reporter to re-check (via serve)', async () => {
  const patch = (headers) => fetch(`${API}/api/tickets/QA-2`, { method: 'PATCH', headers: { ...headers, 'content-type': 'application/json' }, body: '{"state":"fix-ready"}' });
  assert.equal((await patch(as('tester'))).status, 403, 'testers cannot change tickets');
  const choi = tester('최테스터', 'sim-choi-0001');
  await choi.ready;
  const asked = choi.next(undefined, [], 60000);
  assert.equal((await patch({ 'x-admin-code': secrets.adminCode })).status, 200);
  assert.equal(await asked, 'RECHECK QA-2');
  assert.equal((await get('/api/tickets/QA-2')).body.state, 'fix-ready');
  choi.close();
});

test('chat history, status report and doctor', async () => {
  const history = (await get('/api/messages?clientId=sim-park-0001', 'tester')).body;
  assert.ok(history.some((m) => m.role === 'tester') && history.some((m) => m.role === 'agent'));
  const status = await qa('status');
  assert.match(status, /Tickets: 2 \(/);
  assert.match(status, /fix-ready 1/);
  assert.match(status, /verified 1/);
  assert.match(status, /Knowledge gaps: 1 /);
  const doctor = await qa('doctor');
  assert.match(doctor, /All good/);
  assert.match(doctor, new RegExp(`\\(v${VERSION.replace(/\./g, '\\.')}\\)`));
  park.close();
});
