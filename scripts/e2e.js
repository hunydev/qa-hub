// End-to-end test: a local Worker (wrangler dev) + qa-hub serve + testers over WebSocket + the supervisor CLI.
// The sub-session model is replaced by test/fixtures/fake-claude.js, so no API key is needed.
//
//   node scripts/e2e.js [--wrangler "npx -y wrangler@4"] [--port 8799] [--keep]
//
// Needs a platform where wrangler's local runtime works (Linux, macOS, Windows x64 — on Windows ARM64 use WSL).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HARNESS, parseArgs, sleep } from '../runtime/lib/util.js';
import { startStack, until } from './lib/stack.js';

const a = parseArgs(process.argv.slice(2));
const VERSION = JSON.parse(readFileSync(join(HARNESS, 'package.json'), 'utf8')).version;
let s;
let API;
let dir;
let state; // local state folder of the stack's instance
let secrets;
const qa = (...args) => s.qa(...args);
const as = (role) => s.as(role);
const get = (path, role) => s.get(path, role);
const tester = (...args) => s.tester(...args);
const upload = (body, type, role) => s.upload(body, type, role);

// a tiny valid PNG (1×1)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

before(async () => {
  s = await startStack({ port: a.port, wrangler: a.wrangler });
  ({ api: API, dir, state, secrets } = s);
});

