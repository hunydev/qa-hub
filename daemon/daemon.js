// QA 허브 로컬 데몬
//
//   [Relay DO] ⇄ WebSocket ⇄ daemon ─ claude -p (Haiku 서브 에이전트, 테스터마다 세션 1개)
//                                  └ 제어 API (127.0.0.1) ⇄ subagent-mcp.js / supervisor-channel.js
//
// 내 PC는 바깥으로 WebSocket 하나만 연다. 받는 포트는 127.0.0.1에만 연다.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { HERE, DATA, CONTROL_FILE, log, loadProject, loadCases } from './lib.js';

const cfg = JSON.parse(await readFile(join(HERE, 'config.json'), 'utf8'));
const project = await loadProject();
const MONOREPO = resolve(cfg.monorepoPath);
const SHOTS_DIR = join(DATA, 'shots');
const SESSIONS_FILE = join(DATA, 'sessions.json');
const CONTROL_TOKEN = randomBytes(24).toString('hex');
const CONTROL_URL = `http://127.0.0.1:${cfg.controlPort}`;

await mkdir(SHOTS_DIR, { recursive: true });
await writeFile(
  CONTROL_FILE,
  JSON.stringify({ url: CONTROL_URL, token: CONTROL_TOKEN, apiBase: cfg.apiBase }, null, 2),
);

// 감독 세션이 쓸 MCP 설정 (claude --mcp-config 로 넘긴다)
await writeFile(
  join(DATA, 'supervisor.mcp.json'),
  JSON.stringify(
    { mcpServers: { 'qa-supervisor': { command: process.execPath, args: [join(HERE, 'supervisor-channel.js')] } } },
    null,
    2,
  ),
);

// 서브 에이전트 시스템 프롬프트: prompts/subagent.md 에 project.json · cases.json 내용을 채운다
const cases = await loadCases();
const fill = {
  SERVICE_NAME: project.service.name,
  SERVICE_DESC: project.service.description,
  SPEC_DOCS: project.specDocs.map((d) => `\`${d.path}\`(${d.title})`).join(', '),
  CONTEXT_DOCS: project.contextDocs.map((p) => `\`${p}\``).join(', '),
  AREAS: project.areas.map((a) => `- \`${a.label}\` ${a.name}${a.description ? ` — ${a.description}` : ''}`).join('\n'),
  CASES: cases
    .map((c) => `- ${c.id} ${c.title} (${c.feature ?? c.area}) — 절차: ${c.steps.join(' / ')} — 기대: ${c.expected.join(' / ')}`)
    .join('\n'),
};
const SYSTEM_PROMPT = (await readFile(join(HERE, 'prompts', 'subagent.md'), 'utf8')).replace(
  /\{\{(\w+)\}\}/g,
  (m, key) => fill[key] ?? m,
);
// 서브 에이전트가 실제로 받는 프롬프트를 확인할 수 있게 남겨 둔다
await writeFile(join(DATA, 'subagent-prompt.md'), SYSTEM_PROMPT);

const SUBAGENT_TOOLS = [
  'Read',
  'Grep',
  'Glob',
  'mcp__qa__search_issues',
  'mcp__qa__get_issue',
  'mcp__qa__create_issue',
  'mcp__qa__comment_issue',
  'mcp__qa__ask_supervisor',
];
const BLOCKED_TOOLS = ['Bash', 'Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Task', 'Agent', 'Skill'];

// ---------------- 세션 저장 ----------------
let sessions = existsSync(SESSIONS_FILE) ? JSON.parse(await readFile(SESSIONS_FILE, 'utf8')) : {};
const saveSessions = () => writeFile(SESSIONS_FILE, JSON.stringify(sessions, null, 2));

