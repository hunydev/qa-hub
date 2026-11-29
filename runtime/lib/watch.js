// Event watching for the supervisor: used by `qa-hub watch` and the supervisor MCP tool qa_wait_for_event.
// A cursor file remembers the last event seen so nothing is lost between runs (e.g. `watch --once` relaunched in a loop).
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';

/** One-line, actionable description of an event for an agent */
export function describe(e) {
  switch (e.kind) {
    case 'question':
      return `QUESTION ${e.id} from ${e.tester}: ${e.question}\n  context: ${e.context}\n  → decide, then: qa-hub answer ${e.id} --decision bug|intended|undecided --note "..." [--tester-message "..."]`;
    case 'answered':
      return `ANSWERED ${e.id} (${e.decision}, by ${e.decidedBy})`;
    case 'ticket_created':
      return `NEW TICKET ${e.key}${e.needsSpec ? ' [needs-spec]' : ''}: ${e.title} (reporter ${e.reporter})${e.url ? ` ${e.url}` : ''}`;
    case 'ticket_commented':
      return `DUPLICATE REPORT on ${e.key} from ${e.reporter}`;
    case 'verification':
      return `RE-VERIFIED ${e.key} by ${e.reporter}: ${e.fixed ? 'fixed ✔' : 'still failing ✘ (reopened)'}`;
    case 'ticket_state':
      return `TICKET ${e.key} → ${e.state}`;
    case 'fix_detected':
      return e.held
        ? `FIX DETECTED ${e.key} (${e.source}) — held: run "qa-hub deployed" once it is on the test target`
        : `FIX DETECTED ${e.key} (${e.source}) — the reporter is asked to re-check`;
    case 'turn_failed':
      return `SUB-SESSION FAILED for ${e.tester ?? '?'}: ${e.error} — check the runner login / qa-hub doctor (repeats are muted for 10 min)`;
    case 'slow':
      return `SLOW REPLY: ${e.seconds}s for ${e.tester} — see qa-hub usage; consider a lighter model or more maxConcurrent`;
    case 'budget':
      return `BUDGET REACHED (${e.limit} ${e.used}/${e.max}) — ${e.tester}'s messages are not answered today. Raise subsession.budget in qa-hub.config.json if the developer agrees`;
    default:
      return `${e.kind} ${JSON.stringify(e)}`;
  }
}

/**
 * Wait for events.
 * @param ctl control client
 * @param cursorFile path of the cursor file
 * @param opts { once?: boolean, batchMs?: number, timeoutMs?: number, onEvent?: (e)=>void, kinds?: string[] }
 * @returns events received (for once/timeout mode)
 */
export async function waitForEvents(ctl, cursorFile, opts = {}) {
  const info = await ctl.get('/info');
  let cursor = existsSync(cursorFile) ? JSON.parse(await readFile(cursorFile, 'utf8')) : null;
  const since = cursor && cursor.boot === info.boot ? cursor.seq : 0;
  const ac = new AbortController();
  const got = [];
  let timer;
  let batchTimer;
  const finish = () => {
    clearTimeout(timer);
    clearTimeout(batchTimer);
    ac.abort();
  };
  if (opts.timeoutMs) timer = setTimeout(finish, opts.timeoutMs);

  const url = `/events?since=${since}`;
  try {
    const res = await fetch(ctl.url + url, { headers: { 'x-control-token': ctl.token }, signal: ac.signal });
    const dec = new TextDecoder();
    let buf = '';
    for await (const chunk of res.body) {
      buf += dec.decode(chunk, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const line = block.split('\n').find((l) => l.startsWith('data: '));
        if (!line) continue;
        const e = JSON.parse(line.slice(6));
        cursor = { boot: e.boot, seq: e.seq };
        await writeFile(cursorFile, JSON.stringify(cursor));
        if (opts.kinds && !opts.kinds.includes(e.kind)) continue;
        got.push(e);
        opts.onEvent?.(e);
        if (opts.once) {
          if (!opts.batchMs) finish();
          else if (!batchTimer) batchTimer = setTimeout(finish, opts.batchMs);
        }
      }
    }
  } catch (err) {
    if (err.name !== 'AbortError') throw err;
  }
  return got;
}