after(async () => {
  await s?.stop({ keep: a.keep });
  if (a.keep && s) console.log(`kept ${s.work}`);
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

test('a hub on another origin (GitHub Pages) passes the CORS preflight, DELETE included; other origins do not', async () => {
  const preflight = (origin) => fetch(`${API}/api/invites/x`, {
    method: 'OPTIONS',
    headers: { origin, 'access-control-request-method': 'DELETE', 'access-control-request-headers': 'x-admin-code' },
  });
  const ok = await preflight('http://hub.example.test');
  assert.equal(ok.status, 204);
  assert.equal(ok.headers.get('access-control-allow-origin'), 'http://hub.example.test');
  assert.match(ok.headers.get('access-control-allow-methods'), /\bDELETE\b/);
  assert.match(ok.headers.get('access-control-allow-headers'), /x-admin-code/);
  assert.equal((await preflight('http://other.example.test')).headers.get('access-control-allow-origin'), null);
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
  assert.ok(existsSync(join(state, 'shots', `${key}.png`)), 'image saved with its real extension');
  const t = (await get('/api/tickets/QA-1')).body;
  assert.equal(t.reporter, '박테스터');
  assert.equal(t.severity, 'severity:high');
  assert.equal(t.caseId, 'TC-03');
  assert.match(t.body, new RegExp(`/shots/${key}`));
  assert.ok(park.statuses.includes('filing_ticket'));
});

test('testers never see another tester\'s clientId or the agent analysis', async () => {
  const status = (await get('/api/status', 'tester')).body;
  assert.ok(status.testersOnline.length > 0);
  assert.ok(status.testersOnline.every((x) => x.name && !('clientId' in x)), 'online list: names only');
  const list = (await get('/api/tickets?me=sim-park-0001', 'tester')).body;
  assert.ok(list.every((x) => !('clientId' in x)));
  assert.equal(list.find((x) => x.key === 'QA-1').mine, true);
  assert.equal((await get('/api/tickets?me=sim-other-0001', 'tester')).body.find((x) => x.key === 'QA-1').mine, false);
  const seen = (await get('/api/tickets/QA-1', 'tester')).body;
  assert.doesNotMatch(seen.body, /qa-hub client=|Agent analysis|에이전트 분석|formatTimeRange/);
  assert.equal((await get('/api/tickets/QA-1')).body.clientId, 'sim-park-0001', 'the developer side still has it');
});

test('a sub-session cannot verify a ticket that is not waiting for a re-check, or someone else\'s', async () => {
  const lee = tester('이테스터', 'sim-lee-0001');
  await lee.ready;
  assert.match(await lee.next('VERIFY QA-1 고쳐졌어요'), /not waiting for a re-check/);
  assert.equal((await get('/api/tickets/QA-1')).body.state, 'open');
  lee.close();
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
  const lee = tester('이테스터', 'sim-lee-0001');
  await lee.ready;
  assert.match(await lee.next('VERIFY QA-1 남의 티켓'), /Only a tester who reported QA-1/, 'fix-ready, but not their ticket');
  lee.close();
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

test('a message sent while the runtime is offline is answered when it comes back', async () => {
  await s.stopServe();
  const kim = tester('김테스터', 'sim-kim-0001');
  await kim.ready;
  const queued = await kim.next('FAQ 예약이 다 없어졌어요', [], 30000, { allowSystem: true });
  assert.equal(queued.system, true);
  assert.equal(queued.code, 'queued');
  const answered = kim.next(undefined, [], 90000);
  await s.startServe();
  assert.equal(await answered, 'FAQ faq');
  kim.close();
});

test('usage is published to the developer page and shown by the CLI', async () => {
  const m = await until('metrics on the overview', async () => {
    const o = (await get('/api/admin/overview')).body;
    return o.metrics?.turns >= 8 ? o.metrics : null;
  }, 30000);
  assert.ok(m.testers.some((x) => x.name === '박테스터' && x.turns >= 2));
  assert.equal(m.maxConcurrent, 2);
  const usage = JSON.parse(await qa('usage', '--json'));
  assert.ok(usage.today.turns >= 8);
  assert.match(await qa('status'), /Sub-sessions today: \d+ turns/);
});

test('a tester over the daily budget is told so and the supervisor is alerted once', async () => {
  const cfgFile = join(dir, 'qa-hub.config.json');
  const original = readFileSync(cfgFile, 'utf8');
  const cfg = JSON.parse(original);
  cfg.subsession.budget = { perTesterDailyTurns: 1 };
  writeFileSync(cfgFile, JSON.stringify(cfg, null, 2));
  try {
    const t = tester('예산테스터', 'sim-budget-0001');
    await t.ready;
    assert.equal(await t.next('FAQ 비밀번호는요?'), 'FAQ faq');
    const watch = qa('watch', '--once', '--timeout', '30s', '--kinds', 'budget');
    const over = await t.next('FAQ 하나 더요', [], 30000, { allowSystem: true });
    assert.equal(over.system, true);
    assert.equal(over.code, 'budget');
    assert.match(await watch, /BUDGET REACHED \(perTesterDailyTurns 1\/1\)/);
    t.close();
  } finally {
    writeFileSync(cfgFile, original);
  }
});

test('every sub-session turn is logged with its time and tools', () => {
  const turns = readFileSync(join(state, 'turns.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(turns.length >= 8, `${turns.length} turns`);
  assert.ok(turns.every((x) => x.clientId && Number.isFinite(x.ms) && Array.isArray(x.tools)));
  assert.ok(turns.some((x) => x.clientId === 'sim-park-0001' && x.tools.includes('create_ticket')));
});

test('chat history, status report and doctor', async () => {
  const history = (await get('/api/messages?clientId=sim-park-0001', 'tester')).body;
  assert.ok(history.some((m) => m.role === 'tester') && history.some((m) => m.role === 'agent'));
  const status = await qa('status');
  assert.match(status, /Tickets: 2 \(/);
  assert.match(status, /fix-ready 1/);
  assert.match(status, /verified 1/);
  assert.match(status, /Knowledge gaps: 1 /);
  assert.match(status, /^serve: running \(pid \d+\)/m);
  assert.ok(status.includes(`state: ${state}`), 'the CLI tells where the local state is');
  assert.ok(!state.startsWith(s.root), 'local state is outside the project the sub-sessions read');
  const doctor = await qa('doctor');
  assert.match(doctor, /All good/);
  assert.match(doctor, new RegExp(`\\(v${VERSION.replace(/\./g, '\\.')}\\)`));
  park.close();
});

test('a stuck sub-session can be reset: the next message starts a new one', async () => {
  const sessions = () => JSON.parse(readFileSync(join(state, 'sessions.json'), 'utf8'));
  const before = sessions()['sim-park-0001'];
  assert.ok(before?.sessionId);
  assert.match(await qa('session', 'reset', '박테스터'), /reset: 박테스터 \(sim-park-0001\)/);
  assert.equal(sessions()['sim-park-0001'], undefined);
  const again = tester('박테스터', 'sim-park-0001');
  await again.ready;
  assert.equal(await again.next('FAQ 예약해 둔 게 다 없어졌어요'), 'FAQ faq');
  assert.notEqual(sessions()['sim-park-0001'].sessionId, before.sessionId);
  again.close();
  await assert.rejects(qa('session', 'reset', 'nobody'), /no sub-session for "nobody"/);
});

// ---------------- fix → re-verify without a manual step ----------------

const git = (...args) => execFileSync('git', ['-c', 'user.name=qa', '-c', 'user.email=qa@example.invalid', ...args], { cwd: s.root, stdio: 'pipe' });
const commit = (msg) => {
  writeFileSync(join(s.root, 'fix-log.txt'), `${msg}\n`, { flag: 'a' });
  git('add', '-A');
  git('commit', '-q', '-m', msg);
};

test('a commit that says "fixes QA-n" asks the reporter to re-check (reverify.on = merge)', async () => {
  git('init', '-q');
  commit('base');
  await sleep(5000); // the watch takes the current HEAD as its starting point
  const lee = tester('이테스터', 'sim-lee-0001');
  await lee.ready;
  const key = (await lee.next('BUG 제목 없이 예약이 돼요')).match(/QA-\d+/)[0];
  const asked = lee.next(undefined, [], 30000);
  commit(`Require a booking title (fixes ${key})`);
  assert.equal(await asked, `RECHECK ${key}`);
  const t = (await get(`/api/tickets/${key}`)).body;
  assert.equal(t.state, 'fix-ready');
  assert.ok(t.comments.some((c) => /Fix detected by qa-hub: commit [0-9a-f]{7}/.test(c.body)));
  lee.close();
});

test('reverify.on = deploy holds the fix until "qa-hub deployed"', async () => {
  const cfgFile = join(dir, 'qa-hub.config.json');
  const original = readFileSync(cfgFile, 'utf8');
  const cfg = JSON.parse(original);
  cfg.reverify = { on: 'deploy', interval: '2s' };
  writeFileSync(cfgFile, JSON.stringify(cfg, null, 2));
  try {
    const oh = tester('오테스터', 'sim-oh-0001');
    await oh.ready;
    const key = (await oh.next('BUG 참석 인원 0명으로 예약이 돼요')).match(/QA-\d+/)[0];
    commit(`Validate attendees, closes ${key}`);
    await until('the held fix', async () => (await qa('fixes')).includes(key), 20000);
    assert.equal(oh.replies.length, 1, 'not asked before the deploy');
    const asked = oh.next(undefined, [], 30000);
    assert.match(await qa('deployed', '--note', 'build 7'), new RegExp(`asked to re-check: ${key}`));
    assert.equal(await asked, `RECHECK ${key}`);
    assert.match(await qa('fixes'), /no held fixes/);
    oh.close();
  } finally {
    writeFileSync(cfgFile, original);
  }
});

// ---------------- security ----------------

test('hub pages get a content security policy and no framing; API responses are not sniffed', async () => {
  const page = await fetch(`${API}/`);
  assert.match(page.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
  assert.match(page.headers.get('content-security-policy') ?? '', /script-src 'self'/);
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  const apiRes = await fetch(`${API}/api/health`);
  assert.equal(apiRes.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(apiRes.headers.get('referrer-policy'), 'no-referrer');
});

test('a personal code fixes the tester name, sees only its own chats, and can be revoked', async () => {
  const out = await qa('invite', '나초대');
  const code = out.match(/personal code for 나초대: ([a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4})/)?.[1];
  assert.ok(code, out);
  const withCode = (path, init = {}) => fetch(`${API}${path}`, { ...init, headers: { 'x-access-code': code, 'content-type': 'application/json', ...(init.headers ?? {}) } });
  assert.deepEqual(await (await withCode('/api/me')).json(), { name: '나초대', invite: true });

  const t = tester('가짜이름', 'sim-invite-0001', code);
  await t.ready;
  const key = (await t.next('BUG 초대 코드로 제보해요')).match(/QA-\d+/)[0];
  assert.equal((await get(`/api/tickets/${key}`)).body.reporter, '나초대', 'the reporter is the name on the code');

  await withCode('/api/progress', { method: 'PUT', body: JSON.stringify({ tester: '박테스터', caseId: 'TC-09', status: 'fail' }) });
  const marks = (await get('/api/progress')).body.filter((p) => p.caseId === 'TC-09');
  assert.ok(marks.some((p) => p.tester === '나초대') && !marks.some((p) => p.tester === '박테스터'), 'marks only its own row');
  const other = tester('다른사람', 'sim-other-0001'); // the shared code
  await other.ready;
  other.close();
  assert.equal((await withCode('/api/messages?clientId=sim-other-0001')).status, 403, 'not other testers\' chats');
  assert.equal((await withCode('/api/messages?clientId=sim-invite-0001')).status, 200);

  assert.match(await qa('invites'), /나초대 .*last used/);
  assert.match(await qa('revoke', '나초대'), /revoked: 나초대/);
  assert.equal(await t.closed, 4003, 'the open chat is closed');
  assert.equal((await withCode('/api/status')).status, 401);
  assert.match(await qa('invites'), /나초대 .*REVOKED/);
});

test('with hub.sharedCode false only personal codes work', async () => {
  const cfgFile = join(dir, 'qa-hub.config.json');
  const original = readFileSync(cfgFile, 'utf8');
  const cfg = JSON.parse(original);
  cfg.hub.sharedCode = false;
  writeFileSync(cfgFile, JSON.stringify(cfg, null, 2));
  try {
    await qa('publish');
    assert.equal((await get('/api/status', 'tester')).status, 401);
    const code = (await qa('invite', '나만코드')).match(/: ([a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4})/)[1];
    assert.equal((await fetch(`${API}/api/status`, { headers: { 'x-access-code': code } })).status, 200);
    const shared = tester('공용', 'sim-shared-0001');
    await assert.rejects(shared.ready, /closed 4003/);
  } finally {
    writeFileSync(cfgFile, original);
    await qa('publish');
  }
  assert.equal((await get('/api/status', 'tester')).status, 200);
});
