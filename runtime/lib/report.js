// Text summaries for the supervisor and the end-of-QA report.
import { fmtDate, getTimeZone } from './time.js';

const count = (arr, f) => arr.reduce((m, x) => ((m[f(x)] = (m[f(x)] ?? 0) + 1), m), {});

export function summarize(o) {
  const lines = [];
  lines.push(`Local runtime connected: ${o.daemonOnline ? 'yes' : 'NO'}`);
  lines.push(`Testers: ${o.testers.length} (online now: ${o.testersOnline.map((t) => t.name).join(', ') || 'none'})`);
  const p = count(o.progress, (x) => x.status);
  lines.push(`Progress marks: pass ${p.pass ?? 0} · fail ${p.fail ?? 0} · blocked ${p.blocked ?? 0}`);
  const fails = o.progress.filter((x) => x.status === 'fail' || x.status === 'blocked');
  if (fails.length) lines.push(`  failing/blocked: ${fails.map((x) => `${x.caseId}(${x.tester})`).join(', ')}`);
  const open = o.questions.filter((q) => q.status === 'open');
  lines.push(`Open questions: ${open.length}${open.length ? ` → ${open.map((q) => q.id).join(', ')}` : ''}`);
  const t = count(o.tickets, (x) => x.state);
  lines.push(`Tickets: ${o.tickets.length} (${Object.entries(t).map(([k, v]) => `${k} ${v}`).join(' · ') || 'none'})`);
  const spec = o.tickets.filter((x) => x.needsSpec && !['closed', 'verified'].includes(x.state));
  if (spec.length) lines.push(`Needs a spec decision: ${spec.map((x) => `${x.key} ${x.title}`).join(' | ')}`);
  for (const x of o.tickets.filter((x) => !['closed', 'verified'].includes(x.state)).slice(0, 15)) {
    lines.push(`  ${x.key} [${x.state}] ${x.severity ?? ''} ${x.title} — ${x.reporter}${x.reports > 1 ? ` +${x.reports - 1}` : ''}`);
  }
  return lines.join('\n');
}

export function reportMarkdown(o, content) {
  const today = `${fmtDate()} (${getTimeZone()})`;
  const testers = [...new Set([...o.testers.map((t) => t.name), ...o.progress.map((p) => p.tester)])];
  const cell = (tester, id) => {
    const p = o.progress.find((x) => x.tester === tester && x.caseId === id);
    return { pass: '✅', fail: '❌', blocked: '⛔' }[p?.status] ?? '·';
  };
  const out = [];
  out.push(`# QA report — ${content.service.name} ${content.service.version ?? ''}`.trim());
  out.push(`\n_${today} · ${testers.length} testers · ${content.cases.length} cases · ${o.tickets.length} tickets_\n`);
  out.push('## Summary\n');
  out.push('```\n' + summarize(o) + '\n```\n');
  out.push('## Case results\n');
  out.push(`| Case | ${testers.join(' | ')} |`);
  out.push(`|---|${testers.map(() => '---').join('|')}|`);
  for (const c of content.cases) out.push(`| ${c.id} ${c.title} | ${testers.map((t) => cell(t, c.id)).join(' | ')} |`);
  out.push('\n## Tickets\n');
  out.push('| Ticket | State | Severity | Title | Reporter | Reports |');
  out.push('|---|---|---|---|---|---|');
  for (const t of o.tickets) {
    out.push(`| ${t.url ? `[${t.key}](${t.url})` : t.key} | ${t.state}${t.needsSpec ? ' · needs-spec' : ''} | ${t.severity ?? ''} | ${t.title} | ${t.reporter} | ${t.reports} |`);
  }
  out.push('\n## Supervisor decisions\n');
  const answered = o.questions.filter((q) => q.status !== 'open');
  if (!answered.length) out.push('_none_');
  for (const q of answered) out.push(`- **${q.decision}** (${q.decidedBy}) — ${q.question}${q.note ? ` → ${q.note}` : ''}`);
  const open = o.questions.filter((q) => q.status === 'open');
  if (open.length) {
    out.push('\n## Still open\n');
    for (const q of open) out.push(`- ${q.id} (${q.tester}) ${q.question}`);
  }
  return out.join('\n') + '\n';
}

export function ticketsCsv(tickets) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const cols = ['key', 'state', 'severity', 'area', 'caseId', 'title', 'reporter', 'reports', 'needsSpec', 'url', 'createdAt'];
  return [cols.join(','), ...tickets.map((t) => cols.map((c) => esc(t[c])).join(','))].join('\n') + '\n';
}
