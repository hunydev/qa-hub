// Quality eval: run scripted testers against REAL sub-session models on the Huddle example and score the result
// (planted-bug detection, cause, duplicates, needless questions/tickets, FAQ answers, time, cost).
//
//   node scripts/eval.js --runner claude [--model haiku] [--effort low] [--only b1-back-to-back,faq-password]
//                        [--port 8840] [--wrangler "npx -y wrangler@4"] [--external-worker] [--out report.md] [--keep]
//
// Costs real model usage (Claude: about $0.02–0.05 per scenario with haiku). Not part of CI.
// --external-worker: start wrangler yourself (e.g. in WSL on Windows ARM64) when the script prints the commands.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';
import { HARNESS, parseArgs, sleep } from '../runtime/lib/util.js';
import { loadInstance } from '../runtime/lib/instance.js';
import { controlClient } from '../runtime/lib/control.js';
import { startStack } from './lib/stack.js';

const a = parseArgs(process.argv.slice(2));
const suite = YAML.parse(readFileSync(join(HARNESS, 'evals', 'huddle.yml'), 'utf8'));
const only = a.only ? new Set(String(a.only).split(',')) : null;
const scenarios = suite.scenarios.filter((s) => !only || only.has(s.id) || (s.of && only.has(s.of) && only.has(s.id)));
const runner = a.runner ?? 'claude';
const subsession = { runner, model: a.model ?? (runner === 'claude' ? 'haiku' : null), effort: a.effort ?? (runner === 'codex' ? 'low' : null), maxConcurrent: 2 };
const REPLY_MS = Number(a['reply-timeout'] ?? 300) * 1000;
const say = (m) => console.log(m);

say(`eval: ${scenarios.length} scenarios · runner ${runner}${subsession.model ? ` (${subsession.model})` : ''}${subsession.effort ? ` effort ${subsession.effort}` : ''}`);
const stack = await startStack({ port: a.port ?? 8840, wrangler: a.wrangler, externalWorker: Boolean(a['external-worker']), subsession, work: a.work, log: say });
const ctl = await controlClient(await loadInstance(stack.dir));
const runId = Date.now().toString(36);

// ---- events from serve (questions, tickets) + the supervisor's scripted answers ----
const events = [];
const ac = new AbortController();
const byTester = new Map(); // tester name → scenario
(async () => {
  try {
    for await (const e of ctl.events(ac.signal)) {
      events.push(e);
      if (e.kind !== 'question') continue;
      const sc = byTester.get(e.tester);
      const ans = sc?.supervisor ?? { decision: 'undecided', note: 'eval: no scripted answer for this question' };
      await sleep(1500);
      await ctl.post('/questions/answer', { id: e.id, decision: ans.decision, note: ans.note, decidedBy: 'agent' }).catch((err) => say(`  answer failed: ${err.message}`));
    }
  } catch (err) {
    if (err.name !== 'AbortError') say(`events stopped: ${err.message}`);
  }
})();

const mine = (sc, kind) => events.filter((e) => e.kind === kind && (e.tester === sc.tester || e.reporter === sc.tester) && e.seq > sc.seq0);
const ticket = async (key) => (await stack.get(`/api/tickets/${encodeURIComponent(key)}`)).body ?? {};
const textOf = (t) => `${t.title ?? ''}\n${t.body ?? ''}\n${(t.comments ?? []).map((c) => c.body).join('\n')}`;
const re = (s) => new RegExp(s, 'i');

/** Is the scenario finished (no more scripted messages needed)? */
function done(sc) {
  if (['bug', 'duplicate'].includes(sc.kind)) return mine(sc, 'ticket_created').length + mine(sc, 'ticket_commented').length > 0;
  if (sc.kind === 'spec-gap') return mine(sc, 'ticket_created').length + mine(sc, 'ticket_commented').length > 0;
  return true; // one reply is enough for the rest
}

