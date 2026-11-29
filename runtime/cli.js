#!/usr/bin/env node
// qa-hub — local runtime CLI. Run from inside a project that has .qa-hub/ (or pass --instance <dir>).
import { closeSync, existsSync, openSync, readFileSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { cp, mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { HARNESS, parseArgs, run, duration, readableCode, sleep } from './lib/util.js';
import { loadInstance, CONFIG_FILE } from './lib/instance.js';
import { hubApi } from './lib/api.js';
import { controlClient } from './lib/control.js';
import { loadContent, lintContent } from './lib/content.js';
import { createKnowledge, knowledgeWarnings } from './lib/knowledge.js';
import { waitForEvents, describe } from './lib/watch.js';
import { summarize, reportMarkdown, ticketsCsv } from './lib/report.js';
import { readTurns, summarize as usageOf, byDay, usageLine } from './lib/metrics.js';
import { fmtDate } from './lib/time.js';
import { recommendedSlots } from './lib/capacity.js';

const args = parseArgs(process.argv.slice(2));
const [cmd, ...rest] = args._;
const out = (s) => process.stdout.write(s + '\n');
const die = (s) => {
  console.error(`qa-hub: ${s}`);
  process.exit(1);
};
const inst = () => loadInstance(args.instance);

const HELP = `qa-hub — let your coding agent run human QA

Setup
  init [--name N] [--language ko|en] [--timezone Asia/Seoul] [--tracker github|builtin] [--repo owner/name] [--runner claude|codex] [--agent claude-code|codex]
  doctor                         check tools, logins, config, content, Worker, tracker
  infra secrets [--rotate]       create access/admin/daemon secrets (secrets.json in the local state folder)
  infra config --d1 ID --kv ID [--name qa-hub-x] [--origins url,url] [--assets] [--local-origin]
                                 write worker/wrangler.jsonc in the local state folder
  infra commands                 print the wrangler commands to run
  hub build [--out DIR]          build the hub site with this instance's apiBase
  hub pages --repo owner/name [--force]
                                 publish the hub site to a GitHub Pages repo (a repo qa-hub did not create needs --force)
  tracker setup [--dry-run]      GitHub labels + issue template (github tracker)
  lint                           check spec / cases / guide / knowledge
  knowledge search "words" [--source faq,decisions] [--k 5]
                                 try what sub-sessions find in the knowledge base
  knowledge stats                files, chunks and alias groups in the knowledge base
  knowledge gaps [--clear]       tester questions sub-sessions had to answer from the code, with their answers — FAQ candidates
  knowledge decisions            supervisor decisions collected so far (knowledge/decisions.md)
  knowledge promote ID --to spec|faq|known-issues [--text "..."]
                                 move a settled decision into the spec / FAQ / known issues
  publish                        upload hub content (guide, spec, areas, cases) to the Worker

Running QA
  serve [--detach]               local runtime: relay + sub-sessions + question box (keep it running; one per hub)
                                 --detach: run in the background, log to serve.log in the state folder
  stop                           stop the qa-hub serve started from this project
  watch [--once] [--batch 15m] [--timeout 10m] [--kinds question,ticket_created] [--json]
                                 print events for the supervisor (one line each). --once exits after the first event (batch)
  questions                      open questions from sub-sessions
  answer ID --decision bug|intended|undecided --note "..." [--tester-message "..."] [--by human]
  status                         overview for the developer (incl. serve, state folder, sub-session usage today)
  session reset NAME|CLIENT_ID   that tester's next message starts a new sub-session (when one is stuck)
  usage [--days 7] [--json]      sub-session turns, time, cost and failures per day and per tester
  ticket KEY STATE [--note "..."]   STATE: fix-ready | closed | open | reopened  (fix-ready asks the reporter to re-verify)
  invite NAME                    a personal access code for one tester (the name is fixed; shown once)
  invites                        personal codes: who, last used, revoked
  revoke NAME|ID                 the code stops working and the tester's open chat closes
  fixes                          fixes detected from commits ("fixes QA-3") / closed issues, held for a deploy
  deployed [--note "v1.2.3"]     the held fixes are on the test target: ask their reporters to re-check
  report [--out FILE]            end-of-QA report (markdown)
  export [--format csv|md]       export tickets

Agent integration
  mcp supervisor                 MCP server with qa_wait_for_event, qa_answer, qa_status, …
`;

async function main() {
  switch (cmd) {
    case undefined:
    case 'help':
      return out(HELP);
    case 'version':
      return out(JSON.parse(await readFile(join(HARNESS, 'package.json'), 'utf8')).version);
    case 'init':
      return init();
    case 'doctor':
      return (await import('./doctor.js')).doctor(args);
    case 'lint': {
      const i = await inst();
      const r = lintContent(await loadContent(i));
      r.warnings.push(...knowledgeWarnings(i));
      r.errors.forEach((e) => out(`error: ${e}`));
      r.warnings.forEach((w) => out(`warning: ${w}`));
      out(r.errors.length ? `${r.errors.length} error(s)` : 'ok');
      return process.exit(r.errors.length ? 1 : 0);
    }
    case 'publish': {
      const i = await inst();
      const content = await loadContent(i);
      const r = lintContent(content);
      r.warnings.forEach((w) => out(`warning: ${w}`));
      if (r.errors.length) die(`fix lint errors first:\n  ${r.errors.join('\n  ')}`);
      await hubApi(i).put('/api/hub', { ...content, publishedAt: new Date().toISOString() });
      return out(`published: ${content.cases.length} cases, ${content.areas.length} areas, spec ${content.spec.length} chars`);
    }
    case 'knowledge':
      return knowledge(rest);
    case 'infra':
      return infra(rest[0]);
    case 'hub':
      return hub(rest[0]);
    case 'tracker': {
      if (rest[0] !== 'setup') die('usage: qa-hub tracker setup [--dry-run]');
      const i = await inst();
      const { createTracker } = await import('./trackers/index.js');
      const t = createTracker(i, { post: async () => ({}), patch: async () => ({}), get: async () => ({}) });
      for (const line of await t.setup({ dryRun: Boolean(args['dry-run']) })) out(line);
      return;
    }
    case 'serve': {
      const i = await inst();
      const running = await serveRunning(i);
      if (running) die(`qa-hub serve is already running for this project (pid ${running.pid}). Stop it first: qa-hub stop`);
      if (args.detach) return detach(i);
      return (await import('./serve.js')).serve(i);
    }
    case 'stop': {
      const i = await inst();
      const running = await serveRunning(i);
      if (!running) {
        if (existsSync(i.state('control.json'))) unlinkSync(i.state('control.json')); // left by a serve that is gone
        return out('qa-hub serve is not running for this project');
      }
      try {
        process.kill(running.pid);
      } catch (e) {
        die(`could not stop pid ${running.pid}: ${e.message}`);
      }
      try {
        unlinkSync(i.state('control.json'));
      } catch {
        /* already removed by serve */
      }
      return out(`stopped qa-hub serve (pid ${running.pid})`);
    }
    case 'watch':
      return watch();
    case 'questions': {
      const list = await (await controlClient(await inst())).get('/questions');
      return out(list.length ? list.map((q) => describe({ kind: 'question', ...q })).join('\n\n') : 'no open questions');
    }
    case 'answer': {
      const id = rest[0];
      if (!id || !['bug', 'intended', 'undecided'].includes(args.decision)) die('usage: qa-hub answer ID --decision bug|intended|undecided --note "..."');
      const ctl = await controlClient(await inst());
      await ctl.post('/questions/answer', {
        id, decision: args.decision, note: args.note ?? '', testerMessage: args['tester-message'], decidedBy: args.by === 'human' ? 'human' : 'agent',
      });
      return out(`answered ${id} (${args.decision}); the sub-session is resuming with the tester`);
    }
    case 'status': {
      const i = await inst();
      const running = await serveRunning(i);
      out(running ? `serve: running (pid ${running.pid}) — log ${i.state('serve.log')} if started with --detach` : 'serve: NOT running — start it: qa-hub serve --detach');
      out(`state: ${i.stateDir}`);
      const o = await overview(i);
      out(summarize(o));
      const turns = readTurns(i.state('turns.jsonl'));
      if (turns.length) out(usageLine(usageOf(turns, { day: fmtDate() }), i.config.subsession?.budget));
      const gaps = await createKnowledge(i).gaps();
      if (gaps.length) out(`Knowledge gaps: ${gaps.length} tester question(s) answered from the code — add them to the FAQ (qa-hub knowledge gaps)`);
      return;
    }
    case 'session': {
      const who = rest.slice(1).join(' ').trim();
      if (rest[0] !== 'reset' || !who) die('usage: qa-hub session reset <tester name|client id>');
      const i = await inst();
      let reset;
      if (await serveRunning(i)) ({ reset } = await (await controlClient(i)).post('/sessions/reset', { tester: who }));
      else {
        const file = i.state('sessions.json');
        const sessions = existsSync(file) ? JSON.parse(await readFile(file, 'utf8')) : {};
        reset = Object.keys(sessions).filter((id) => id === who || sessions[id].name === who).map((id) => ({ clientId: id, name: sessions[id].name }));
        reset.forEach((x) => delete sessions[x.clientId]);
        if (reset.length) await writeFile(file, JSON.stringify(sessions, null, 2));
      }
      if (!reset.length) die(`no sub-session for "${who}" (names: qa-hub usage)`);
      return out(`reset: ${reset.map((x) => `${x.name} (${x.clientId})`).join(', ')} — the next message starts a new sub-session; the chat history stays`);
    }
    case 'invite': {
      const name = rest.join(' ').trim();
      if (!name) die('usage: qa-hub invite <tester name>');
      const i = await inst();
      const r = await hubApi(i).post('/api/invites', { name });
      const site = i.config.hub?.siteUrl ?? i.config.hub?.apiBase;
      out(`personal code for ${r.name}: ${r.code}   (id ${r.id} — shown once; not stored locally)`);
      out(`send it with the hub link: ${site}`);
      if (i.config.hub?.sharedCode !== false) out('the shared access code still works too; set hub.sharedCode: false and publish to allow personal codes only');
      return;
    }
    case 'invites': {
      const list = await hubApi(await inst()).get('/api/invites');
      if (!list.length) return out('no personal codes (qa-hub invite <name>)');
      return out(list.map((x) => `${x.id}  ${x.name.padEnd(12)} created ${x.createdAt.slice(0, 10)}  ${x.revokedAt ? `REVOKED ${x.revokedAt.slice(0, 10)}` : `last used ${x.lastUsed?.slice(0, 16) ?? '-'}`}`).join('\n'));
    }
    case 'revoke': {
      const target = rest.join(' ').trim();
      if (!target) die('usage: qa-hub revoke <name|id>');
      const api = hubApi(await inst());
      const hits = (await api.get('/api/invites')).filter((x) => !x.revokedAt && (x.id === target || x.name === target));
      if (!hits.length) die(`no active personal code for "${target}" (qa-hub invites)`);
      for (const x of hits) await api.del(`/api/invites/${x.id}`);
      return out(`revoked: ${hits.map((x) => `${x.name} (${x.id})`).join(', ')}`);
    }
    case 'fixes': {
      const list = await (await controlClient(await inst())).get('/fixes');
      if (!list.length) return out('no held fixes (reverify.on = "merge" asks right away; see qa-hub watch for FIX DETECTED)');
      return out(list.map((p) => `${p.key}  ${p.source}  (${p.at.slice(0, 16)})`).join('\n'));
    }
    case 'deployed': {
      const { released } = await (await controlClient(await inst())).post('/fixes/release', { note: args.note });
      return out(released.length ? `asked to re-check: ${released.map((p) => p.key).join(', ')}` : 'no held fixes');
    }
    case 'usage': {
      const i = await inst();
      const turns = readTurns(i.state('turns.jsonl'));
      const sessions = existsSync(i.state('sessions.json')) ? JSON.parse(await readFile(i.state('sessions.json'), 'utf8')) : {};
      const names = Object.fromEntries(Object.entries(sessions).map(([id, s]) => [id, s.name]));
      const days = byDay(turns, Number(args.days) || 7);
      const today = usageOf(turns, { day: fmtDate(), names });
      if (args.json) return out(JSON.stringify({ today, days, budget: i.config.subsession?.budget ?? null }, null, 2));
      if (!turns.length) return out('no sub-session turns yet');
      const sec = (ms) => `${Math.round(ms / 100) / 10}s`;
      const amount = (x) => (x.costUsd ? `$${x.costUsd}` : `${x.tokens.toLocaleString('en')} tok`);
      out('day         turns  failed  cost/tokens      median   p90   testers');
      for (const d of days) out(`${d.day}  ${String(d.turns).padStart(5)}  ${String(d.failed).padStart(6)}  ${amount(d).padEnd(15)}  ${sec(d.msMedian).padStart(6)}  ${sec(d.msP90).padStart(5)}  ${d.testers}`);
      if (today.testers.length) {
        out(`\ntoday by tester${i.config.subsession?.budget ? ` (budget ${JSON.stringify(i.config.subsession.budget)})` : ''}`);
        for (const x of today.testers) out(`  ${x.name.padEnd(12)} ${String(x.turns).padStart(3)} turns  ${amount(x).padEnd(14)} ${sec(x.msMedian)} median${x.failed ? `  ${x.failed} failed` : ''}`);
      }
      if (today.lastError) out(`\nlast failure: ${today.lastError}`);
      return;
    }
    case 'ticket': {
      const [key, state] = rest;
      if (!key || !['fix-ready', 'closed', 'open', 'reopened'].includes(state)) die('usage: qa-hub ticket KEY fix-ready|closed|open|reopened [--note "..."]');
      const ctl = await controlClient(await inst());
      await ctl.post('/tickets/state', { key, state, note: args.note });
      return out(`${key} → ${state}${state === 'fix-ready' ? ' (the reporter will be asked to re-verify)' : ''}`);
    }
    case 'report': {
      const i = await inst();
      const md = reportMarkdown(await overview(i), await loadContent(i));
      const file = resolve(args.out ?? join(i.dir, 'qa-report.md'));
      await writeFile(file, md);
      return out(`report written: ${file}`);
    }
    case 'export': {
      const i = await inst();
      const o = await overview(i);
      const fmt = args.format ?? 'csv';
      const file = join(i.dir, `tickets.${fmt === 'md' ? 'md' : 'csv'}`);
      await writeFile(file, fmt === 'md' ? reportMarkdown(o, await loadContent(i)) : ticketsCsv(o.tickets));
      return out(`exported ${o.tickets.length} tickets: ${file}`);
    }
    case 'mcp':
      if (rest[0] !== 'supervisor') die('usage: qa-hub mcp supervisor');
      return (await import('./mcp/supervisor.js')).supervisorMcp(await inst());
    default:
      die(`unknown command "${cmd}". Run "qa-hub help".`);
  }
}

/** The serve of this project, if one is running and answers on its control port: { pid } */
async function serveRunning(i) {
  if (!existsSync(i.state('control.json'))) return null;
  try {
    const ctl = await controlClient(i);
    await ctl.get('/info');
    return { pid: JSON.parse(await readFile(i.state('control.json'), 'utf8')).pid };
  } catch {
    return null; // stale control.json from a serve that is gone
  }
}

/** serve --detach: start serve as a background process that outlives this shell, logging to serve.log */
async function detach(i) {
  const logFile = i.state('serve.log');
  try {
    if (statSync(logFile).size > 5e6) renameSync(logFile, `${logFile}.1`);
  } catch {
    /* no log yet */
  }
  const fd = openSync(logFile, 'a');
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'serve', ...(args.instance ? ['--instance', args.instance] : [])], {
    cwd: process.cwd(), detached: true, stdio: ['ignore', fd, fd], windowsHide: true,
  });
  closeSync(fd);
  let exited = null;
  child.on('exit', (code) => (exited = code));
  child.unref();
  for (let t = 0; t < 120 && exited === null; t++) {
    await sleep(500);
    const r = await serveRunning(i);
    if (r?.pid === child.pid) {
      out(`qa-hub serve started in the background (pid ${child.pid})`);
      out(`log: ${logFile}`);
      out('check: qa-hub status · stop: qa-hub stop');
      process.exit(0);
    }
  }
  const tail = readFileSync(logFile, 'utf8').trim().split('\n').slice(-15).join('\n');
  die(`${exited === null ? 'serve did not answer within 60 s' : `serve exited (code ${exited})`}. Last lines of ${logFile}:\n${tail}`);
}

