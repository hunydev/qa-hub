// qa-hub serve — the local runtime on the developer's PC.
//
//   Relay (Cloudflare) ⇄ WebSocket ⇄ serve ─ sub-sessions (claude -p | codex exec), one per tester, resumed per message
//                                         ├ question box (async): sub-session asks → supervisor answers → sub-session resumes
//                                         ├ tickets via tracker (github | builtin)
//                                         └ control API 127.0.0.1 (CLI, MCP servers) + event stream for the supervisor
import { createServer } from 'node:http';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { HARNESS, log, duration } from './lib/util.js';
import { hubApi } from './lib/api.js';
import { loadContent, renderSubsessionPrompt } from './lib/content.js';
import { createKnowledge, GOOD_COVERAGE } from './lib/knowledge.js';
import { createRunner } from './runners/index.js';
import { createTracker } from './trackers/index.js';
import { ticketBody, headings } from './trackers/format.js';
import { readTurns, summarize, byDay, overBudget, liveConfig } from './lib/metrics.js';
import { fmtDate } from './lib/time.js';
import { CONFIG_FILE } from './lib/instance.js';
import { createFixWatch } from './lib/fixwatch.js';
import { redactor, ticketKeyError, canVerify, denyRules } from './lib/guard.js';

export const SUB_TOOLS = ['search_knowledge', 'search_tickets', 'get_ticket', 'create_ticket', 'comment_ticket', 'ask_supervisor',
  'report_verification', 'note_knowledge_gap'];
const TOOL_STATUS = {
  Read: 'reading_code', Grep: 'reading_code', Glob: 'reading_code', search_knowledge: 'checking_docs', note_knowledge_gap: 'checking_docs',
  search_tickets: 'searching_tickets', get_ticket: 'searching_tickets',
  create_ticket: 'filing_ticket', comment_ticket: 'filing_ticket', report_verification: 'filing_ticket',
  ask_supervisor: 'asking_supervisor',
};

