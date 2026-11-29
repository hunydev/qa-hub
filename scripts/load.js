// Load test: N testers send a message at the same moment; measure how long the last one waits, failures and the
// memory the sub-sessions take on the developer's PC. Uses the same local stack as e2e/eval (Huddle example).
//
//   node scripts/load.js --testers 5,10,20 --concurrent 3,5 [--runner fake|claude|codex] [--model haiku]
//                        [--fake-delay 10000] [--port 8860] [--wrangler cmd] [--external-worker] [--out report.md]
//
// --runner fake (default) measures the harness itself (relay, queue, MCP, ticket search) with a model that "thinks"
// for --fake-delay ms. Real runners cost model usage: about $0.005 per message with Claude haiku.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HARNESS, parseArgs, sleep } from '../runtime/lib/util.js';
import { readTurns } from '../runtime/lib/metrics.js';
import { startStack, FAKE_CLAUDE } from './lib/stack.js';

const a = parseArgs(process.argv.slice(2));
const counts = String(a.testers ?? '5,10').split(',').map(Number);
const slots = String(a.concurrent ?? '3').split(',').map(Number);
const runner = a.runner ?? 'fake';
if (runner === 'fake') process.env.FAKE_CLAUDE_DELAY_MS = String(a['fake-delay'] ?? 10000);
const say = (m) => console.log(m);

// What testers say: questions answered from the docs and bug reports (tickets, duplicates) — like a real first hour.
const REAL = [
  '예약해 둔 게 다 없어졌어요', '로그인할 때 비밀번호는 뭘 넣어야 해요?', '시간을 10분 단위로는 못 고르나요?',
  '회의실 A는 4명까지인데 20명으로 예약이 돼요. 오늘 15:00–16:00, 제목 전체 회의로 했어요.',
  '제목 안 쓰고 예약 버튼 눌렀는데 예약이 돼요. 회의실 B 16:00–16:30, 2명.',
  '회의실 A 10:00–11:00 예약 다음에 11:00–12:00을 예약하니까 이미 예약된 시간이라고 막혀요',
  '매주 반복되는 회의는 어떻게 예약해요?', '폰부스 1에 2명으로 예약하니까 안 돼요',
];
const message = (i) => (runner === 'fake' ? `FAQ 질문 ${i}` : REAL[i % REAL.length]);

/** Memory (MB) of every process under qa-hub serve (runner CLIs, MCP servers), and how many there are. */
function treeMemory(rootPid) {
  try {
    let rows;
    if (process.platform === 'win32') {
      const json = execFileSync('powershell', ['-NoProfile', '-Command',
        'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,WorkingSetSize | ConvertTo-Json -Compress'], { encoding: 'utf8' });
      rows = JSON.parse(json).map((p) => [p.ProcessId, p.ParentProcessId, Number(p.WorkingSetSize) / 1048576]);
    } else {
      rows = execFileSync('ps', ['-eo', 'pid=,ppid=,rss='], { encoding: 'utf8' }).trim().split('\n')
        .map((l) => l.trim().split(/\s+/).map(Number)).map(([p, pp, rss]) => [p, pp, rss / 1024]);
    }
    const kids = new Map();
    for (const [p, pp] of rows) kids.set(pp, [...(kids.get(pp) ?? []), p]);
    const mb = new Map(rows.map(([p, , m]) => [p, m]));
    let total = 0;
    let n = 0;
    const walk = (p) => {
      for (const c of kids.get(p) ?? []) {
        total += mb.get(c) ?? 0;
        n++;
        walk(c);
      }
    };
    walk(rootPid);
    return { mb: Math.round(total), processes: n };
  } catch {
    return { mb: 0, processes: 0 };
  }
}

const q = (arr, p) => {
  const s = [...arr].sort((x, y) => x - y);
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0;
};
const secs = (ms) => Math.round(ms / 100) / 10;

say(`load: testers ${counts.join(',')} × maxConcurrent ${slots.join(',')} · runner ${runner}${runner === 'fake' ? ` (thinks ${process.env.FAKE_CLAUDE_DELAY_MS} ms)` : ''}`);
const subsession = runner === 'fake'
  ? { runner: 'claude', command: FAKE_CLAUDE, maxConcurrent: slots[0] }
  : { runner, model: a.model ?? (runner === 'claude' ? 'haiku' : null), effort: a.effort ?? (runner === 'codex' ? 'low' : null), maxConcurrent: slots[0] };
const stack = await startStack({ port: a.port ?? 8860, wrangler: a.wrangler, externalWorker: Boolean(a['external-worker']), subsession, work: a.work, log: say });
const cfgFile = join(stack.dir, 'qa-hub.config.json');
const rows = [];
let batch = 0;

