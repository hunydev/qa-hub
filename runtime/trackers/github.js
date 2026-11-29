// GitHub Issues tracker (via the gh CLI). Every change is mirrored to the hub (D1) for testers and the developer view.
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '../lib/util.js';

const STATE_LABELS = { 'fix-ready': 'qa:fix-ready', verified: 'qa:verified' };

export function githubTracker(inst, api) {
  const repo = inst.config.tracker?.repo;
  if (!repo || repo.includes('<')) throw new Error('tracker.repo ("owner/name") is not set');
  const gh = (args, input) => run('gh', [...args, '--repo', repo], { input });
  const num = (key) => {
    const n = String(key).trim().replace(/^gh-|^#/, '');
    if (!/^\d{1,7}$/.test(n)) throw new Error(`not an issue key: ${key}`); // never a URL (another repo) or a flag
    return n;
  };
  const stateOf = (i) => {
    const labels = (i.labels ?? []).map((l) => l.name);
    if (labels.includes('qa:verified')) return 'verified';
    if (labels.includes('qa:fix-ready')) return 'fix-ready'; // may be closed by the fixing PR, still waiting for the tester
    if (i.state === 'CLOSED') return 'closed';
    return 'open';
  };
  const summary = (i) => ({ key: `gh-${i.number}`, number: i.number, title: i.title, url: i.url, state: stateOf(i) });

  /** Make sure an issue that was filed outside qa-hub (or before the hub existed) is mirrored to the hub. */
  async function mirror(key) {
    const existing = await api.get(`/api/tickets/${key}`).catch(() => null);
    if (existing?.key) return;
    const i = JSON.parse(await gh(['issue', 'view', num(key), '--json', 'number,title,state,labels,url,body']));
    const labels = i.labels.map((l) => l.name);
    const reporter = i.body?.match(/###\s*(?:Reporter|제보자)\s*\n+([^\n]+)/)?.[1]?.trim() ?? 'github';
    await api.post('/api/tickets', {
      tracker: 'github', key, number: i.number, url: i.url, title: i.title, body: i.body ?? '', reporter,
      area: labels.find((l) => l.startsWith('area:')) ?? null, severity: labels.find((l) => l.startsWith('severity:')) ?? null,
      needsSpec: labels.includes('needs-spec'),
    }).catch(() => {});
    const state = stateOf(i);
    if (state !== 'open') await api.patch(`/api/tickets/${key}`, { state }).catch(() => {});
  }

  return {
    id: 'github',
    async search(q, { includeClosed } = {}) {
      const args = ['issue', 'list', '--label', 'qa', '--state', includeClosed ? 'all' : 'open', '--limit', '30',
        '--json', 'number,title,state,labels,url'];
      if (q) args.push('--search', q);
      return JSON.parse(await gh(args)).map(summary);
    },
    async get(key) {
      const i = JSON.parse(await gh(['issue', 'view', num(key), '--json', 'number,title,state,body,comments,labels,url']));
      if (!(i.labels ?? []).some((l) => l.name === 'qa')) throw new Error(`#${i.number} is not a QA issue (no "qa" label)`);
      return { ...summary(i), body: i.body, comments: i.comments.slice(-8).map((c) => ({ author: c.author?.login, body: c.body, createdAt: c.createdAt })) };
    },
    async create(t) {
      const labels = ['qa', 'qa:agent', t.area, t.severity, ...(t.needsSpec ? ['needs-spec'] : [])].filter(Boolean);
      const url = (await gh(['issue', 'create', '--title', t.title, '--body-file', '-', '--label', labels.join(',')], t.body)).trim();
      const number = Number(url.split('/').pop());
      // the issue exists now: a failed hub mirror must not look like a failed create (the model would file it again)
      return api.post('/api/tickets', { ...t, tracker: 'github', key: `gh-${number}`, number, url })
        .catch(() => ({ key: `gh-${number}`, number, url, title: t.title, state: 'open', mirrored: false }));
    },
    async comment(key, author, body) {
      await gh(['issue', 'comment', num(key), '--body-file', '-'], body);
      await mirror(key);
      await api.post(`/api/tickets/${key}/comments`, { author, body }).catch(() => {});
      await api.patch(`/api/tickets/${key}`, { bump: author !== 'developer' }).catch(() => {});
    },
    async setState(key, state) {
      const n = num(key);
      const add = STATE_LABELS[state];
      const remove = Object.values(STATE_LABELS).filter((l) => l !== add);
      await gh(['issue', 'edit', n, ...(add ? ['--add-label', add] : []), '--remove-label', remove.join(',')]).catch(() => {});
      if (state === 'verified' || state === 'closed') await gh(['issue', 'close', n]).catch(() => {});
      if (state === 'reopened' || state === 'open') await gh(['issue', 'reopen', n]).catch(() => {});
      await mirror(key);
      await api.patch(`/api/tickets/${key}`, { state }).catch(() => {});
    },
    /** qa issues closed since `iso` (for the fix watch): [{key, number, title, stateReason, closedAt}] */
    async closedSince(iso) {
      const list = JSON.parse(await gh(['issue', 'list', '--label', 'qa', '--state', 'closed', '--limit', '50',
        '--search', `closed:>=${iso.slice(0, 19)}Z`, '--json', 'number,title,stateReason,closedAt,labels']));
      return list
        .filter((i) => !(i.labels ?? []).some((l) => ['qa:verified', 'qa:fix-ready'].includes(l.name)))
        .map((i) => ({ key: `gh-${i.number}`, number: i.number, title: i.title, stateReason: i.stateReason, closedAt: i.closedAt }));
    },
    /** Labels + issue template in the project repo */
    async setup({ dryRun } = {}) {
      const out = [];
      const labels = [
        ['qa', '0e8a16', 'Reported during human testing'],
        ['qa:agent', '5319e7', 'Filed by the qa-hub agent'],
        ['qa:fix-ready', '1d76db', 'Fixed, waiting for tester re-verification'],
        ['qa:verified', '0e8a16', 'Re-verified by a tester'],
        ['needs-spec', 'bfd4f2', 'Behavior not covered by the spec — needs a decision'],
        ['severity:high', 'b60205', 'Core feature broken, data loss or security'],
        ['severity:medium', 'd93f0b', 'Wrong behavior with a workaround'],
        ['severity:low', 'fbca04', 'Cosmetic or wording'],
        ...(inst.config.areas ?? []).map((a) => [a.label, 'c5def5', a.name]),
      ];
      for (const [name, color, desc] of labels) {
        if (!dryRun) await run('gh', ['label', 'create', name, '--repo', repo, '--color', color, '--description', desc, '--force']);
        out.push(`label ${name}`);
      }
      const dir = join(inst.root, '.github', 'ISSUE_TEMPLATE');
      const file = join(dir, 'qa-report.yml');
      if (existsSync(file)) out.push(`template exists: ${file}`);
      else {
        if (!dryRun) {
          await mkdir(dir, { recursive: true });
          await writeFile(file, issueTemplate(inst.config.areas ?? []));
        }
        out.push(`template written: ${file} (commit it)`);
      }
      return out;
    },
  };
}

function issueTemplate(areas) {
  const q = (s) => JSON.stringify(String(s));
  return `name: QA report
description: A problem found during human testing (the qa-hub agent files reports in the same shape)
title: "[QA] "
labels: ["qa"]
body:
  - type: input
    id: reporter
    attributes: { label: Reporter, description: "Name of the tester (no GitHub account needed)" }
    validations: { required: true }
  - type: input
    id: test_case
    attributes: { label: Test case, description: "Test case ID on the hub, if any" }
  - type: dropdown
    id: area
    attributes:
      label: Area
      options:
${areas.map((a) => `        - ${q(a.name)}`).join('\n') || '        - "Other"'}
    validations: { required: true }
  - type: dropdown
    id: severity
    attributes:
      label: Severity
      options: ["High", "Medium", "Low"]
    validations: { required: true }
  - type: textarea
    id: steps
    attributes: { label: Steps to reproduce }
    validations: { required: true }
  - type: textarea
    id: expected
    attributes: { label: Expected (per spec) }
    validations: { required: true }
  - type: textarea
    id: actual
    attributes: { label: Actual }
    validations: { required: true }
  - type: textarea
    id: screenshot
    attributes: { label: Screenshots }
  - type: input
    id: environment
    attributes: { label: Environment }
  - type: textarea
    id: agent_notes
    attributes: { label: Agent analysis, description: "Filled by the qa-hub agent: suspected code location and reasoning" }
`;
}
