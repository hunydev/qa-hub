// QA 허브 점검: 데몬을 띄우기 전에 필요한 것이 다 갖춰졌는지 확인한다.
//   node scripts/doctor.js
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { HERE, SITE_DIR, loadProject, loadCases, run } from '../daemon/lib.js';

let failed = 0;
const ok = (m) => console.log(`  ✅ ${m}`);
const bad = (m, hint) => {
  failed++;
  console.log(`  ❌ ${m}${hint ? `\n     → ${hint}` : ''}`);
};
const section = (t) => console.log(`\n# ${t}`);

section('도구');
const major = Number(process.versions.node.split('.')[0]);
major >= 22 ? ok(`Node ${process.versions.node}`) : bad(`Node ${process.versions.node}`, 'Node 22 이상이 필요합니다 (내장 WebSocket).');
try {
  await run('gh', ['auth', 'status']);
  ok('gh 로그인');
} catch {
  bad('gh 로그인 안 됨', 'gh auth login');
}

section('site/ (QA 허브 사이트)');
let project;
try {
  project = await loadProject();
  ok(`project.json — ${project.service.name}, 저장소 ${project.repo}, 영역 ${project.areas.length}개`);
  if (project.repo.startsWith('your-org/')) bad('project.json repo 가 예시 값', '실제 "owner/name" 으로 바꾸세요.');
} catch (e) {
  bad(`project.json 읽기 실패: ${e.message}`);
}
try {
  const cases = await loadCases();
  const badIds = cases.filter((c) => !/^TC-\d{2}$/.test(c.id)).map((c) => c.id);
  badIds.length ? bad(`케이스 ID 형식 오류: ${badIds.join(', ')}`, 'TC-00 형식이어야 합니다 (Worker가 검사).') : ok(`cases.json — ${cases.length}개`);
  if (project) {
    const labels = new Set(project.areas.map((a) => a.label));
    const unknown = cases.filter((c) => c.area && !labels.has(c.area)).map((c) => `${c.id}:${c.area}`);
    if (unknown.length) bad(`project.json 에 없는 area: ${unknown.join(', ')}`);
  }
} catch (e) {
  bad(`cases.json 읽기 실패: ${e.message}`);
}
const siteConfig = await readFile(join(SITE_DIR, 'config.js'), 'utf8');
siteConfig.includes('<your-subdomain>') ? bad('site/config.js apiBase 가 예시 값', 'Worker 주소로 바꾸세요.') : ok('site/config.js apiBase 설정됨');

section('daemon/config.json');
let cfg;
const cfgPath = join(HERE, 'config.json');
if (!existsSync(cfgPath)) {
  bad('config.json 없음', 'daemon/config.example.json 을 복사해 채우세요.');
} else {
  cfg = JSON.parse(await readFile(cfgPath, 'utf8'));
  ok('config.json 있음');
  const mono = resolve(cfg.monorepoPath ?? '');
  if (!existsSync(mono)) bad(`monorepoPath 없음: ${mono}`);
  else {
    ok(`모노레포 ${mono}`);
    for (const d of project?.specDocs ?? []) {
      existsSync(join(mono, d.path)) ? ok(`명세 ${d.path}`) : bad(`명세 파일 없음: ${d.path}`, '서브 에이전트의 판단 기준이므로 꼭 필요합니다.');
    }
    for (const p of project?.contextDocs ?? []) {
      if (!existsSync(join(mono, p))) bad(`참고 문서 없음: ${p}`, '없으면 project.json contextDocs 에서 빼세요.');
    }
    existsSync(join(mono, '.github', 'ISSUE_TEMPLATE', 'qa-report.yml'))
      ? ok('이슈 템플릿 qa-report.yml')
      : bad('이슈 템플릿 없음', 'npm run setup:monorepo -- --monorepo <경로>');
  }
  try {
    const out = await run(cfg.claudePath ?? 'claude', ['auth', 'status']);
    const s = JSON.parse(out);
    s.loggedIn ? ok(`claude 로그인 (${s.authMethod}${s.subscriptionType ? `, ${s.subscriptionType}` : ''})`) : bad('claude 로그인 안 됨', 'claude auth login');
  } catch (e) {
    bad(`claude 실행 실패 (${cfg.claudePath})`, e.message.split('\n')[0]);
  }
}

if (project && project.repo && !project.repo.startsWith('your-org/')) {
  section(`GitHub ${project.repo}`);
  try {
    const names = new Set(JSON.parse(await run('gh', ['label', 'list', '--repo', project.repo, '--limit', '200', '--json', 'name'])).map((l) => l.name));
    const need = ['qa', 'qa:agent', 'needs-spec', 'severity:high', 'severity:medium', 'severity:low', ...project.areas.map((a) => a.label)];
    const missing = need.filter((n) => !names.has(n));
    missing.length ? bad(`라벨 없음: ${missing.join(', ')}`, 'npm run setup:monorepo -- --monorepo <경로> --labels') : ok(`라벨 ${need.length}개`);
  } catch (e) {
    bad(`저장소 접근 실패`, e.message.split('\n')[0]);
  }
}

if (cfg?.apiBase && !cfg.apiBase.includes('<your-subdomain>')) {
  section(`Worker ${cfg.apiBase}`);
  try {
    const h = await fetch(`${cfg.apiBase}/api/health`);
    h.ok ? ok('health') : bad(`health ${h.status}`);
    const r = await fetch(`${cfg.apiBase}/api/issues`, { headers: { authorization: `Bearer ${cfg.daemonToken}` } });
    r.ok ? ok('DAEMON_TOKEN 일치') : bad(`DAEMON_TOKEN 불일치 (${r.status})`, 'wrangler secret put DAEMON_TOKEN 값과 config.json daemonToken 을 맞추세요. 줄바꿈이 섞이지 않게 주의.');
  } catch (e) {
    bad(`Worker 연결 실패: ${e.message}`);
  }
}

console.log(failed ? `\n${failed}개 항목을 고쳐야 합니다.` : '\n모두 준비됐습니다. npm start (daemon) → start-supervisor.ps1');
process.exit(failed ? 1 : 0);