// ---------------- Relay 연결 ----------------
let ws;
let retry = 0;
function connectRelay() {
  ws = new WebSocket(cfg.apiBase.replace(/^http/, 'ws') + '/ws');
  ws.addEventListener('open', () => {
    retry = 0;
    ws.send(JSON.stringify({ type: 'hello', role: 'daemon', token: cfg.daemonToken }));
  });
  ws.addEventListener('message', (ev) => {
    if (ev.data === 'pong') return;
    const msg = JSON.parse(ev.data);
    if (msg.type === 'welcome') log(`relay 연결됨. 접속 중인 테스터: ${msg.testers.join(', ') || '없음'}`);
    else if (msg.type === 'chat') enqueue(msg);
  });
  ws.addEventListener('close', (ev) => {
    if (ev.code === 4003) {
      log('relay가 DAEMON_TOKEN을 거부했습니다. config.json을 확인하세요.');
      process.exit(1);
    }
    if (ev.code === 4000) log('다른 데몬이 연결되어 이 연결이 교체되었습니다.');
    const wait = Math.min(30000, 1000 * 2 ** retry++);
    log(`relay 연결 끊김 (${ev.code}). ${wait / 1000}초 뒤 다시 연결`);
    setTimeout(connectRelay, wait);
  });
  ws.addEventListener('error', () => {});
}
setInterval(() => ws?.readyState === 1 && ws.send('ping'), 25000);
const toRelay = (msg) => ws?.readyState === 1 && ws.send(JSON.stringify(msg));
const status = (clientId, state, detail) => toRelay({ type: 'status', clientId, state, detail });

// ---------------- 작업 큐 (테스터별 순서 유지 + 전체 동시 실행 제한) ----------------
const queues = new Map();
let running = 0;
const waiters = [];
const acquire = () => (running < cfg.maxConcurrent ? (running++, Promise.resolve()) : new Promise((r) => waiters.push(r)));
const release = () => (waiters.length ? waiters.shift()() : running--);

function enqueue(msg) {
  const prev = queues.get(msg.clientId) ?? Promise.resolve();
  const next = prev
    .then(async () => {
      await acquire();
      try {
        await handleChat(msg);
      } finally {
        release();
      }
    })
    .catch((err) => {
      log(`[${msg.name}] 처리 실패:`, err.message);
      toRelay({ type: 'reply', clientId: msg.clientId, name: msg.name, text: '죄송해요, 처리 중에 문제가 생겼어요. 잠시 후 다시 말씀해 주세요.' });
      status(msg.clientId, 'idle');
    });
  queues.set(msg.clientId, next);
}

async function downloadShot(key) {
  const file = join(SHOTS_DIR, `${key}.jpg`);
  if (!existsSync(file)) {
    const res = await fetch(`${cfg.apiBase}/shots/${key}`);
    if (!res.ok) throw new Error(`캡처 다운로드 실패 ${key}`);
    await writeFile(file, Buffer.from(await res.arrayBuffer()));
  }
  return { key, file, url: `${cfg.apiBase}/shots/${key}` };
}

async function handleChat({ clientId, name, text, shots }) {
  log(`[${name}] ← ${text.slice(0, 80).replace(/\n/g, ' ')}${shots.length ? ` (+캡처 ${shots.length})` : ''}`);
  status(clientId, 'thinking');
  const files = await Promise.all(shots.map(downloadShot));

  let prompt = `[테스터: ${name}]\n${text || '(글 없이 캡처만 보냄)'}`;
  if (files.length) {
    prompt += `\n\n첨부 캡처 ${files.length}장 (Read로 열어 볼 것):\n`;
    prompt += files.map((f, i) => `- 캡처 ${i + 1}: 로컬 파일 ${f.file} / 이슈 첨부용 URL ${f.url}`).join('\n');
  }

  const session = sessions[clientId];
  const result = await runSubagent({ clientId, name, prompt, session });
  if (!session || session.sessionId !== result.sessionId) {
    sessions[clientId] = { sessionId: result.sessionId, name, startedAt: session?.startedAt ?? new Date().toISOString() };
    await saveSessions();
  }
  log(`[${name}] → ${result.text.slice(0, 80).replace(/\n/g, ' ')}`);
  toRelay({ type: 'reply', clientId, name, text: result.text });
  status(clientId, 'idle');
}