async function overview(i) {
  try {
    return await (await controlClient(i)).get('/overview');
  } catch {
    return hubApi(i).get('/api/admin/overview'); // serve not running: ask the Worker directly
  }
}

// ---------------- init ----------------
async function init() {
  const dir = resolve(args.instance ?? '.qa-hub');
  if (existsSync(join(dir, CONFIG_FILE))) die(`${dir} already has ${CONFIG_FILE}`);
  await mkdir(dir, { recursive: true });
  await cp(join(HARNESS, 'templates', 'instance'), dir, { recursive: true, force: false });
  const file = join(dir, CONFIG_FILE);
  const cfg = JSON.parse(await readFile(file, 'utf8'));
  if (args.name) cfg.service.name = args.name;
  if (args.language) cfg.language = args.language;
  cfg.timezone = args.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';
  if (args.tracker) cfg.tracker = args.tracker === 'github' ? { type: 'github', repo: args.repo ?? '<owner/name>' } : { type: 'builtin' };
  if (args.runner) cfg.subsession.runner = args.runner;
  cfg.subsession.maxConcurrent = recommendedSlots(); // from this PC's RAM (lib/capacity.js)
  if (args.agent) {
    cfg.supervisor.agent = args.agent;
    cfg.supervisor.wake = args.agent === 'claude-code' ? 'background' : 'wait-loop';
  }
  await writeFile(file, JSON.stringify(cfg, null, 2) + '\n');
  out(`created ${relative(process.cwd(), dir) || dir}/ — next: fill spec.md, cases.yml, guide.md and ${CONFIG_FILE}, then "qa-hub doctor"`);
}