export async function serve(inst) {
  const cfg = inst.config;
  const sub = cfg.subsession ?? {};
  const sup = cfg.supervisor ?? {};
  const api = hubApi(inst);
  const runner = createRunner(sub);
  const tracker = createTracker(inst, api);
  let content = await loadContent(inst);
  const lang = content.language;
  let areaName = Object.fromEntries(content.areas.map((a) => [a.label, a.name]));
  const kb = createKnowledge(inst);

  const shotsDir = inst.state('shots');
  const mcpDir = inst.state('mcp');
  await mkdir(shotsDir, { recursive: true });
  await mkdir(mcpDir, { recursive: true });
  const promptFile = inst.state('subsession-prompt.md');
  await writeFile(promptFile, await renderSubsessionPrompt(inst, content, runner.id));
  // spec, cases and knowledge edits (e.g. a decision promoted into the spec) reach new turns without a restart.
  // Codex reads the instructions only when a session starts, so a resumed Codex session keeps its first version.
  let promptAt = Date.now();
  async function refreshPrompt() {
    if (Date.now() - promptAt < 30000) return;
    promptAt = Date.now();
    try {
      content = await loadContent(inst);
      areaName = Object.fromEntries(content.areas.map((a) => [a.label, a.name]));
      await writeFile(promptFile, await renderSubsessionPrompt(inst, content, runner.id));
    } catch (e) {
      log('content reload failed (keeping the previous version):', e.message);
    }
  }

  // Files a sub-session must never read, enforced by the runner where it can (Claude: Read deny rules).
  // The state folder is outside the project by default, which Claude's project-scoped allow rules already keep out;
  // the deny rules also cover a state folder inside the project (config.stateDir) and an old .qa-hub/state/.
  const DENY = [...new Set([...denyRules(inst.root, inst.stateDir), ...denyRules(inst.root, join(inst.dir, 'state'))])]
    .concat(['./**/.env', './**/.env.*', './**/.dev.vars']);
  // Whatever a sub-session writes (replies, tickets, comments, questions) is scrubbed of the instance's secret values,
  // so a tester who talks the model into reading them still never receives them. Read from disk: `infra secrets
  // --rotate` may change them while serve runs.
  let controlToken = '';
  const secretValues = () => {
    let file = {};
    try {
      file = JSON.parse(readFileSync(inst.state('secrets.json'), 'utf8'));
    } catch {
      /* no secrets yet */
    }
    return [...Object.values(inst.secrets), ...Object.values(file), controlToken];
  };
  const redact = redactor(secretValues);

  const sessionsFile = inst.state('sessions.json');
  const sessions = existsSync(sessionsFile) ? JSON.parse(await readFile(sessionsFile, 'utf8')) : {};
  const saveSessions = () => writeFile(sessionsFile, JSON.stringify(sessions, null, 2));
  const names = new Map(Object.entries(sessions).map(([id, s]) => [id, s.name]));

  // ---------------- events for the supervisor ----------------
  const events = []; // ring buffer
  let seq = 0;
  const boot = randomBytes(4).toString('hex'); // lets "watch" detect a restart (seq starts over)
  const subscribers = new Set();
  function emit(ev) {
    const e = { seq: ++seq, boot, at: new Date().toISOString(), ...ev };
    events.push(e);
    if (events.length > 200) events.shift();
    const data = `data: ${JSON.stringify(e)}\n\n`;
    for (const res of subscribers) res.write(data);
    log(`event #${e.seq} ${e.kind}${e.id ? ` ${e.id}` : ''}${e.key ? ` ${e.key}` : ''}`);
  }

  // ---------------- relay ----------------
  let ws;
  let retry = 0;
  let lastPong = Date.now();
  // replies and acks wait here while the relay is unreachable and go out after the next welcome; statuses are dropped
  const outbox = [];
  const toRelay = (m) => {
    if (ws?.readyState === 1 && ws.welcomed) return ws.send(JSON.stringify(m));
    if (m.type === 'status') return;
    outbox.push(m);
    if (outbox.length > 500) outbox.shift();
  };
  const status = (clientId, state) => toRelay({ type: 'status', clientId, state });
  const ack = (id) => id && toRelay({ type: 'ack', id });
  function connect() {
    const sock = new WebSocket(api.wsUrl());
    ws = sock;
    sock.addEventListener('open', () => {
      retry = 0;
      lastPong = Date.now();
      sock.send(JSON.stringify({ type: 'hello', role: 'daemon', token: inst.secrets.daemonToken, acks: true }));
    });
    sock.addEventListener('message', (ev) => {
      if (sock !== ws) return;
      if (ev.data === 'pong') return void (lastPong = Date.now());
      let m;
      try {
        m = JSON.parse(ev.data);
      } catch {
        return log('relay sent something that is not JSON — ignored');
      }
      if (m.type === 'welcome') {
        log(`relay connected. testers online: ${m.testers.map((t) => t.name).join(', ') || 'none'}`);
        sock.welcomed = true;
        for (const queued of outbox.splice(0)) sock.send(JSON.stringify(queued));
      } else if (m.type === 'chat') onChat(m);
      else if (m.type === 'question_answered') onWebAnswer(m.id).catch((e) => log('web answer failed', e.message));
      else if (m.type === 'ticket_state') setTicketState({ key: m.key, state: m.state, note: m.note }).catch((e) => log('web ticket state failed', e.message));
    });
    sock.addEventListener('close', (ev) => {
      if (sock !== ws) return; // an old socket we already gave up on
      if (ev.code === 4003) {
        log(`relay rejected DAEMON_TOKEN — check ${inst.state('secrets.json')} and the Worker secret`);
        process.exit(1);
      }
      if (ev.code === 4000) {
        // two runtimes on one hub would evict each other forever and split the testers' sessions between them
        log('another qa-hub serve connected to this hub and took over. This one stops now.');
        log('Run only one qa-hub serve per hub ("qa-hub stop" stops the one started from this project).');
        process.exit(1);
      }
      const wait = Math.min(30000, 1000 * 2 ** retry++);
      log(`relay closed (${ev.code}), reconnecting in ${wait / 1000}s`);
      setTimeout(connect, wait);
    });
    sock.addEventListener('error', () => {});
  }
  setInterval(() => {
    if (ws?.readyState !== 1) return;
    // no pong for a while: the connection is dead even if the socket looks open (laptop sleep, network change)
    if (Date.now() - lastPong > 80000) {
      log('relay stopped answering pings, reconnecting');
      const dead = ws;
      ws = null;
      try {
        dead.close();
      } catch {
        /* already gone */
      }
      return connect();
    }
    ws.send('ping');
  }, 25000);

  // ---------------- turns (one queue per tester, global concurrency limit) ----------------
  const queues = new Map();
  const waiting = new Set(); // clientIds with an open question
  let running = 0;
  const waiters = [];
  const max = sub.maxConcurrent ?? 3;
  const acquire = () => (running < max ? (running++, Promise.resolve()) : new Promise((r) => waiters.push(r)));
  const release = () => (waiters.length ? waiters.shift()() : running--);

  // ---------------- usage: turn log, budget, alerts, metrics for the developer page ----------------
  const turnsFile = inst.state('turns.jsonl');
  const config = liveConfig(join(inst.dir, CONFIG_FILE), cfg); // budget edits apply without a restart
  const budget = () => config().subsession?.budget ?? null;
  const today = () => summarize(readTurns(turnsFile), { day: fmtDate(), names: Object.fromEntries(names) });
  const alerted = new Map(); // alert key → last time, so the supervisor is not woken for every repeat
  function alert(key, everyMs, ev) {
    if (Date.now() - (alerted.get(key) ?? 0) < everyMs) return;
    alerted.set(key, Date.now());
    emit(ev);
  }
  const slowMs = duration(sup.slowTurn, 120000);
  let publishTimer;
  async function publishMetrics() {
    clearTimeout(publishTimer);
    await api.put('/api/metrics', { ...today(), running, queued: waiters.length, maxConcurrent: max, budget: budget(),
      runner: runner.id, model: sub.model ?? null, updatedAt: new Date().toISOString() }).catch((e) => log('metrics publish failed:', e.message));
  }
  const publishSoon = () => {
    clearTimeout(publishTimer);
    publishTimer = setTimeout(publishMetrics, 3000);
  };
  setInterval(publishMetrics, 60000);
  async function logTurn(entry) {
    await appendFile(turnsFile, `${JSON.stringify({ at: new Date().toISOString(), runner: runner.id, model: sub.model ?? null, ...entry })}\n`).catch(() => {});
    publishSoon();
  }

  function enqueue(clientId, job) {
    const prev = queues.get(clientId) ?? Promise.resolve();
    const next = prev
      .then(async () => {
        if (running >= max) status(clientId, 'waiting_turn'); // other testers' turns are using every slot
        await acquire();
        try {
          await job();
        } finally {
          release();
        }
      })
      .catch((err) => {
        log(`[${names.get(clientId) ?? clientId}] turn failed:`, err.message);
        const error = err.message.split('\n')[0].slice(0, 200);
        logTurn({ clientId, name: names.get(clientId), failed: true, error });
        alert(`fail:${error.slice(0, 60)}`, 10 * 60000, { kind: 'turn_failed', tester: names.get(clientId), error });
        toRelay({ type: 'reply', clientId, name: names.get(clientId), system: true,
          text: lang === 'ko' ? '처리 중에 문제가 생겼어요. 잠시 후 다시 말씀해 주세요.' : 'Something went wrong. Please try again in a moment.' });
        status(clientId, 'idle');
      });
    queues.set(clientId, next);
  }

  const turnTimeoutMs = duration(sub.turnTimeout, 10 * 60000);
  async function turn(clientId, message, images = []) {
    const name = names.get(clientId) ?? 'tester';
    status(clientId, 'thinking');
    await refreshPrompt();
    const started = Date.now();
    const tools = [];
    const s = sessions[clientId];
    const resume = s && s.runner === runner.id ? s.sessionId : undefined;
    // the supervisor hears about a slow turn while it is still running, not only after it ends
    const slowTimer = setTimeout(() => alert('slow', 10 * 60000, { kind: 'slow', tester: name, seconds: Math.round(slowMs / 1000), running: true }), slowMs);
    const run = (sessionId, msg) => runner.run({
      cwd: inst.root,
      sessionId,
      timeoutMs: turnTimeoutMs,
      deny: DENY,
      systemPromptFile: promptFile,
      message: msg,
      images,
      mcp: {
        server: 'qa',
        configFile: join(mcpDir, `${clientId}.json`),
        command: process.execPath,
        args: [join(HARNESS, 'runtime', 'mcp', 'subsession.js')],
        env: { QA_HUB_INSTANCE: inst.dir, QA_CLIENT_ID: clientId, QA_TESTER: name },
        tools: SUB_TOOLS,
      },
      onTool: (tool) => {
        log(`[${name}]   tool ${tool}`);
        tools.push(tool);
        if (TOOL_STATUS[tool]) status(clientId, TOOL_STATUS[tool]);
      },
    });
    let result;
    try {
      result = await run(resume, message);
    } catch (err) {
      // a session that cannot be resumed (deleted, corrupt, over its context) would fail every later message:
      // start a fresh one once. A timeout is not retried (the same question would likely time out again).
      if (!resume || err.timedOut) throw err;
      log(`[${name}] resume failed (${err.message.split('\n')[0].slice(0, 120)}) — starting a new session`);
      result = await run(undefined, '[The earlier conversation with this tester could not be restored. Ask them for any context you need.]\n\n' + message);
    } finally {
      clearTimeout(slowTimer);
    }
    sessions[clientId] = { sessionId: result.sessionId, runner: runner.id, name, updatedAt: new Date().toISOString() };
    // turn metrics: time, cost (Claude reports USD; Codex reports tokens), tools — `qa-hub status`/`usage`, the developer page, evals
    const ms = Date.now() - started;
    await logTurn({ clientId, name, ms, costUsd: result.costUsd ?? null, ...(result.usage ?? {}), tools });
    await saveSessions();
    const text = redact(result.text) || (lang === 'ko' ? '(응답 없음)' : '(no reply)');
    log(`[${name}] → ${text.slice(0, 90).replace(/\n/g, ' ')}`);
    toRelay({ type: 'reply', clientId, name, text });
    status(clientId, waiting.has(clientId) ? 'waiting_supervisor' : 'idle');
  }

  const EXT = { 'image/png': 'png', 'image/webp': 'webp', 'image/jpeg': 'jpg' };
  async function downloadShot(key) {
    const have = ['jpg', 'png', 'webp'].map((e) => join(shotsDir, `${key}.${e}`)).find((f) => existsSync(f));
    if (have) return { file: have, url: api.shotUrl(key) };
    const res = await fetch(api.shotUrl(key));
    if (!res.ok) throw new Error(`image download failed ${key}`);
    const file = join(shotsDir, `${key}.${EXT[res.headers.get('content-type')] ?? 'jpg'}`);
    await writeFile(file, Buffer.from(await res.arrayBuffer()));
    return { file, url: api.shotUrl(key) };
  }

  const seen = new Map(); // chat id → 'running' | 'done' (a chat the relay delivers twice runs once)
  function onChat({ id, clientId, name, text, shots }) {
    if (id && seen.has(id)) {
      if (seen.get(id) === 'done') ack(id);
      return;
    }
    if (id) {
      seen.set(id, 'running');
      if (seen.size > 2000) seen.delete(seen.keys().next().value);
    }
    const done = () => {
      if (!id) return;
      seen.set(id, 'done');
      ack(id); // the relay keeps the chat until this, so a turn lost to a crash or a dead socket is delivered again
    };
    names.set(clientId, name);
    log(`[${name}] ← ${text.slice(0, 90).replace(/\n/g, ' ')}${shots.length ? ` (+${shots.length} image)` : ''}`);
    const over = overBudget(today(), budget(), clientId);
    if (over) {
      // config.subsession.budget reached: say so, keep the message in the hub history, tell the supervisor once a day
      log(`[${name}] over budget (${over.limit} ${over.used}/${over.max})`);
      toRelay({ type: 'reply', clientId, name, system: true, code: 'budget',
        text: lang === 'ko' ? '오늘 QA 에이전트 사용 한도에 도달했어요. 개발 담당에게 알렸어요.' : 'The QA agent reached today\'s usage limit. The developer has been told.' });
      alert(`budget:${over.limit}:${over.limit === 'dailyUsd' ? '' : clientId}:${fmtDate()}`, 24 * 3.6e6,
        { kind: 'budget', tester: name, limit: over.limit, used: over.used, max: over.max });
      return done();
    }
    enqueue(clientId, async () => {
      try {
        await chatTurn();
      } finally {
        done();
      }
    });
    async function chatTurn() {
      const files = await Promise.all(shots.map(downloadShot));
      let msg = `[Tester: ${name}]\n${text || '(image only, no text)'}`;
      if (files.length) {
        msg += `\n\nImages the tester attached (use these URLs in screenshot_urls):\n${files.map((f, i) => `- image ${i + 1}: ${f.url}`).join('\n')}`;
      }
      await turn(clientId, msg, files.map((f) => f.file));
    }
  }

  // ---------------- question box ----------------
  const pending = new Map(); // id → question
  for (const q of await api.get('/api/questions?status=open').catch(() => [])) {
    pending.set(q.id, q);
    waiting.add(q.clientId);
    emit({ kind: 'question', id: q.id, tester: q.tester, question: q.question, context: q.context, carriedOver: true });
  }

  async function ask({ clientId, tester, question, context, force }) {
    if (!force) {
      const similar = (await kb.search(question, { k: 3, sources: ['decisions'] })).filter((r) => r.coverage >= GOOD_COVERAGE);
      if (similar.length) return { similar };
    }
    const id = `q-${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
    const q = { id, clientId, tester, question, context, createdAt: new Date().toISOString() };
    await api.post('/api/questions', q);
    pending.set(id, q);
    waiting.add(clientId);
    emit({ kind: 'question', id, tester, question, context });
    return { id };
  }

  async function resolveQuestion(id, { decision, note, testerMessage, decidedBy }, alreadyStored = false) {
    const q = pending.get(id);
    if (!q) throw new Error(`no open question ${id}`);
    if (!alreadyStored) await api.patch(`/api/questions/${id}`, { decision, note, testerMessage, decidedBy });
    pending.delete(id);
    if (![...pending.values()].some((x) => x.clientId === q.clientId)) waiting.delete(q.clientId);
    emit({ kind: 'answered', id, decision, decidedBy });
    if (decidedBy !== 'timeout') await kb.appendDecision(q, { decision, note, decidedBy }).catch((e) => log('decision log failed', e.message));
    enqueue(q.clientId, () =>
      turn(q.clientId,
        `[Supervisor answer ${id}]\nQuestion: ${q.question}\nDecision: ${decision}\nNote: ${note || '-'}\n` +
        `Message for the tester: ${testerMessage || '-'}\n\nAct on this now (see "How to handle a report", step 2a) and reply to the tester.`),
    );
  }

  async function onWebAnswer(id) {
    const all = await api.get('/api/questions');
    const q = all.find((x) => x.id === id);
    if (!q || q.status !== 'answered') return;
    if (!pending.has(id)) pending.set(id, q);
    await resolveQuestion(id, { decision: q.decision, note: q.note, testerMessage: q.testerMessage, decidedBy: 'human' }, true);
  }

  const expireMs = duration(sup.expireAfter, 4 * 3.6e6);
  setInterval(() => {
    const now = Date.now();
    for (const q of pending.values()) {
      if (now - Date.parse(q.createdAt) > expireMs) {
        log(`question ${q.id} expired`);
        api.patch(`/api/questions/${q.id}`, { status: 'expired', decision: 'undecided', note: 'No answer in time', decidedBy: 'timeout' })
          .catch(() => {})
          .finally(() => resolveQuestion(q.id, { decision: 'undecided', note: 'No answer in time — file it as needs_spec.', decidedBy: 'timeout' }, true).catch(() => {}));
      }
    }
  }, 60000);

  // ---------------- tickets ----------------
  const h = headings(lang);
  const shotPrefix = `${api.base}/shots/`;

  async function createTicket(a) {
    const t = {
      title: `[QA] ${String(a.title).replace(/^\[QA\]\s*/, '')}`,
      reporter: a.tester,
      clientId: a.clientId,
      caseId: a.test_case || null,
      area: areaName[a.area] ? a.area : content.areas.at(-1)?.label,
      severity: a.severity,
      needsSpec: Boolean(a.needs_spec),
    };
    t.body = ticketBody({ ...t, steps: a.steps, expected: a.expected, actual: a.actual, environment: a.environment,
      agentNotes: a.agent_notes, screenshotUrls: a.screenshot_urls }, { lang, areaName: areaName[t.area], shotPrefix });
    const created = await tracker.create(t);
    emit({ kind: 'ticket_created', key: created.key, title: t.title, reporter: a.tester, url: created.url, needsSpec: t.needsSpec });
    return created;
  }

  /** A ticket a sub-session names must be a QA ticket of this hub. */
  async function qaTicket(key) {
    const bad = ticketKeyError(key, tracker.id);
    if (bad) throw new Error(bad);
    const t = await api.get(`/api/tickets/${encodeURIComponent(key)}`).catch(() => null);
    if (t?.key) return t;
    if (tracker.id === 'github') return tracker.get(key); // a qa issue filed outside qa-hub (the tracker checks the label)
    throw new Error(`No QA ticket ${key}. Use search_tickets to find the right key.`);
  }

  async function getTicket({ key }) {
    await qaTicket(key);
    return tracker.get(key);
  }

  async function commentTicket({ clientId, tester, key, comment, screenshot_urls }) {
    await qaTicket(key);
    const shots = (screenshot_urls ?? []).filter((u) => u.startsWith(shotPrefix));
    const body = `${h.more(tester)}\n\n${comment}${shots.length ? `\n\n${shots.map((u, i) => `![image ${i + 1}](${u})`).join('\n')}` : ''}\n<!-- qa-hub client=${clientId} -->`;
    await tracker.comment(key, tester, body);
    emit({ kind: 'ticket_commented', key, reporter: tester });
    return { ok: true };
  }

  async function verifyTicket({ clientId, tester, key, fixed, note }) {
    const why = canVerify(await qaTicket(key), clientId);
    if (why) throw new Error(why);
    await tracker.comment(key, tester, `${fixed ? h.verified(tester) : h.notFixed(tester)}\n\n${note ?? ''}\n<!-- qa-hub client=${clientId} -->`);
    await tracker.setState(key, fixed ? 'verified' : 'reopened');
    emit({ kind: 'verification', key, fixed: Boolean(fixed), reporter: tester });
    return { ok: true };
  }

  async function setTicketState({ key, state, note }) {
    await tracker.setState(key, state);
    if (note) await tracker.comment(key, 'developer', note);
    if (state === 'fix-ready') {
      const t = await api.get(`/api/tickets/${encodeURIComponent(key)}`).catch(() => null);
      if (t?.clientId) {
        if (!names.has(t.clientId)) names.set(t.clientId, t.reporter);
        enqueue(t.clientId, () =>
          turn(t.clientId,
            `[Re-verify request ${key}] The developer marked "${t.title}" as fixed${note ? ` (${note})` : ''}.\n` +
            `Call this ticket ${t.tracker === 'github' ? `#${t.number}` : key} when talking to the tester.\n` +
            'Tell the tester, ask them to retry the original steps, and report the result with report_verification when they answer.'),
        );
      }
    }
    emit({ kind: 'ticket_state', key, state });
    return { ok: true };
  }

  // ---------------- fix → re-verify (commits / closed issues) ----------------
  const reverify = () => ({ on: 'merge', interval: '1m', ...(config().reverify ?? {}) });
  const fixes = createFixWatch({ inst, api, tracker, reverify, setTicketState, emit, log });
  (async function watchFixes() {
    await fixes.tick().catch((e) => log('fix watch failed:', e.message));
    setTimeout(watchFixes, Math.max(2000, duration(reverify().interval, 60000)));
  })();

  // ---------------- control API ----------------
  const token = randomBytes(24).toString('hex');
  controlToken = token;
  const port = cfg.local?.controlPort ?? 4700;
  const url = `http://127.0.0.1:${port}`;
  const readBody = async (req) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  };
  const send = (res, code, data) => {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(data));
  };
  const routes = {
    'POST /status': (b) => (status(b.clientId, b.state), { ok: true }),
    'POST /knowledge/search': (b) => kb.search(b.query ?? '', { k: Math.min(Number(b.k) || 5, 10), sources: b.sources }),
    // not an event (it would wake the supervisor for every miss): `qa-hub status` counts them, `knowledge gaps` lists them
    'POST /knowledge/gap': async (b) => {
      const ok = await kb.addGap({ question: b.question, answer: b.answer, foundIn: b.found_in, tester: b.tester });
      if (ok) log(`[${b.tester}]   knowledge gap: ${String(b.question).slice(0, 80)}`);
      return { ok };
    },
    'POST /tickets/search': async (b) => {
      const q = String(b.query ?? '').trim();
      if (tracker.id !== 'builtin' || !q) return tracker.search(q, { includeClosed: b.include_closed });
      // rank by words (Korean bigrams, aliases) instead of one substring — a reworded report still finds its ticket
      const all = await api.get(`/api/tickets/search?full=1${b.include_closed ? '&closed=1' : ''}`);
      const ranked = await kb.rankDocs(q, all.map((t) => ({ ...t, text: `${t.title}\n${t.body ?? ''}` })));
      return ranked.slice(0, 8).map(({ doc }) => {
        const { body, text, ...t } = doc;
        return t;
      });
    },
    'POST /tickets/get': getTicket,
    'POST /tickets/create': createTicket,
    'POST /tickets/comment': commentTicket,
    'POST /tickets/verify': verifyTicket,
    'POST /tickets/state': setTicketState,
    'POST /questions/ask': ask,
    'GET /questions': () => [...pending.values()],
    'POST /questions/answer': async (b) => {
      await resolveQuestion(b.id, { decision: b.decision, note: b.note, testerMessage: b.testerMessage, decidedBy: b.decidedBy ?? 'agent' });
      return { ok: true };
    },
    'GET /overview': () => api.get('/api/admin/overview'),
    'GET /info': () => ({ runner: runner.id, tracker: tracker.id, relay: ws?.readyState === 1, pending: pending.size, seq, boot }),
    // the next message from these testers starts a new sub-session (their chat history on the hub stays)
    'POST /sessions/reset': async (b) => {
      const hit = Object.keys(sessions).filter((id) => id === b.tester || sessions[id].name === b.tester);
      hit.forEach((id) => delete sessions[id]);
      if (hit.length) await saveSessions();
      return { reset: hit.map((id) => ({ clientId: id, name: names.get(id) })) };
    },
    'GET /fixes': () => fixes.pending(),
    'POST /fixes/release': async (b) => ({ released: await fixes.release(b.note) }),
    'GET /metrics': () => ({ today: today(), days: byDay(readTurns(turnsFile), 14), running, queued: waiters.length, maxConcurrent: max, budget: budget() }),
  };

  const server = createServer(async (req, res) => {
    if (req.headers['x-control-token'] !== token) return send(res, 401, { error: 'unauthorized' });
    const u = new URL(req.url, url);
    if (req.method === 'GET' && u.pathname === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      res.write(': connected\n\n');
      const since = Number(u.searchParams.get('since') ?? seq);
      for (const e of events) if (e.seq > since) res.write(`data: ${JSON.stringify(e)}\n\n`);
      subscribers.add(res);
      const ka = setInterval(() => res.write(': ka\n\n'), 20000);
      req.on('close', () => {
        clearInterval(ka);
        subscribers.delete(res);
      });
      return;
    }
    const handler = routes[`${req.method} ${u.pathname}`];
    if (!handler) return send(res, 404, { error: 'not found' });
    try {
      send(res, 200, await handler(req.method === 'POST' ? redact(await readBody(req)) : {}));
    } catch (err) {
      log('control error', u.pathname, err.message);
      send(res, 500, { error: err.message });
    }
  });

  await new Promise((resolve) => {
    server.once('error', (err) => {
      if (err.code !== 'EADDRINUSE') throw err;
      log(`port ${port} is in use. Another qa-hub serve (or another program) is using it.`);
      log(`Stop the other one ("qa-hub stop" in its project) or set local.controlPort in ${CONFIG_FILE}.`);
      process.exit(1);
    });
    server.listen(port, '127.0.0.1', resolve);
  });
  await writeFile(inst.state('control.json'), JSON.stringify({ url, token, pid: process.pid }, null, 2));
  const bye = () => {
    try {
      unlinkSync(inst.state('control.json'));
    } catch {
      /* gone */
    }
  };
  process.on('exit', bye);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => process.exit(0));
  log(`qa-hub serve · ${content.service.name} · runner=${runner.id} · tracker=${tracker.id} · control ${url}`);
  log(`project ${inst.root}`);
  kb.stats().then((k) => log(`knowledge: ${k.chunks} chunks from ${k.files} files (${Object.entries(k.bySource).map(([s, n]) => `${s} ${n}`).join(', ')})`));
  if (pending.size) log(`${pending.size} open question(s) waiting for the supervisor`);
  connect();
  publishSoon();
}