const TOOL_STATUS = {
  Read: 'reading_code',
  Grep: 'reading_code',
  Glob: 'reading_code',
  mcp__qa__search_issues: 'searching_issues',
  mcp__qa__get_issue: 'searching_issues',
  mcp__qa__create_issue: 'creating_issue',
  mcp__qa__comment_issue: 'creating_issue',
};

async function runSubagent({ clientId, name, prompt, session }) {
  const mcpConfig = join(DATA, `mcp-${clientId}.json`);
  await writeFile(
    mcpConfig,
    JSON.stringify({
      mcpServers: {
        qa: {
          command: process.execPath,
          args: [join(HERE, 'subagent-mcp.js')],
          env: { QA_CLIENT_ID: clientId, QA_TESTER: name },
        },
      },
    }),
  );

  const sessionId = session?.sessionId ?? randomUUID();
  const args = [
    '-p',
    '--model', cfg.subagentModel,
    '--output-format', 'stream-json',
    '--verbose',
    '--append-system-prompt', SYSTEM_PROMPT,
    '--mcp-config', mcpConfig,
    '--strict-mcp-config',
    '--allowedTools', SUBAGENT_TOOLS.join(','),
    '--disallowedTools', BLOCKED_TOOLS.join(','),
    '--permission-mode', 'dontAsk',
    '--add-dir', SHOTS_DIR,
    ...(session ? ['--resume', sessionId] : ['--session-id', sessionId]),
  ];

  return new Promise((resolvePromise, reject) => {
    const child = spawn(cfg.claudePath, args, {
      cwd: MONOREPO,
      windowsHide: true,
      env: {
        ...process.env,
        // ask_supervisor 가 감독 답을 기다리는 동안 MCP 호출이 끊기지 않게
        MCP_TOOL_TIMEOUT: String((cfg.supervisorTimeoutSec + 60) * 1000),
      },
    });
    let buf = '';
    let final;
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let ev;
        try {
          ev = JSON.parse(line);
        } catch {
          continue;
        }
        if (ev.type === 'assistant') {
          for (const part of ev.message?.content ?? []) {
            if (part.type === 'tool_use') {
              log(`[${name}]   tool ${part.name}`);
              if (TOOL_STATUS[part.name]) status(clientId, TOOL_STATUS[part.name]);
            }
          }
        } else if (ev.type === 'result') {
          final = ev;
        }
      }
    });
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', reject);
    child.on('close', (code) => {
      if (final && !final.is_error) {
        resolvePromise({ text: String(final.result ?? '').trim() || '(빈 응답)', sessionId: final.session_id ?? sessionId });
      } else {
        reject(new Error(`claude 종료 코드 ${code}: ${(final?.result ?? stderr).toString().slice(0, 500)}`));
      }
    });
    child.stdin.end(prompt);
  });
}

// ---------------- 감독 질문 중계 ----------------
const pending = new Map(); // id → { id, clientId, tester, question, context, at, resolve }
const subscribers = new Set(); // SSE 응답 객체

function pushToSupervisor(event) {
  const data = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of subscribers) res.write(data);
}

function askSupervisor({ clientId, tester, question, context }) {
  if (!subscribers.size) {
    return Promise.resolve({ answer: null, error: '감독 에이전트 세션이 지금 연결되어 있지 않습니다. 스스로 판단하거나 테스터에게 확인 후 다시 연락드린다고 안내하세요.' });
  }
  const id = randomUUID().slice(0, 8);
  status(clientId, 'asking_supervisor');
  log(`[${tester}] 감독에게 질문 ${id}: ${question.slice(0, 80)}`);
  return new Promise((resolveAnswer) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      resolveAnswer({ answer: null, error: `감독이 ${cfg.supervisorTimeoutSec}초 안에 답하지 못했습니다. 확인 후 다시 안내드린다고 테스터에게 말하세요.` });
    }, cfg.supervisorTimeoutSec * 1000);
    const item = {
      id, clientId, tester, question, context, at: new Date().toISOString(),
      resolve: (answer) => {
        clearTimeout(timer);
        pending.delete(id);
        status(clientId, 'thinking');
        resolveAnswer({ answer });
      },
    };
    pending.set(id, item);
    pushToSupervisor({ kind: 'question', id, tester, question, context });
  });
}

