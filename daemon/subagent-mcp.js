// 서브 에이전트(Haiku)용 MCP 서버. claude -p 가 실행할 때마다 띄운다.
// GitHub 작업은 내 PC의 gh 로그인으로 한다. 쓰기는 이슈 등록·댓글만 허용한다.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { readControl, control, run, loadProject, areaMap, SEVERITIES } from './lib.js';

const CLIENT_ID = process.env.QA_CLIENT_ID;
const TESTER = process.env.QA_TESTER;
const ctl = await readControl();
const project = await loadProject();
const AREAS = areaMap(project);
const REPO = project.repo;
const SHOT_PREFIX = `${ctl.apiBase}/shots/`;

const gh = (args, input) => run('gh', [...args, '--repo', REPO], { input });
const setStatus = (state) => control('/status', { clientId: CLIENT_ID, state }).catch(() => {});
const text = (t) => ({ content: [{ type: 'text', text: t }] });
const fail = (t) => ({ content: [{ type: 'text', text: t }], isError: true });

const TOOLS = [
  {
    name: 'search_issues',
    description: '모노레포 저장소의 QA 이슈(qa 라벨)를 검색한다. 이슈를 만들기 전에 중복 확인용으로 반드시 쓴다. query 없이 부르면 최근 열린 이슈 전체.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'GitHub 검색어 (제목/본문 키워드). 증상을 나타내는 짧은 단어 위주' },
        include_closed: { type: 'boolean', description: '닫힌 이슈도 포함할지 (기본 false)' },
      },
    },
  },
  {
    name: 'get_issue',
    description: '이슈 하나의 본문과 최근 댓글을 읽는다.',
    inputSchema: { type: 'object', properties: { number: { type: 'integer' } }, required: ['number'] },
  },
  {
    name: 'create_issue',
    description: '새 QA 이슈를 등록한다. search_issues로 중복이 없음을 확인한 뒤, 재현 절차·기대·실제 결과가 갖춰졌을 때만 쓴다. 제보자는 현재 테스터로 자동 기록된다.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '증상 중심의 짧은 제목 ([QA] 접두어는 자동)' },        area: {
          type: 'string',
          enum: Object.keys(AREAS),
          description: project.areas.map((a) => `${a.label}: ${a.name}`).join(' / '),
        },
        severity: { type: 'string', enum: Object.keys(SEVERITIES), description: '높음: 핵심 기능 불가·데이터 손상·보안 / 보통: 오동작이지만 우회 가능 / 낮음: 표시·문구' },
        test_case: { type: 'string', description: '관련 테스트 케이스 ID (TC-00 형식). 없으면 생략' },
        steps: { type: 'string', description: '재현 절차 (번호 목록)' },
        expected: { type: 'string', description: '기대 결과 (명세 기준)' },
        actual: { type: 'string', description: '실제 결과' },
        environment: { type: 'string', description: '브라우저/OS 등 (아는 경우)' },
        screenshot_urls: { type: 'array', items: { type: 'string' }, description: '테스터 캡처의 이슈 첨부용 URL' },
        agent_notes: { type: 'string', description: '의심 코드 위치(파일:줄)와 원인 추정, 명세 확인 필요 여부' },
        needs_spec: { type: 'boolean', description: '명세에 없는 동작이고 감독도 "미정/결정 필요"라고 했거나 감독이 답하지 못했으면 true' },
      },
      required: ['title', 'area', 'severity', 'steps', 'expected', 'actual'],
    },
  },
  {
    name: 'comment_issue',
    description: '이미 등록된 이슈에 이 테스터의 재현 사례를 댓글로 더한다 (중복 제보일 때).',
    inputSchema: {
      type: 'object',
      properties: {
        number: { type: 'integer' },
        comment: { type: 'string', description: '이번 제보에서 새로 알게 된 점·재현 조건' },
        screenshot_urls: { type: 'array', items: { type: 'string' } },
      },
      required: ['number', 'comment'],
    },
  },
  {
    name: 'ask_supervisor',
    description: '담당 개발 에이전트(감독)에게 묻는다. 명세(docs/features.md)에 없는 동작에 대한 제보는 이슈를 만들기 전에 반드시 이 도구로 의도된 동작인지 확인한다. 그 밖에 코드와 문서로 판단할 수 없을 때도 쓴다. 답을 받을 때까지 몇 분 걸릴 수 있다.',
    inputSchema: {
      type: 'object',
      properties: {
        question: { type: 'string', description: '감독에게 할 질문 (한두 문장)' },
        context: { type: 'string', description: '제보 요약과 스스로 확인한 내용 (본 코드 위치 등)' },
      },
      required: ['question', 'context'],
    },
  },
];

function shotsMarkdown(urls = []) {
  const ok = urls.filter((u) => typeof u === 'string' && u.startsWith(SHOT_PREFIX));
  return ok.length ? ok.map((u, i) => `![캡처 ${i + 1}](${u})`).join('\n') : '_없음_';
}