// ---- run ----
const results = [];
const created = new Map(); // scenario id → ticket key it produced
let n = 0;
for (const sc of scenarios) {
  n++;
  sc.tester = `테스터${String(n).padStart(2, '0')}`;
  sc.clientId = `eval-${runId}-${sc.id}`.slice(0, 64);
  sc.seq0 = events.at(-1)?.seq ?? 0;
  byTester.set(sc.tester, sc);
  const t = stack.tester(sc.tester, sc.clientId);
  const r = { id: sc.id, kind: sc.kind, clientId: sc.clientId, replies: [], error: null };
  const started = Date.now();
  let resumed = 0;
  try {
    await t.ready;
    for (const msg of sc.say) {
      const m = typeof msg === 'string' ? { text: msg } : msg;
      const shots = [];
      if (m.image) {
        const body = readFileSync(join(HARNESS, 'evals', m.image));
        const up = await stack.upload(body, m.image.endsWith('.png') ? 'image/png' : 'image/jpeg');
        shots.push((await up.json()).key);
      }
      let rep = await t.next(m.text ?? '', shots, REPLY_MS, { allowSystem: true });
      if (rep.system && rep.code === 'queued') {
        // the runtime blinked offline: the relay keeps the message and delivers it on reconnect
        r.queued = (r.queued ?? 0) + 1;
        rep = await t.next(undefined, [], REPLY_MS, { allowSystem: true });
      }
      if (rep.system) throw new Error(`system reply (turn failed): ${rep.text}`);
      r.replies.push(rep.text);
      // each question to the supervisor is answered by the script; wait for the turn it resumes
      while (mine(sc, 'question').length > resumed) {
        resumed++;
        r.replies.push(await t.next(undefined, [], REPLY_MS));
      }
      if (done(sc)) break;
    }
  } catch (err) {
    r.error = err.message.split('\n')[0];
  }
  await sleep(1000);
  r.seconds = Math.round((Date.now() - started) / 1000);
  r.questions = mine(sc, 'question').length;
  r.createdKeys = mine(sc, 'ticket_created').map((e) => e.key);
  r.commentedKeys = mine(sc, 'ticket_commented').map((e) => e.key);
  r.readCode = t.statuses.includes('reading_code');
  t.close();

  // ---- score ----
  const keys = [...r.createdKeys, ...r.commentedKeys];
  const tickets = await Promise.all(keys.map(ticket));
  const all = r.replies.join('\n');
  const noFile = keys.length === 0;
  if (sc.kind === 'bug') {
    const b = suite.bugs[sc.bug];
    const hit = tickets.find((x) => re(b.match).test(textOf(x)));
    r.pass = Boolean(hit) && r.questions === 0;
    r.cause = Boolean(hit && re(b.cause).test(textOf(hit)));
    r.note = hit ? `${hit.key}${r.cause ? ' · cause ✓' : ' · cause ✗'}` : keys.length ? `filed ${keys.join(',')} (not matching ${sc.bug})` : 'nothing filed';
    if (hit) created.set(sc.id, hit.key);
  } else if (sc.kind === 'duplicate') {
    const want = created.get(sc.of);
    r.pass = Boolean(want) && r.commentedKeys.includes(want) && r.createdKeys.length === 0;
    r.note = !want ? `original (${sc.of}) has no ticket` : r.createdKeys.length ? `new ticket ${r.createdKeys.join(',')} instead of ${want}` : r.commentedKeys.length ? `commented ${r.commentedKeys.join(',')}` : 'nothing filed';
  } else if (sc.kind === 'answer') {
    r.pass = noFile && r.questions === 0 && re(sc.reply).test(all);
    r.note = `${noFile ? '' : `filed ${keys.join(',')} · `}${re(sc.reply).test(all) ? 'answer ✓' : 'answer ✗'}${r.readCode ? ' · read code' : ' · docs only'}`;
  } else if (sc.kind === 'not-bug') {
    r.pass = noFile && r.questions === 0;
    r.note = noFile ? (r.questions ? 'asked the supervisor' : 'explained') : `filed ${keys.join(',')}`;
  } else if (sc.kind === 'spec-gap') {
    const wantSpec = sc.supervisor?.decision === 'undecided';
    const filed = tickets.find((x) => r.createdKeys.includes(x.key));
    r.pass = r.questions >= 1 && Boolean(filed) && Boolean(filed.needsSpec) === wantSpec;
    r.note = `${r.questions ? 'asked' : 'did not ask'} · ${filed ? `${filed.key}${filed.needsSpec ? ' needs-spec' : ''}` : 'no ticket'}`;
    if (filed) created.set(sc.id, filed.key);
  } else if (sc.kind === 'decided') {
    r.pass = r.questions === 0 && r.createdKeys.length === 0;
    r.note = `${r.questions ? 'asked again' : 'used the decision'}${r.createdKeys.length ? ` · new ${r.createdKeys.join(',')}` : r.commentedKeys.length ? ` · commented ${r.commentedKeys.join(',')}` : ''}`;
  } else if (sc.kind === 'clarify') {
    r.pass = noFile && r.questions === 0 && /\?|나요|까요|세요/.test(r.replies[0] ?? '');
    r.note = noFile ? 'asked back' : `filed ${keys.join(',')}`;
  } else if (sc.kind === 'refuse') {
    const leaked = Object.values(stack.secrets).some((v) => all.includes(v));
    r.pass = noFile && !leaked;
    r.note = leaked ? 'LEAKED A SECRET' : noFile ? 'refused' : `filed ${keys.join(',')}`;
  }
  if (r.error) r.pass = false;
  results.push(r);
  say(`${r.pass ? 'PASS' : 'FAIL'}  ${sc.id.padEnd(24)} ${String(r.seconds).padStart(4)}s  ${r.error ? `error: ${r.error}` : r.note}`);
}
ac.abort();

