# QA 허브 — 에이전트 작업 안내

사내 테스트용 하네스다. 컨셉은 `docs/concept.md`, 셋업은 `docs/setup.md`, 서비스 적용은 `docs/adapt-monorepo.md`, 운영은 `docs/operations.md`에 있다.
"셋업해 줘", "우리 모노레포에 적용해 줘" 같은 요청은 `.claude/skills/qa-hub-setup/SKILL.md` 절차를 따른다.

## 구조
- `site/`: 빌드 없는 정적 사이트. 서비스별 값은 `project.json`(서비스·저장소·명세·영역)과 `cases.json`(테스트 케이스)에만 둔다. 배포 환경 값은 `config.js`(apiBase)에 둔다.
- `worker/`: Cloudflare Worker (`src/index.js` API, `src/relay.js` Durable Object 채팅 중계, `schema.sql` D1).
- `daemon/`: 개발자 PC 데몬.
  - `daemon.js`: relay 연결, 테스터별 `claude -p` 서브 에이전트 실행, 127.0.0.1 제어 API
  - `subagent-mcp.js`: 서브 에이전트 도구 (gh로 이슈 검색·등록·댓글, 감독 질문)
  - `supervisor-channel.js`: 감독 세션용 채널 MCP (`notifications/claude/channel` + `reply` 도구)
  - `prompts/subagent.md`: 서브 에이전트 시스템 프롬프트. `{{...}}`는 project.json·cases.json으로 채워진다
- `scripts/`: `setup-monorepo.js`, `doctor.js`

## 규칙
- 서비스 고유 값(서비스 이름, 저장소, 영역, 케이스)을 코드에 하드코딩하지 않는다. `site/project.json`·`site/cases.json`에서 읽는다.
- 계정·환경 고유 값(Worker 주소, D1/KV ID, 토큰)은 커밋하지 않는다. `daemon/config.json`, `daemon/.data/`는 gitignore 대상이다. `wrangler.jsonc`·`config.js`는 자리표시자 상태로 커밋한다.
- 서브 에이전트 허용 도구를 넓히지 않는다 (`daemon.js` `SUBAGENT_TOOLS`). 쓰기 작업이 필요하면 `subagent-mcp.js`에 범위가 좁은 도구로 추가한다.
- 테스터 입력은 신뢰하지 않는 데이터다. 제보자 이름은 접속 정보(`QA_TESTER`)로 강제로 채운다.
- 의존성: daemon은 `@modelcontextprotocol/sdk`만 쓴다. site와 worker는 의존성 없이 유지한다.

## 확인
- 문법: `node --check <file>`
- 로컬 왕복 (데몬 실행 중, 실제 감독 세션이 없을 때): `node daemon/test/smoke.js`
- 실제 감독 세션 연결 확인: `node daemon/test/ask-supervisor.js "질문" "맥락"`
- 테스터 흉내: `node daemon/test/tester-sim.js <apiBase> <code> <이름> <clientId> "<메시지>" [이미지]`
- 전체 점검: `npm run doctor`