// ---------------- infra ----------------
async function infra(sub) {
  const i = await inst();
  const slug = (i.config.service?.name ?? 'service').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'service';
  const name = args.name ?? i.config.hub?.workerName ?? `qa-hub-${slug}`;
  const workerDir = i.state('worker');

  if (sub === 'secrets') {
    const gen = (n) => randomBytes(n).toString('hex');
    const s = { ...i.secrets };
    if (args.rotate || !s.accessCode) s.accessCode = `${slug.slice(0, 12)}-${readableCode(3)}`;
    if (args.rotate || !s.adminCode) s.adminCode = `admin-${readableCode(4)}`;
    if (args.rotate || !s.daemonToken) s.daemonToken = gen(24);
    await i.saveSecrets(s);
    await mkdir(workerDir, { recursive: true });
    const bulk = join(workerDir, 'secrets.json');
    await writeFile(bulk, JSON.stringify({ ACCESS_CODE: s.accessCode, ADMIN_CODE: s.adminCode, DAEMON_TOKEN: s.daemonToken }));
    out(`secrets saved in ${i.state('secrets.json')} (gitignored)`);
    out(`upload with: wrangler secret bulk "${bulk}" --config "${join(workerDir, 'wrangler.jsonc')}"`);
    out('share the ACCESS code with testers (or give each one a personal code: qa-hub invite <name>) and keep the ADMIN code');
    out('for the developer view (both are in secrets.json).');
    return;
  }

  if (sub === 'config') {
    if (!args.d1 || !args.kv) die('usage: qa-hub infra config --d1 <database_id> --kv <namespace_id> [--origins https://owner.github.io] [--assets]');
    await mkdir(workerDir, { recursive: true });
    const rel = (p) => relative(workerDir, p).replace(/\\/g, '/');
    const origins = String(args.origins ?? i.config.hub?.siteOrigin ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const conf = {
      name,
      main: rel(join(HARNESS, 'worker', 'src', 'index.js')),
      compatibility_date: '2025-11-01',
      observability: { enabled: true },
      durable_objects: { bindings: [{ name: 'RELAY', class_name: 'Relay' }] },
      migrations: [{ tag: 'v1', new_sqlite_classes: ['Relay'] }],
      d1_databases: [{ binding: 'DB', database_name: name, database_id: args.d1 }],
      kv_namespaces: [{ binding: 'SHOTS', id: args.kv }],
      // --local-origin: also allow a hub served from http://localhost:5500 (trying hub pages locally)
      vars: { ALLOWED_ORIGINS: [...origins, ...(args['local-origin'] ? ['http://localhost:5500'] : [])].join(',') },
      ...(args.assets ? { assets: { directory: rel(join(workerDir, '..', 'hub-dist')), binding: 'ASSETS', run_worker_first: ['/api/*', '/ws', '/shots/*'] } } : {}),
    };
    await writeFile(join(workerDir, 'wrangler.jsonc'), JSON.stringify(conf, null, 2));
    i.config.hub = { ...(i.config.hub ?? {}), workerName: name, ...(args.assets ? { mode: 'worker-assets' } : {}) };
    await writeFile(join(i.dir, CONFIG_FILE), JSON.stringify(i.config, null, 2) + '\n');
    out(`wrote ${join(workerDir, 'wrangler.jsonc')}`);
    if (args.assets) out('assets mode: run "qa-hub hub build" before deploying; the hub will be served at the Worker URL.');
    return;
  }

  if (sub === 'commands') {
    const conf = join(workerDir, 'wrangler.jsonc');
    const schema = join(HARNESS, 'worker', 'schema.sql');
    out(`# run in a shell where wrangler works (Windows ARM64: use WSL and /mnt/c/... paths)
wrangler login
wrangler d1 create ${name}
wrangler kv namespace create ${name}-shots
qa-hub infra config --d1 <database_id> --kv <namespace_id> --origins <hub site origin, e.g. https://OWNER.github.io>
qa-hub infra secrets
wrangler d1 execute ${name} --remote --file "${schema}" --config "${conf}"
${i.config.hub?.mode === 'worker-assets' ? 'qa-hub hub build\n' : ''}wrangler deploy --config "${conf}"
wrangler secret bulk "${join(workerDir, 'secrets.json')}" --config "${conf}"
# then set hub.apiBase in ${CONFIG_FILE} to the https://${name}.<subdomain>.workers.dev URL`);
    return;
  }
  die('usage: qa-hub infra secrets | config | commands');
}

// ---------------- hub site ----------------
async function hub(sub) {
  const i = await inst();
  const apiBase = i.config.hub?.apiBase ?? '';
  const outDir = resolve(args.out ?? i.state('hub-dist'));

  async function build() {
    await mkdir(outDir, { recursive: true });
    for (const f of await readdir(join(HARNESS, 'hub'))) await cp(join(HARNESS, 'hub', f), join(outDir, f), { recursive: true });
    const sameOrigin = i.config.hub?.mode === 'worker-assets';
    await writeFile(join(outDir, 'config.js'), `window.QA_CONFIG = ${JSON.stringify({ apiBase: sameOrigin ? '' : apiBase })};\n`);
    // Content security policy: only this hub's scripts, and only the Worker (HTTP + WebSocket) to talk to
    const api = /^https?:\/\//.test(apiBase) ? new URL(apiBase) : null;
    const csp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'self'; " +
      `img-src 'self' data: blob:${api ? ` ${api.origin}` : ''}; connect-src 'self'${api ? ` ${api.origin} ${api.origin.replace(/^http/, 'ws')}` : ''}`;
    // Worker static assets (and Cloudflare Pages) read _headers; GitHub Pages cannot send headers, so the pages carry a <meta> too
    await writeFile(join(outDir, '_headers'), `/*\n  Content-Security-Policy: ${csp}; frame-ancestors 'none'\n  X-Frame-Options: DENY\n` +
      '  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n');
    for (const page of ['index.html', 'admin.html']) {
      const f = join(outDir, page);
      const html = await readFile(f, 'utf8');
      await writeFile(f, html.replace('<meta charset="utf-8" />', `<meta charset="utf-8" />\n  <meta http-equiv="Content-Security-Policy" content="${csp}" />`));
    }
    return outDir;
  }

  if (sub === 'build') {
    await build();
    return out(`hub built: ${outDir}`);
  }

  if (sub === 'pages') {
    const repo = args.repo ?? i.config.hub?.pagesRepo;
    if (!repo) die('usage: qa-hub hub pages --repo owner/name');
    if (!apiBase || apiBase.includes('<')) die('set hub.apiBase first');
    await build();
    await mkdir(join(outDir, '.github', 'workflows'), { recursive: true });
    await writeFile(join(outDir, '.github', 'workflows', 'pages.yml'), PAGES_WORKFLOW);
    await writeFile(join(outDir, 'README.md'), `# QA hub\n\nGenerated by qa-hub. Do not edit by hand — run \`qa-hub hub pages\` again.\n`);
    const exists = await run('gh', ['repo', 'view', repo, '--json', 'name']).then(() => true, () => false);
    // the push below replaces the repo's main branch: refuse a repo that is not a qa-hub site (e.g. the project itself)
    if (exists && !existsSync(join(outDir, '.git')) && !args.force) {
      const marker = await run('gh', ['api', `repos/${repo}/contents/README.md`, '-H', 'Accept: application/vnd.github.raw'])
        .then((t) => t.includes('Generated by qa-hub'), () => false);
      if (!marker) die(`${repo} already exists and does not look like a qa-hub site. "hub pages" would overwrite its main branch.\n` +
        'Use a new repo name (for example <project>-qa-hub), or pass --force if this repo really is only for the hub.');
    }
    if (!exists) {
      await run('gh', ['repo', 'create', repo, args.private ? '--private' : '--public', '--description', 'QA hub (generated by qa-hub)']);
      out(`created ${repo}`);
    }
    const git = (...a) => run('git', a, { cwd: outDir });
    if (!existsSync(join(outDir, '.git'))) {
      await git('init', '-b', 'main');
      await git('remote', 'add', 'origin', `https://github.com/${repo}.git`);
    }
    await git('add', '-A');
    await git('commit', '-m', 'Update QA hub').catch(() => {});
    await git('push', '-u', 'origin', 'main', '--force');
    await run('gh', ['api', '-X', 'POST', `repos/${repo}/pages`, '-f', 'build_type=workflow']).catch(() => {});
    const [owner, rname] = repo.split('/');
    const url = `https://${owner.toLowerCase()}.github.io/${rname}/`;
    i.config.hub = { ...(i.config.hub ?? {}), pagesRepo: repo, siteUrl: url, siteOrigin: `https://${owner.toLowerCase()}.github.io` };
    await writeFile(join(i.dir, CONFIG_FILE), JSON.stringify(i.config, null, 2) + '\n');
    out(`pushed to ${repo}. Pages: ${url} (first deploy takes ~1 minute)`);
    out(`make sure ALLOWED_ORIGINS includes https://${owner.toLowerCase()}.github.io (qa-hub infra config --origins ...) and redeploy the Worker`);
    return;
  }
  die('usage: qa-hub hub build | pages --repo owner/name');
}

const PAGES_WORKFLOW = `name: Deploy QA hub
on:
  push: { branches: [main] }
  workflow_dispatch:
permissions: { contents: read, pages: write, id-token: write }
concurrency: { group: pages, cancel-in-progress: true }
jobs:
  deploy:
    runs-on: ubuntu-latest
    environment: { name: github-pages, url: "\${{ steps.d.outputs.page_url }}" }
    steps:
      - uses: actions/checkout@v4
      - uses: actions/configure-pages@v5
      - uses: actions/upload-pages-artifact@v3
        with: { path: . }
      - id: d
        uses: actions/deploy-pages@v4
`;

// ---------------- knowledge ----------------
async function knowledge([sub, ...words]) {
  const i = await inst();
  const kb = createKnowledge(i);
  switch (sub) {
    case 'search': {
      if (!words.length) die('usage: qa-hub knowledge search "words" [--source faq,decisions] [--k 5]');
      const hits = await kb.search(words.join(' '), { k: Number(args.k) || 5, sources: args.source ? String(args.source).split(',') : undefined });
      if (!hits.length) return out('no match');
      return out(hits.map((h) => `── [${h.source}] ${h.title}  (${h.file})  score ${h.score} · coverage ${h.coverage}\n${h.text}`).join('\n\n'));
    }
    case 'stats':
      return out(JSON.stringify(await kb.stats(), null, 2));
    case 'gaps': {
      if (args.clear) {
        await kb.clearGaps();
        return out('knowledge gaps cleared');
      }
      const list = await kb.gaps();
      if (!list.length) return out('no gaps: sub-sessions found every tester question in the knowledge base');
      out(`${list.length} tester question(s) the knowledge base could not answer (sub-sessions answered from the code).`);
      out('Check each answer, add it to knowledge/faq.md (or the tester\'s words to aliases.yml), then: qa-hub knowledge gaps --clear\n');
      return out(list.map((g) => `${String(g.count).padStart(3)}×  ${g.question}\n      answer: ${g.answer || '-'}${g.foundIn ? `\n      found in: ${g.foundIn}` : ''}`).join('\n'));
    }
    case 'decisions': {
      const list = await kb.decisions();
      if (!list.length) return out('no decisions in knowledge/decisions.md');
      return out(list.map((d) => `${d.id}  ${d.date}  ${d.decision}  ${d.question}${d.note && d.note !== '-' ? `\n    note: ${d.note}` : ''}`).join('\n'));
    }
    case 'promote': {
      const id = words[0];
      if (!id || !args.to) die('usage: qa-hub knowledge promote <question id> --to spec|faq|known-issues [--text "the rule as it should read"]');
      const r = await kb.promote(id, { to: args.to, text: args.text });
      out(`${id} → ${r.file}: ${r.text}`);
      out('removed from knowledge/decisions.md, kept in .qa-hub/decisions-archive.md');
      if (args.to === 'spec') out('the spec changed: run "qa-hub publish" so testers see it');
      return;
    }
    default:
      die('usage: qa-hub knowledge search "words" | stats | gaps [--clear] | decisions | promote <id> --to spec|faq|known-issues [--text "..."]');
  }
}

// ---------------- watch ----------------
async function watch() {
  const i = await inst();
  const ctl = await controlClient(i);
  const batch = i.config.supervisor?.batch;
  const batchMs = args.batch ? duration(args.batch, 0) : batch && batch !== 'immediate' ? duration(batch, 0) : 0;
  const kinds = args.kinds ? String(args.kinds).split(',') : undefined;
  const print = (e) => out(args.json ? JSON.stringify(e) : `[qa-hub] ${describe(e)}`);
  const got = await waitForEvents(ctl, i.state('watch-cursor.json'), {
    once: Boolean(args.once),
    batchMs,
    timeoutMs: args.timeout ? duration(args.timeout, 0) : undefined,
    kinds,
    onEvent: print,
  });
  if (args.once && !got.length) out('[qa-hub] no events (timeout)');
}

main().catch((e) => die(e.message));
