// 모노레포에 QA 허브용 준비물을 넣는다.
//
//   node scripts/setup-monorepo.js --monorepo <모노레포 경로> [--labels] [--template] [--force] [--dry-run]
//
//   --labels    GitHub 라벨 생성/갱신 (qa, qa:agent, severity:*, area:*, needs-spec) — project.json 의 repo 에
//   --template  <모노레포>/.github/ISSUE_TEMPLATE/qa-report.yml 생성 (영역 목록은 project.json 에서)
//   둘 다 빼면 둘 다 한다. --force 는 기존 템플릿을 덮어쓴다. --dry-run 은 무엇을 할지 출력만 한다.
//
// CLAUDE.md 에 넣을 안내는 templates/CLAUDE.qa-section.md 를 참고해 직접 붙인다.
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { loadProject, run, SEVERITIES } from '../daemon/lib.js';

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const opt = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};

const monorepo = opt('monorepo');
if (!monorepo) {
  console.error('사용법: node scripts/setup-monorepo.js --monorepo <모노레포 경로> [--labels] [--template] [--force] [--dry-run]');
  process.exit(1);
}
const dryRun = flag('dry-run');
const doLabels = flag('labels') || !flag('template');
const doTemplate = flag('template') || !flag('labels');
const project = await loadProject();

if (doLabels && project.repo.startsWith('your-org/')) {
  console.error('site/project.json 의 repo 가 아직 예시 값입니다. 실제 "owner/name" 으로 바꾸세요. (템플릿만 만들려면 --template)');
  process.exit(1);
}

// ---------- 라벨 ----------
const SEVERITY_COLORS = { 'severity:high': 'b60205', 'severity:medium': 'd93f0b', 'severity:low': 'fbca04' };
const SEVERITY_DESC = {
  'severity:high': '핵심 기능 불가·데이터 손상·보안',
  'severity:medium': '오동작, 우회 가능',
  'severity:low': '표시·문구·사소한 불편',
};
const labels = [
  ['qa', '0e8a16', '사내 테스트 제보'],
  ['qa:agent', '5319e7', 'QA 허브 AI 에이전트가 등록'],
  ['needs-spec', 'bfd4f2', '명세 확인 필요'],
  ...Object.keys(SEVERITIES).map((l) => [l, SEVERITY_COLORS[l], SEVERITY_DESC[l]]),
  ...project.areas.map((a) => [a.label, 'c5def5', a.description || a.name]),
];

if (doLabels) {
  console.log(`\n# 라벨 → ${project.repo}`);
  for (const [name, color, desc] of labels) {
    if (dryRun) {
      console.log(`  (dry-run) ${name}`);
      continue;
    }
    await run('gh', ['label', 'create', name, '--repo', project.repo, '--color', color, '--description', desc, '--force']);
    console.log(`  ✓ ${name}`);
  }
}

// ---------- 이슈 템플릿 ----------
const yamlStr = (s) => JSON.stringify(String(s)); // JSON 문자열은 YAML 에서도 유효하다
const template = `name: QA 테스트 제보
description: 사내 테스트 중 발견한 버그나 개선점을 제보합니다. (QA 허브 AI 에이전트도 같은 형식으로 등록합니다)
title: "[QA] "
labels: ["qa"]
body:
  - type: input
    id: reporter
    attributes:
      label: 제보자
      description: GitHub 계정이 없어도 됩니다. 이름을 적어 주세요.
    validations:
      required: true
  - type: input
    id: test_case
    attributes:
      label: 관련 테스트 케이스
      description: QA 허브의 테스트 케이스 ID (예. TC-03). 없으면 비워 두세요.
  - type: dropdown
    id: area
    attributes:
      label: 영역
      options:
${project.areas.map((a) => `        - ${yamlStr(a.name)}`).join('\n')}
    validations:
      required: true
  - type: dropdown
    id: severity
    attributes:
      label: 심각도
      description: "높음: 핵심 기능 불가·데이터 손상·보안 / 보통: 기능 오동작이지만 우회 가능 / 낮음: 표시·문구·사소한 불편"
      options:
        - 높음
        - 보통
        - 낮음
    validations:
      required: true
  - type: textarea
    id: steps
    attributes:
      label: 재현 절차
    validations:
      required: true
  - type: textarea
    id: expected
    attributes:
      label: 기대 결과
      description: 명세(${project.specDocs.map((d) => d.path).join(', ')}) 기준
    validations:
      required: true
  - type: textarea
    id: actual
    attributes:
      label: 실제 결과
    validations:
      required: true
  - type: textarea
    id: screenshot
    attributes:
      label: 스크린샷
  - type: input
    id: environment
    attributes:
      label: 환경
      placeholder: Chrome / Windows 11 / dev 서버 버전
  - type: textarea
    id: agent_notes
    attributes:
      label: 에이전트 분석 (선택)
      description: AI 에이전트가 등록한 경우 의심 코드 위치와 판단 근거를 적습니다.
`;

if (doTemplate) {
  const dir = join(resolve(monorepo), '.github', 'ISSUE_TEMPLATE');
  const file = join(dir, 'qa-report.yml');
  console.log(`\n# 이슈 템플릿 → ${file}`);
  if (existsSync(file) && !flag('force')) {
    console.log('  이미 있습니다. 덮어쓰려면 --force');
  } else if (dryRun) {
    console.log(template);
  } else {
    await mkdir(dir, { recursive: true });
    await writeFile(file, template);
    console.log('  ✓ 작성함 (모노레포에서 커밋하세요)');
  }
}

console.log('\n다음: templates/CLAUDE.qa-section.md 내용을 모노레포 CLAUDE.md 에 붙이고, npm run doctor 로 점검하세요.');
