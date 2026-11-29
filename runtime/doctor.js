// qa-hub doctor — check everything the developer's agent needs before opening QA.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HARNESS, run, weakAccessCode } from './lib/util.js';
import { loadInstance } from './lib/instance.js';
import { loadContent, lintContent } from './lib/content.js';
import { createKnowledge, knowledgeWarnings } from './lib/knowledge.js';
import { createRunner } from './runners/index.js';
import { slotCheck } from './lib/capacity.js';

export async function doctor(args) {
  let failed = 0;
  const ok = (m) => console.log(`  ✅ ${m}`);
  const warn = (m) => console.log(`  ⚠️  ${m}`);
  const bad = (m, hint) => {
    failed++;
    console.log(`  ❌ ${m}${hint ? `\n     → ${hint}` : ''}`);
  };
  const section = (t) => console.log(`\n# ${t}`);

  section('harness');
  const major = Number(process.versions.node.split('.')[0]);
  major >= 22 ? ok(`Node ${process.versions.node}`) : bad(`Node ${process.versions.node}`, 'Node 22+ is required');
  existsSync(join(HARNESS, 'node_modules', '@modelcontextprotocol', 'sdk')) ? ok('dependencies installed')
    : bad('dependencies missing', `run "npm install" in ${HARNESS}`);

  section('instance');
  let inst;
  try {
    inst = await loadInstance(args.instance);
    ok(`${inst.dir}`);
  } catch (e) {
    bad(e.message, 'qa-hub init');
    return finish();
  }
  const cfg = inst.config;
  const content = await loadContent(inst);
  const lint = lintContent(content);
  lint.errors.forEach((e) => bad(`content: ${e}`));
  lint.warnings.forEach((w) => warn(`content: ${w}`));
  if (!lint.errors.length) ok(`content: ${content.cases.length} cases, ${content.areas.length} areas, spec ${content.spec.length} chars`);
  const kw = knowledgeWarnings(inst);
  kw.forEach((w) => warn(`knowledge: ${w}`));
  const ks = await createKnowledge(inst).stats();
  if (!kw.length) ok(`knowledge: ${ks.chunks} chunks from ${ks.files} files (${Object.entries(ks.bySource).map(([k, n]) => `${k} ${n}`).join(', ')})${ks.aliasGroups ? ` · ${ks.aliasGroups} alias groups` : ''}`);
  if (existsSync(join(inst.root, '.gitignore')) || existsSync(join(inst.dir, '.gitignore'))) ok('.gitignore present');
  if (!existsSync(join(inst.dir, '.gitignore'))) warn('.qa-hub/.gitignore missing — the template ignores generated files (tickets.csv, an old state/ folder)');

  section('secrets');
  const s = inst.secrets;
  s.accessCode && s.adminCode && s.daemonToken ? ok('access, admin and daemon secrets present') : bad('secrets missing', 'qa-hub infra secrets');
  if (s.accessCode && weakAccessCode(s.accessCode)) warn('the shared access code is short (made before 0.1.10) — qa-hub infra secrets --rotate, then wrangler secret bulk; or use personal codes (qa-hub invite)');
  if (cfg.hub?.sharedCode === false) ok('shared access code off — testers use personal codes (qa-hub invite)');

  section('sub-session runner');
  try {
    const r = createRunner(cfg.subsession);
    const c = await r.check();
    c.ok ? ok(`${r.id} ${c.version} (${c.detail})`) : bad(`${r.id} not logged in (${c.detail})`, r.id === 'claude' ? 'claude auth login' : 'codex login');
    const cap = slotCheck(cfg.subsession?.maxConcurrent ?? 3);
    const line = `maxConcurrent ${cap.slots}: up to ~${cap.needMb} MB while all turns run (free now ${cap.freeMb} MB)`;
    cap.fits ? ok(line) : warn(`${line} — lower subsession.maxConcurrent or free memory; testers then wait in line instead`);
  } catch (e) {
    bad(`runner: ${e.message.split('\n')[0]}`, 'install the CLI or set subsession.command to its full path');
  }

  section(`tracker (${cfg.tracker?.type ?? 'builtin'})`);
  if ((cfg.tracker?.type ?? 'builtin') === 'github') {
    const repo = cfg.tracker?.repo;
    try {
      await run('gh', ['auth', 'status']);
      ok('gh logged in');
      const names = new Set(JSON.parse(await run('gh', ['label', 'list', '--repo', repo, '--limit', '200', '--json', 'name'])).map((l) => l.name));
      const need = ['qa', 'qa:agent', 'qa:fix-ready', 'qa:verified', 'needs-spec', 'severity:high', 'severity:medium', 'severity:low', ...(cfg.areas ?? []).map((a) => a.label)];
      const missing = need.filter((n) => !names.has(n));
      missing.length ? bad(`labels missing in ${repo}: ${missing.join(', ')}`, 'qa-hub tracker setup') : ok(`${repo}: ${need.length} labels`);
    } catch (e) {
      bad(`GitHub: ${e.message.split('\n')[0]}`, 'gh auth login, and check tracker.repo');
    }
  } else ok('builtin (tickets stored in the hub)');

  section('hub (Cloudflare Worker)');
  const base = cfg.hub?.apiBase;
  if (!base || base.includes('<')) bad('hub.apiBase not set', 'deploy the Worker (qa-hub infra commands) and set hub.apiBase');
  else {
    try {
      const h = await fetch(`${base}/api/health`).then((r) => r.json());
      const mine = JSON.parse(readFileSync(join(HARNESS, 'package.json'), 'utf8')).version;
      h.version === mine
        ? ok(`${base} (v${h.version})`)
        : warn(`${base} runs Worker v${h.version ?? '?'}, harness is v${mine} — redeploy: wrangler deploy --config "${inst.state('worker', 'wrangler.jsonc')}"`);
      const r = await fetch(`${base}/api/admin/overview`, { headers: { authorization: `Bearer ${s.daemonToken}` } });
      r.ok ? ok('daemon token accepted') : bad(`daemon token rejected (${r.status})`, `wrangler secret bulk "${inst.state('worker', 'secrets.json')}"`);
      const inv = await fetch(`${base}/api/invites`, { headers: { authorization: `Bearer ${s.daemonToken}` } });
      inv.ok ? ok(`personal codes: ${(await inv.json()).filter((x) => !x.revokedAt).length} active`)
        : warn(`personal codes unavailable (${inv.status}) — apply the schema again: wrangler d1 execute … --remote --file worker/schema.sql`);
      const hub = await fetch(`${base}/api/hub`, { headers: { authorization: `Bearer ${s.daemonToken}` } }).then((r) => r.json());
      hub.empty ? warn('hub content not published yet (qa-hub publish)') : ok(`hub content published ${hub.publishedAt ?? ''}`);
    } catch (e) {
      bad(`Worker unreachable: ${e.message}`);
    }
  }
  if (cfg.hub?.mode === 'worker-assets') ok(`hub site served by the Worker: ${base}`);
  else cfg.hub?.siteUrl ? ok(`hub site ${cfg.hub.siteUrl}`) : warn('hub.siteUrl not set (qa-hub hub pages --repo owner/name)');

  section('supervisor');
  const agent = cfg.supervisor?.agent ?? '?';
  const wake = cfg.supervisor?.wake ?? '?';
  ok(`agent ${agent}, wake mode ${wake}`);
  if (agent === 'codex' && wake === 'background') warn('Codex does not react when a background process ends (0.169) — use wake "wait-loop" or "manual"');
  ok(`local state: ${inst.stateDir}`);
  existsSync(inst.state('control.json')) ? ok('qa-hub serve has run (control.json present; qa-hub status tells if it still runs)') : warn('qa-hub serve not started yet (qa-hub serve --detach)');

  return finish();

  function finish() {
    console.log(failed ? `\n${failed} problem(s) to fix.` : '\nAll good.');
    process.exit(failed ? 1 : 0);
  }
}