// ---------------- 제어 API (127.0.0.1 전용) ----------------
async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}
const send = (res, code, data) => {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
};

const controlServer = createServer(async (req, res) => {
  if (req.headers['x-control-token'] !== CONTROL_TOKEN) return send(res, 401, { error: 'unauthorized' });
  const path = new URL(req.url, CONTROL_URL).pathname;
  try {
    if (req.method === 'POST' && path === '/status') {
      const b = await readBody(req);
      status(b.clientId, b.state, b.detail);
      return send(res, 200, { ok: true });
    }

    if (req.method === 'POST' && path === '/issue') {
      // 서브 에이전트가 이슈를 만들거나 댓글을 달았을 때
      const b = await readBody(req);
      const r = await fetch(`${cfg.apiBase}/api/issues`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.daemonToken}` },
        body: JSON.stringify(b),
      });
      if (!r.ok) log('이슈 요약 저장 실패', r.status, await r.text());
      pushToSupervisor({
        kind: 'fyi',
        text: `${b.bump ? '기존 이슈에 재현 사례 추가' : '새 이슈 등록'}: #${b.number} ${b.title} (제보: ${b.reporter}) ${b.url}`,
        issue: String(b.number),
      });
      log(`이슈 ${b.bump ? '댓글' : '등록'} #${b.number} ${b.title}`);
      return send(res, 200, { ok: true });
    }

    if (req.method === 'POST' && path === '/supervisor/ask') {
      const b = await readBody(req);
      return send(res, 200, await askSupervisor(b));
    }

    if (req.method === 'GET' && path === '/supervisor/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      res.write(': connected\n\n');
      subscribers.add(res);
      log(`감독 채널 연결됨 (${subscribers.size})`);
      // 연결 전에 쌓인 질문을 다시 보낸다
      for (const p of pending.values()) {
        res.write(`data: ${JSON.stringify({ kind: 'question', id: p.id, tester: p.tester, question: p.question, context: p.context })}\n\n`);
      }
      const keepAlive = setInterval(() => res.write(': ka\n\n'), 20000);
      req.on('close', () => {
        clearInterval(keepAlive);
        subscribers.delete(res);
        log(`감독 채널 끊김 (${subscribers.size})`);
      });
      return;
    }

    if (req.method === 'GET' && path === '/supervisor/pending') {
      return send(res, 200, [...pending.values()].map(({ resolve, ...p }) => p));
    }

    if (req.method === 'POST' && path === '/supervisor/answer') {
      const b = await readBody(req);
      const p = pending.get(b.id);
      if (!p) return send(res, 404, { error: `대기 중인 질문 ${b.id}이(가) 없습니다 (이미 답했거나 시간 초과).` });
      log(`감독 답변 ${b.id}: ${String(b.answer).slice(0, 80)}`);
      p.resolve(String(b.answer));
      return send(res, 200, { ok: true });
    }

    send(res, 404, { error: 'not found' });
  } catch (err) {
    log('제어 API 오류', err);
    send(res, 500, { error: err.message });
  }
});

controlServer.listen(cfg.controlPort, '127.0.0.1', () => {
  log(`제어 API ${CONTROL_URL}`);
  log(`서비스 ${project.service.name} · 저장소 ${project.repo} · 모노레포 ${MONOREPO}`);
  log(`감독 세션 실행: (모노레포 폴더에서) claude --mcp-config "${join(DATA, 'supervisor.mcp.json')}" --dangerously-load-development-channels server:qa-supervisor`);
  connectRelay();
});