for (const max of slots) {
  const cfg = JSON.parse(readFileSync(cfgFile, 'utf8'));
  if (cfg.subsession.maxConcurrent !== max) {
    cfg.subsession.maxConcurrent = max;
    writeFileSync(cfgFile, JSON.stringify(cfg, null, 2));
    await stack.stopServe();
    await stack.startServe();
  }
  for (const n of counts) {
    batch++;
    const testers = Array.from({ length: n }, (_, i) => stack.tester(`부하${batch}-${i + 1}`, `load-${batch}-${String(i + 1).padStart(3, '0')}-${Date.now().toString(36)}`));
    await Promise.all(testers.map((t) => t.ready));
    let peak = { mb: 0, processes: 0 };
    let sampling = true;
    const sampler = (async () => {
      while (sampling) {
        const m = treeMemory(stack.servePid());
        if (m.mb > peak.mb) peak = m;
        await sleep(1500);
      }
    })();
    const t0 = Date.now();
    const results = await Promise.all(testers.map(async (t, i) => {
      const sent = Date.now();
      try {
        const r = await t.next(message(i), [], 15 * 60000, { allowSystem: true });
        const started = t.timeline.find((x) => x.state === 'thinking' && x.at >= sent)?.at ?? sent;
        return { ok: !r.system, reply: Date.now() - sent, wait: started - sent, queued: t.timeline.some((x) => x.state === 'waiting_turn'), error: r.system ? r.text : null };
      } catch (err) {
        return { ok: false, reply: Date.now() - sent, wait: 0, queued: false, error: err.message.split('\n')[0] };
      }
    }));
    const wall = Date.now() - t0;
    sampling = false;
    await sampler;
    testers.forEach((t) => t.close());
    const ok = results.filter((r) => r.ok);
    // time serve measured per turn (runner start → reply); minus the model time = harness overhead per turn
    const ids = new Set(testers.map((t, i) => t.clientId ?? i));
    const turnMs = readTurns(join(stack.dir, 'state', 'turns.jsonl')).filter((x) => ids.has(x.clientId) && !x.failed).map((x) => x.ms);
    const row = {
      testers: n, maxConcurrent: max, failed: n - ok.length,
      replyMedian: secs(q(ok.map((r) => r.reply), 0.5)), replyP90: secs(q(ok.map((r) => r.reply), 0.9)), replyMax: secs(Math.max(0, ...ok.map((r) => r.reply))),
      waitMax: secs(Math.max(0, ...ok.map((r) => r.wait))), queuedTesters: results.filter((r) => r.queued).length,
      perMinute: Math.round((ok.length / (wall / 60000)) * 10) / 10, memoryMb: peak.mb, processes: peak.processes,
      turnMedian: secs(q(turnMs, 0.5)),
      errors: [...new Set(results.filter((r) => r.error).map((r) => r.error))].slice(0, 2),
    };
    rows.push(row);
    say(`${String(n).padStart(3)} testers · max ${max} → turn ${row.turnMedian}s · reply median ${row.replyMedian}s · p90 ${row.replyP90}s · last ${row.replyMax}s · wait max ${row.waitMax}s · ${row.perMinute}/min · peak ${row.memoryMb} MB in ${row.processes} processes${row.failed ? ` · ${row.failed} FAILED ${row.errors.join(' | ')}` : ''}`);
    await sleep(2000);
  }
}

const label = runner === 'fake' ? `fake model (${process.env.FAKE_CLAUDE_DELAY_MS} ms)` : `${runner}${subsession.model ? ` ${subsession.model}` : ''}${subsession.effort ? ` (${subsession.effort})` : ''}`;
const md = [
  `# qa-hub load test — ${label}`,
  '',
  `_${new Date().toISOString().slice(0, 16)}Z · harness v${JSON.parse(readFileSync(join(HARNESS, 'package.json'), 'utf8')).version} · ${process.platform}_`,
  '',
  '| Testers at once | maxConcurrent | One turn (median) | Reply median | p90 | Last reply | Longest queue wait | Replies/min | Peak memory (processes) | Failed |',
  '|---|---|---|---|---|---|---|---|---|---|',
  ...rows.map((r) => `| ${r.testers} | ${r.maxConcurrent} | ${r.turnMedian}s | ${r.replyMedian}s | ${r.replyP90}s | ${r.replyMax}s | ${r.waitMax}s | ${r.perMinute} | ${r.memoryMb} MB (${r.processes}) | ${r.failed}${r.errors.length ? ` — ${r.errors.join('; ').replace(/\|/g, '/')}` : ''} |`),
  '',
].join('\n');
const out = a.out ?? join(stack.work, `load-${runner}-${Date.now().toString(36)}.md`);
writeFileSync(out, md);
say(`\n${md}\nreport: ${out}`);
await stack.stop({ keep: !a.out });
process.exit(0);