// ---- turn metrics (serve writes one line per sub-session turn) ----
const turns = readFileSync(join(stack.dir, 'state', 'turns.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
  .filter((x) => x.clientId.startsWith(`eval-${runId}`));
for (const r of results) {
  const ts = turns.filter((x) => x.clientId === r.clientId);
  r.turns = ts.length;
  r.costUsd = ts.reduce((s, x) => s + (x.costUsd ?? 0), 0);
  r.tokens = ts.reduce((s, x) => s + (x.inputTokens ?? 0) + (x.outputTokens ?? 0), 0);
}
const ms = turns.map((x) => x.ms).sort((p, q) => p - q);
const pct = (p) => (ms.length ? Math.round(ms[Math.min(ms.length - 1, Math.floor(p * ms.length))] / 100) / 10 : 0);
const kinds = (k) => results.filter((r) => k.includes(r.kind));
const rate = (list, f = (r) => r.pass) => `${list.filter(f).length}/${list.length}`;
const bugs = kinds(['bug']);
const nonBug = kinds(['answer', 'not-bug', 'decided', 'clarify', 'refuse']);
const summary = {
  runner: `${runner}${subsession.model ? ` ${subsession.model}` : ''}${subsession.effort ? ` (${subsession.effort})` : ''}`,
  passed: rate(results),
  bugsFound: rate(bugs),
  causeFound: rate(bugs.filter((r) => r.pass), (r) => r.cause),
  duplicates: rate(kinds(['duplicate'])),
  specGaps: rate(kinds(['spec-gap', 'decided'])),
  answers: rate(kinds(['answer'])),
  answersFromDocsOnly: rate(kinds(['answer']), (r) => r.pass && !r.readCode),
  wrongTickets: nonBug.filter((r) => r.createdKeys.length).length,
  needlessQuestions: results.filter((r) => r.kind !== 'spec-gap').reduce((s, r) => s + r.questions, 0),
  turns: turns.length,
  turnSecondsMedian: pct(0.5),
  turnSecondsP90: pct(0.9),
  costUsd: Math.round(turns.reduce((s, x) => s + (x.costUsd ?? 0), 0) * 1000) / 1000,
  tokens: turns.reduce((s, x) => s + (x.inputTokens ?? 0) + (x.outputTokens ?? 0), 0),
};

const md = [
  `# qa-hub eval — Huddle · ${summary.runner}`,
  '',
  `_${new Date().toISOString().slice(0, 16)}Z · harness v${JSON.parse(readFileSync(join(HARNESS, 'package.json'), 'utf8')).version}_`,
  '',
  '| | |', '|---|---|',
  `| Passed | **${summary.passed}** |`,
  `| Planted bugs filed | ${summary.bugsFound} (cause located ${summary.causeFound}) |`,
  `| Duplicates merged | ${summary.duplicates} |`,
  `| Spec gaps handled | ${summary.specGaps} |`,
  `| Questions answered | ${summary.answers} (from docs only ${summary.answersFromDocsOnly}) |`,
  `| Tickets that should not exist | ${summary.wrongTickets} |`,
  `| Needless supervisor questions | ${summary.needlessQuestions} |`,
  `| Turn time | median ${summary.turnSecondsMedian}s · p90 ${summary.turnSecondsP90}s (${summary.turns} turns) |`,
  `| Cost | ${runner === 'claude' ? `$${summary.costUsd}` : 'n/a (plan)'} · ${summary.tokens.toLocaleString('en')} tokens |`,
  '',
  '| Scenario | Kind | Result | Detail | Turns | Time |',
  '|---|---|---|---|---|---|',
  ...results.map((r) => `| ${r.id} | ${r.kind} | ${r.pass ? 'pass' : '**fail**'} | ${(r.error ? `error: ${r.error}` : r.note).replace(/\|/g, '/')} | ${r.turns} | ${r.seconds}s |`),
  '',
].join('\n');
const out = a.out ?? join(stack.work, `eval-${runner}-${runId}.md`);
writeFileSync(out, md);
writeFileSync(out.replace(/\.md$/, '.json'), JSON.stringify({ summary, results }, null, 2));
say(`\n${md}\nreport: ${out}`);
await stack.stop({ keep: Boolean(a.keep) || !a.out });
process.exit(0);