async function issueSummary(number) {
  const raw = await gh(['issue', 'view', String(number), '--json', 'number,title,url,state,labels']);
  const i = JSON.parse(raw);
  const labels = i.labels.map((l) => l.name);
  return {
    number: i.number,
    title: i.title,
    url: i.url,
    state: i.state === 'CLOSED' ? 'closed' : 'open',
    severity: labels.find((l) => l.startsWith('severity:')) ?? null,
    area: labels.find((l) => l.startsWith('area:')) ?? null,
  };
}

const handlers = {
  async search_issues({ query, include_closed }) {
    await setStatus('searching_issues');
    const args = ['issue', 'list', '--label', 'qa', '--state', include_closed ? 'all' : 'open', '--limit', '30',
      '--json', 'number,title,state,labels,updatedAt'];
    if (query) args.push('--search', query);
    const list = JSON.parse(await gh(args));
    if (!list.length) return text(query ? `"${query}"로 찾은 QA 이슈가 없습니다.` : '등록된 QA 이슈가 없습니다.');
    return text(
      list
        .map((i) => `#${i.number} [${i.state}] ${i.title} (${i.labels.map((l) => l.name).filter((n) => n !== 'qa').join(', ')})`)
        .join('\n'),
    );
  },

  async get_issue({ number }) {
    const raw = await gh(['issue', 'view', String(number), '--json', 'number,title,state,body,comments,labels']);
    const i = JSON.parse(raw);
    const comments = i.comments.slice(-5).map((c) => `--- 댓글 (${c.createdAt.slice(0, 10)})\n${c.body}`).join('\n');
    return text(`#${i.number} [${i.state}] ${i.title}\n라벨: ${i.labels.map((l) => l.name).join(', ')}\n\n${i.body}\n${comments}`);
  },

  async create_issue(a) {
    await setStatus('creating_issue');
    if (!AREAS[a.area] || !SEVERITIES[a.severity]) return fail('area 또는 severity 값이 올바르지 않습니다.');
    const testCase = /^TC-\d{2}$/.test(a.test_case ?? '') ? a.test_case : null;
    const body = [
      `### 제보자\n\n${TESTER}`,
      `### 관련 테스트 케이스\n\n${testCase ?? '_없음_'}`,
      `### 영역\n\n${AREAS[a.area]}`,
      `### 심각도\n\n${SEVERITIES[a.severity]}`,
      `### 재현 절차\n\n${a.steps}`,
      `### 기대 결과\n\n${a.expected}`,
      `### 실제 결과\n\n${a.actual}`,
      `### 스크린샷\n\n${shotsMarkdown(a.screenshot_urls)}`,
      `### 환경\n\n${a.environment || '_미확인_'}`,
      `### 에이전트 분석 (선택)\n\n${a.agent_notes || '_없음_'}`,
      `---\n_QA 허브 에이전트가 ${TESTER} 님의 채팅 제보를 정리해 등록했습니다._\n<!-- qa-hub client=${CLIENT_ID} -->`,
    ].join('\n\n');
    const labels = ['qa', 'qa:agent', a.area, a.severity, ...(a.needs_spec ? ['needs-spec'] : [])];
    const title = `[QA] ${a.title.replace(/^\[QA\]\s*/, '')}`;
    const url = (await gh(['issue', 'create', '--title', title, '--body-file', '-', '--label', labels.join(',')], body)).trim();
    const number = Number(url.split('/').pop());
    await control('/issue', {
      number, title, url, reporter: TESTER, caseId: testCase, severity: a.severity, area: a.area, state: 'open', bump: false,
    });
    return text(`이슈 #${number} 등록 완료: ${title}\n${url}`);
  },

  async comment_issue({ number, comment, screenshot_urls }) {
    await setStatus('creating_issue');
    const body = `**추가 제보** — 제보자: ${TESTER}\n\n${comment}\n\n${screenshot_urls?.length ? shotsMarkdown(screenshot_urls) : ''}\n<!-- qa-hub client=${CLIENT_ID} -->`;
    await gh(['issue', 'comment', String(number), '--body-file', '-'], body);
    const s = await issueSummary(number);
    await control('/issue', { ...s, reporter: TESTER, bump: true });
    return text(`#${number}에 재현 사례를 댓글로 추가했습니다: ${s.title}`);
  },

  async ask_supervisor({ question, context }) {
    const r = await control('/supervisor/ask', { clientId: CLIENT_ID, tester: TESTER, question, context });
    if (r.answer) return text(`감독 답변: ${r.answer}`);
    return fail(r.error ?? '감독 답변을 받지 못했습니다.');
  },
};

const server = new Server({ name: 'qa', version: '0.1.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));
server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const h = handlers[req.params.name];
  if (!h) return fail(`알 수 없는 도구: ${req.params.name}`);
  try {
    return await h(req.params.arguments ?? {});
  } catch (err) {
    return fail(`실패: ${err.message}`);
  }
});
await server.connect(new StdioServerTransport());
