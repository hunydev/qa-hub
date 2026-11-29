// Sub-session usage: what `qa-hub serve` logs per turn (state/turns.jsonl) → time, cost, failures, per tester.
// Claude reports cost in USD; Codex reports tokens only (plan usage), so budgets in USD apply to Claude and
// turn counts apply to both.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fmtDate } from './time.js';

export function readTurns(file) {
  if (!existsSync(file)) return [];
  const out = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      /* partial line */
    }
  }
  return out;
}

const quantile = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0);
const round = (n, d = 3) => Math.round(n * 10 ** d) / 10 ** d;

/**
 * @param {object[]} turns  lines of turns.jsonl
 * @param {{ day?: string, names?: Record<string,string> }} [o]  day = YYYY-MM-DD in the display zone (default: all)
 */
export function summarize(turns, { day, names = {} } = {}) {
  const list = day ? turns.filter((x) => fmtDate(x.at) === day) : turns;
  const one = (ts) => {
    const ok = ts.filter((x) => !x.failed);
    const ms = ok.map((x) => x.ms).sort((a, b) => a - b);
    return {
      turns: ok.length,
      failed: ts.length - ok.length,
      costUsd: round(ok.reduce((s, x) => s + (x.costUsd ?? 0), 0)),
      tokens: ok.reduce((s, x) => s + (x.inputTokens ?? 0) + (x.outputTokens ?? 0), 0),
      msMedian: quantile(ms, 0.5),
      msP90: quantile(ms, 0.9),
    };
  };
  const byClient = new Map();
  for (const x of list) byClient.set(x.clientId, [...(byClient.get(x.clientId) ?? []), x]);
  return {
    day: day ?? null,
    ...one(list),
    lastError: list.filter((x) => x.failed).at(-1)?.error ?? null,
    testers: [...byClient.entries()]
      .map(([clientId, ts]) => ({ clientId, name: names[clientId] ?? ts.find((x) => x.name)?.name ?? clientId, ...one(ts) }))
      .sort((a, b) => b.costUsd - a.costUsd || b.turns - a.turns),
  };
}

/** Per-day rows, newest first. */
export function byDay(turns, days = 7) {
  const daysSeen = [...new Set(turns.map((x) => fmtDate(x.at)))].sort().reverse().slice(0, days);
  return daysSeen.map((d) => {
    const { testers, ...rest } = summarize(turns, { day: d });
    return { ...rest, testers: testers.length };
  });
}

/**
 * Is a new message from this tester over today's budget?  budget = config.subsession.budget:
 * { dailyUsd, perTesterDailyUsd, perTesterDailyTurns }.  @returns {null | {limit:string, used:number, max:number}}
 */
export function overBudget(today, budget, clientId) {
  if (!budget) return null;
  const me = today.testers.find((x) => x.clientId === clientId) ?? { turns: 0, costUsd: 0 };
  const checks = [
    ['dailyUsd', today.costUsd],
    ['perTesterDailyUsd', me.costUsd],
    ['perTesterDailyTurns', me.turns],
  ];
  for (const [limit, used] of checks) {
    const max = Number(budget[limit]);
    if (Number.isFinite(max) && max > 0 && used >= max) return { limit, used, max };
  }
  return null;
}

/** Re-read on change so a budget edit applies without restarting serve. */
export function liveConfig(file, initial) {
  let sig = '';
  let cfg = initial;
  return () => {
    try {
      const st = statSync(file);
      const s = `${st.mtimeMs}:${st.size}`;
      if (s !== sig) {
        cfg = JSON.parse(readFileSync(file, 'utf8'));
        sig = s;
      }
    } catch {
      /* keep the last good config */
    }
    return cfg;
  };
}

/** One line for `qa-hub status`. */
export function usageLine(s, budget) {
  const sec = (ms) => `${round(ms / 1000, 1)}s`;
  const cost = s.costUsd ? `$${s.costUsd}${budget?.dailyUsd ? ` of $${budget.dailyUsd}` : ''}` : `${s.tokens.toLocaleString('en')} tokens`;
  return `Sub-sessions today: ${s.turns} turns · ${cost} · reply ${sec(s.msMedian)} median / ${sec(s.msP90)} p90${s.failed ? ` · ${s.failed} FAILED (${s.lastError ?? ''})` : ''}`;
}
