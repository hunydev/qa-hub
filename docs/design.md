# qa-hub 설계 문서 (v0.1.3)

> 상태: v0.1 구현 완료 · 2026-11-28 · v0.1.1(이미지 첨부, 지식 베이스) 2026-11-29
> 근거: Huddle 데모 구현과 실측(Claude Code CLI·데스크톱, Codex CLI 0.169)
>
> **구현 확인 (Huddle 리허설)**: 제보 → 티켓(builtin), 비동기 질문 → 감독(Claude Code 데스크톱, background 깨우기) → 서브 세션 재개 → needs-spec,
> 재검증(fix-ready → 테스터 확인 → verified), Codex 실행기(이미지·세션 이어가기·MCP), 테스터 화면·개발자 화면.
> **2차 검증 (가이드대로 새로 구축)**: GitHub 트래커(중복 → 기존 이슈 댓글 + 허브 미러, 새 이슈·라벨, fix-ready → verified 시 이슈 닫힘),
> `hub pages`(Pages 저장소 생성·배포, CORS), Codex 감독 wait-loop(`--add-dir <harness>` + 로컬 네트워크 허용 필요).
> 아직 실측하지 않은 것: ChatGPT 데스크톱.

---

## 1. 한 줄 정의

> **개발 에이전트가 사람 테스터를 맞이하고, 그들의 말을 티켓으로 바꾸고, QA 기간을 운영하게 해 주는 하네스.**

- **쓰는 사람**: AI 에이전트(Claude Code, Codex 등)와 함께 서비스·기능·도구를 개발하는 개발자
- **쓰는 때**: 1차 개발이 끝나고, 사내·팀·QA팀처럼 실제 사람에게 테스트를 맡기려 할 때
- **형태**: 설치형 제품이 아니다. 개발자의 에이전트가 읽고 따라 하는 **가이드 + 런타임 코드 + 템플릿** 저장소다 (스킬·플러그인 성격)
- **주인공**: 개발자의 에이전트. 개발자는 지시하고 결정한다

## 2. 결정 사항 요약

| # | 결정 | 내용 |
|---|---|---|
| D1 | 지원 에이전트 | Claude Code(데스크톱·CLI), Codex(ChatGPT 데스크톱·CLI) |
| D2 | 감독 연결 | Claude Code channels에 의존하지 않는다. "백그라운드 완료 → 메인 세션 재반응"을 기본으로 하고, 안 되는 에이전트는 대체 방식을 쓴다 |
| D3 | 질문 흐름 | 비동기. 서브 세션은 질문을 남기고 차례를 끝낸다. 답이 오면 다시 불려 마무리한다 |
| D4 | 티켓 저장소 | GitHub Issues 또는 **허브 자체 티켓 보드**(D1) + 내보내기(CSV/Markdown). 외부 트래커는 나중에 어댑터로 |
| D5 | 관찰 | 에이전트에게 묻기(요약·판단) + 허브의 **개발자 화면**(한눈에 보기) |
| D6 | 재검증 순환 | 수정이 감지되면(builtin: 커밋 `fixes QA-3`, github: qa 이슈가 completed로 닫힘) 제보자에게 재확인을 요청한다. `reverify.on`: `merge`(바로) · `deploy`(`qa-hub deployed`까지 보류) · `off`(수동 `ticket … fix-ready`) |
| D7 | 계정 | 운영자 본인의 로그인(구독 또는 API 키)으로 동작한다. 하네스는 로그인을 제공하지 않는다. 플랜 약관 확인을 안내한다 |
| D8 | 사이트 | 허브 앱은 서비스와 무관한 범용 정적 앱이다. 서비스 내용은 Worker API에서 받는다. 기본 호스팅은 GitHub Pages |
| D9 | 화면 전달 | 탭 공유·캡처(`getDisplayMedia`)는 쓰지 않는다. 테스터가 직접 찍은 스크린샷을 채팅에 **붙여넣기·📎 첨부·끌어다 놓기**로 보낸다 |
| D10 | 지식 베이스 | 서브 세션은 코드를 읽기 전에 로컬 지식 베이스를 검색한다(§9.1). 임베딩·API 키 없이 BM25. 감독의 결정은 자동으로 쌓여 같은 질문이 다시 올라오지 않는다 |
| D11 | 허브 화면 | 허브는 대시보드가 아니라 작업 도구다. 테스터 화면은 테스트할 앱 옆에 붙여 쓰는 패널(지금 할 케이스 → 결과 → 아래 채팅), 개발자 화면은 "결정이 필요한 것" → 티켓 상세 순. 기본 허브는 하네스가 책임지고(빌드 없는 정적 앱), 프로젝트는 `hub.theme.accent`만 바꾼다. 직접 만들려면 Worker API(§11)를 쓴다 |

## 3. 용어

| 용어 | 뜻 |
|---|---|
| **개발자** | qa-hub를 쓰는 사람. 서비스 담당 |
| **개발 에이전트 (감독)** | 개발자와 함께 서비스를 만든 에이전트 세션. qa-hub를 설치하고, QA 기간 동안 서브 세션의 질문에 답한다 |
| **서브 세션** | 테스터 한 명을 맡는 가벼운 에이전트 세션. 헤드리스로 실행되고 대화가 이어진다 |
| **테스터** | 테스트를 맡은 사람. 계정 없이 이름과 접근 코드로 들어온다 |
| **허브** | 테스터와 개발자가 보는 웹 화면 + Cloudflare 백엔드 |
| **하네스** | 이 저장소. 가이드, 런타임 코드, 템플릿 |
| **인스턴스** | 서비스 하나에 대한 qa-hub 설정과 콘텐츠. 개발자 프로젝트 안의 `.qa-hub/` |
| **로컬 런타임** | 개발자 PC에서 도는 `qa-hub` 명령과 데몬. 중계 연결, 서브 세션 실행, 질문 전달을 맡는다 |

## 4. 전체 흐름

| 단계 | 누가 | 무엇을 | 산출물 | 사람이 할 일 |
|---|---|---|---|---|
| **0. 진입** | 개발자 → 에이전트 | "qa-hub 써서 테스트 준비해 줘" + 저장소 주소 | — | 지시 |
| **1. 진단** | 에이전트 | 하네스 받기, 에이전트 종류·능력 확인, OS·도구 확인, GitHub 사용 여부·저장소·공개 범위 확인 | `.qa-hub/qa-hub.config.json` 초안 | 질문에 답 |
| **2. 기반 구축** | 에이전트 | wrangler 설치 → Cloudflare 로그인 요청 → D1·KV·Worker 배포 → 허브 사이트 배포(Pages) → 트래커 준비(라벨·템플릿 또는 자체 보드) | 배포된 허브, 비밀값 | 로그인, 외부 리소스 생성 승인 |
| **3. 테스트 콘텐츠** | 에이전트 | 코드를 읽고 명세(기대 동작)·영역·테스트 케이스·테스터 안내문 초안 작성 → 개발자 검토 → `qa-hub publish` | `.qa-hub/spec.md`, `cases.yml`, `guide.md` | 검토·수정 |
| **4. 개장** | 에이전트 | 로컬 런타임 실행, 감독 깨우기 방식 시작, 점검, 테스터 공지문 작성 | 공지문 (허브 주소, 접근 코드, 기간, 대상 환경) | 공지 발송 |
| **5. 테스트 운영** | 테스터·서브 세션 | 가이드대로 테스트, 진행 체크, 채팅 제보 → 되묻기 → 판단 → 중복 합치기 → 티켓 | 티켓, 진행 현황 | 테스트 |
| **5a. 질문 처리** | 서브 세션 → 감독 → (개발자) | 모르는 것은 감독에게, 감독이 결정 못 하면 개발자에게 | 결정, 명세 보강 | 필요할 때만 결정 |
| **6. 관찰·처리** | 개발자·에이전트 | "QA 현황 알려줘", 개발자 화면, 티켓 수정 | 수정 커밋 | 우선순위 결정 |
| **7. 재검증** | 에이전트·테스터 | 수정 배포 → 티켓을 "확인 요청"으로 → 제보자에게 안내 → 재확인 | 닫힘 또는 다시 열림 | (v0.1 수동) |
| **8. 종료** | 에이전트 | 리포트 작성, 접근 차단, 데이터·리소스 정리 결정 | `qa-report.md` | 정리 범위 결정 |

QA 기간(4–7단계) 동안 **개발자 PC, 로컬 런타임, 감독 세션이 켜져 있어야 한다.** 꺼지면 허브는 "오프라인"을 안내하고 메시지는 기록만 된다.

## 5. 아키텍처

```
 테스터 / 개발자 브라우저
   │  허브 앱 (범용 정적 앱, GitHub Pages)
   │   - 테스터 화면: 안내·케이스·진행 체크·채팅(이미지 첨부)·내 제보
   │   - 개발자 화면: 진행률·질문함·티켓·테스터별 대화
   │ HTTPS / WSS
   ▼
 Cloudflare Worker  (하네스의 worker/, 인스턴스마다 배포)
   ├─ D1 : 허브 콘텐츠 · 진행 현황 · 채팅 · 질문 · 티켓(자체 보드) · 티켓 요약
   ├─ KV : 테스터가 첨부한 이미지
   └─ Durable Object Relay : 채팅 중계 (로컬 런타임 연결 1개)
   ▲ WSS (개발자 PC가 바깥으로 여는 연결 하나)
   │
 개발자 PC
   ├─ 로컬 런타임  qa-hub serve
   │    ├─ 서브 세션 실행기 (claude -p | codex exec), 테스터별 세션 이어가기
   │    ├─ 서브 세션용 MCP (이슈 검색·등록·댓글, 질문 남기기)
   │    ├─ 질문함 (로컬 상태 + D1 기록)
   │    └─ 제어 API 127.0.0.1
   └─ 개발 에이전트 (감독)
        ├─ 깨우기: qa-hub watch (백그라운드) | 대기 루프 | 수동 | 헤드리스 분기
        └─ 답하기: qa-hub answer … | MCP qa_answer
```

### 5.1 하네스와 인스턴스

| | 하네스 (이 저장소) | 인스턴스 (개발자 프로젝트의 `.qa-hub/`) |
|---|---|---|
| 내용 | 가이드, 런타임 코드, 허브 앱, Worker, 템플릿 | 설정, 명세, 케이스, 안내문, 로컬 상태 |
| 갱신 | git pull / 플러그인 업데이트 | 개발자·에이전트가 편집 |
| 커밋 | 하네스 저장소 | 프로젝트 저장소 (로컬 상태와 비밀값은 프로젝트 밖) |

```
qa-hub/ (하네스)
├─ AGENTS.md                 모든 에이전트의 진입점: "이 순서대로 읽고 따라 하라"
├─ CLAUDE.md                 → AGENTS.md 참조 (Claude Code용 진입)
├─ .claude-plugin/           Claude Code 플러그인 정의 (선택 설치 경로)
├─ guide/                    에이전트용 단계별 가이드 (에이전트 중립 Markdown)
│  ├─ 00-overview.md  01-diagnose.md  02-infra.md  03-content.md
│  ├─ 04-open.md  05-supervise.md  06-observe.md  07-reverify.md  08-close.md
│  └─ agents/claude-code.md  agents/codex.md     에이전트별 차이
├─ runtime/                  로컬 런타임 (Node 22, 의존성: MCP SDK)
│  ├─ cli.js                 qa-hub 명령
│  ├─ daemon/  mcp/  runners/ (claude.js, codex.js)  trackers/ (github.js, builtin.js)
├─ worker/                   Cloudflare Worker
├─ hub/                      허브 정적 앱 (테스터·개발자 화면)
├─ templates/instance/       .qa-hub 뼈대
└─ examples/huddle/          리허설 데모 + 정답지

<프로젝트>/.qa-hub/ (인스턴스)
├─ qa-hub.config.json        설정 (§10)
├─ spec.md                   기대 동작 (명세)
├─ cases.yml                 테스트 케이스
├─ guide.md                  테스터 안내문
├─ knowledge/                지식 베이스: faq.md, known-issues.md, codemap.md, decisions.md(자동) (§9.1)
├─ prompts/                  (선택) 서브 세션 프롬프트 덮어쓰기
(로컬 상태: 비밀값, 세션 매핑, 이미지 사본, 렌더링된 프롬프트 → 프로젝트 밖 사용자 폴더. 0.1.12부터)
```

### 5.2 허브 콘텐츠는 API로 받는다

허브 앱은 서비스 내용을 하나도 담지 않는다. `qa-hub publish`가 인스턴스의 명세·케이스·안내문·영역을 Worker(D1)에 올리고, 허브 앱은 `GET /api/hub`로 받아 그린다.
- 케이스를 고쳐도 사이트를 다시 배포할 필요가 없다
- 명세를 허브 안에서 보여 주므로 private 저장소 링크 문제가 없다
- 허브 앱 배포 시 인스턴스마다 다른 값은 `apiBase` 하나뿐이다

## 6. 에이전트 중립성

### 6.1 능력 진단 (1단계)

에이전트는 자기 종류를 밝히고, 런타임은 실제로 확인한다 (`qa-hub doctor --agent`).

| 능력 | 확인 방법 | 쓰임 |
|---|---|---|
| `background_wake` 백그라운드 작업 완료 시 메인 세션 재반응 | 에이전트 자기 신고 + 시험 (`qa-hub watch --test`) | 감독 깨우기 방식 |
| `mcp` MCP 서버 사용 | 설정 확인 | 감독용 MCP 도구 |
| `headless_cli` | `claude --version` / `codex --version`, 로그인 상태 | 서브 세션 실행기 |
| `session_resume` | 실행기 시험 | 테스터별 대화 유지 |
| `image_input` | 실행기 시험 | 첨부 이미지 이해 |

### 6.2 지원 매트릭스 (실측 기준)

| | Claude Code CLI | Claude Code 데스크톱 | Codex CLI | ChatGPT 데스크톱 (Codex) |
|---|---|---|---|---|
| 감독: 백그라운드 재반응 | ✅ | ✅ | ❌ (0.169) | ❓ 확인 필요 |
| 감독: MCP 도구 | ✅ | ✅ | ✅ | ❓ |
| 서브 세션 실행기 | `claude -p` ✅ | (CLI 사용) | `codex exec` ✅ | (CLI 사용) |
| 세션 이어가기 | `--resume` ✅ | — | `exec resume` ✅ (모노레포 폴더 안에서) | — |
| 이미지 | 파일 Read ✅ | — | `-i` ✅ | — |
| MCP 자동 승인 | `--allowedTools` ✅ | — | `-c mcp_servers.<s>.tools.<t>.approval_mode="approve"` ✅ | — |
| 읽기 범위 제한 | `dontAsk` + 허용 목록 (모노레포 밖 차단은 미검증) | — | ❌ read-only도 전체 읽기 가능 | — |

서브 세션은 어떤 감독을 쓰든 **CLI(`claude` 또는 `codex`) 중 하나가 PC에 설치·로그인되어 있어야** 한다. 감독과 서브 세션은 서로 다른 에이전트여도 된다.

### 6.3 감독 깨우기 방식

| 방식 | 동작 | 대상 | 특징 |
|---|---|---|---|
| **background** (기본, 가능할 때) | 감독이 `qa-hub watch`를 백그라운드로 띄운다. 이벤트가 생기면 출력하거나 종료해 감독을 깨운다. 감독이 처리하고 다시 띄운다 | Claude Code | 개발과 동시에 처리, 실시간 |
| **wait-loop** | 감독 전용 세션이 `qa-hub watch --once`(또는 MCP `qa_wait_for_event`)로 다음 이벤트를 기다리고, 처리하고, 다시 기다린다 | Codex 등 재반응이 없는 에이전트 | 기다리는 동안 그 세션은 대화를 못 한다. 사람이 끼어들면 중단 |
| **manual** | 질문이 쌓인다. 개발자가 "QA 질문 확인해"라고 하면 처리한다 | 전부 | 가장 단순. 테스터 대기가 길어질 수 있다 |
| **headless-fork** | 로컬 런타임이 감독 세션을 헤드리스로 분기해(`codex exec fork`, `claude -p --resume … --fork-session`) 답을 받는다. 원본 세션에는 나중에 요약을 보고한다 | CLI 세션 이어가기가 되는 에이전트 | 자동, 개발 흐름을 방해하지 않는다. 원본 세션은 답한 사실을 모른다 |

설정 `supervisor.wake`로 고른다. 1단계 진단 결과로 기본값을 제안한다.

### 6.4 서브 세션 실행기 인터페이스

```ts
interface Runner {
  id: 'claude' | 'codex'
  check(): Promise<{ ok: boolean; version: string; loggedIn: boolean }>
  run(input: {
    cwd: string                 // 프로젝트 루트 (모노레포)
    sessionId?: string          // 이어갈 세션
    systemPrompt: string        // 렌더링된 서브 세션 지침
    message: string             // 테스터 메시지 (+ 첨부 설명)
    images: string[]            // 첨부 이미지 로컬 경로
    mcp: { name: string; command: string; args: string[]; env: Record<string, string>; autoApprove: string[] }
    model?: string; effort?: string
    onEvent(e: { kind: 'tool' | 'message'; name?: string }): void   // 테스터 화면 상태 표시용
  }): Promise<{ sessionId: string; text: string }>
}
```

| | claude | codex |
|---|---|---|
| 실행 | `claude -p --output-format stream-json --verbose` | `codex exec --json -C <cwd>` |
| 이어가기 | `--resume <id>` / 새로: `--session-id <uuid>` | `codex exec resume <id>` (cwd에서 실행) |
| 지침 | `--append-system-prompt` | 첫 메시지 앞에 붙이거나 `-c developer_instructions` (확인 필요) |
| 도구 제한 | `--allowedTools` + `--disallowedTools` + `--permission-mode dontAsk` | `-s read-only` + 셸 비활성화 방법 확인 필요 |
| MCP | `--mcp-config <file> --strict-mcp-config` | `-c mcp_servers.<s>.command/args/env` |
| 이미지 | 프롬프트에 경로 → Read | `-i <file>` |
| 모델 | `--model haiku` | `-m <가벼운 모델> -c model_reasoning_effort="low"` |

### 6.5 진입점

- **`AGENTS.md`**: 모든 에이전트가 읽는 진입 문서. 역할, 단계, 가이드 위치, 사람에게 맡길 것을 적는다.
- **`CLAUDE.md`**: `AGENTS.md`를 보라는 한 줄과 Claude 전용 팁.
- **Claude Code 플러그인** (선택): `guide/`를 스킬로 노출한다.
- 개발자는 에이전트에게 이렇게만 말하면 된다: "github.com/hunydev/qa-hub 의 AGENTS.md를 읽고 테스트 준비해 줘"

## 7. 질문 프로토콜 (비동기)

### 7.1 흐름

```
서브 세션: 명세에 없음 → ask_supervisor(question, context)
   │   지난 결정(knowledge/decisions.md)과 비슷하면 보내지 않고 그 결정을 돌려준다 → 서브 세션이 그대로 처리
   │   (맞는 게 없으면 force: true로 다시 보냄)
   ▼  "확인 후 알려드릴게요" → 차례 종료
   │                                                  테스터 화면: "개발 담당 확인 중"
   ▼
질문함: status = open
   │  감독 깨우기 (§6.3)
   ▼
감독: 코드·명세·개발 맥락 확인
   ├─ 결정 가능 → qa-hub answer <id> --decision intended|bug|undecided --note "..." [--tester-message "..."]
   └─ 결정 불가 → 개발자에게 질문 → 답을 받아 answer, 필요하면 spec.md 보강 후 publish
   ▼
질문함: status = answered → decisions.md에 추가 → 로컬 런타임이 그 테스터의 서브 세션을 이어서 실행
   ▼
서브 세션: 답을 반영해 처리 (설명만 / 버그 등록 / needs-spec 등록) → 테스터에게 안내
```

### 7.2 질문 데이터

```jsonc
{
  "id": "q_7",
  "tester": "정테스터", "clientId": "…", "sessionId": "…",
  "question": "지난 시간 예약이 되는데 의도된 동작인가요?",
  "context": "spec F3에 과거 시간 규칙 없음. validation.js에 검사 없음",
  "status": "open | answered | expired",
  "decision": "intended | bug | undecided",
  "note": "감독이 서브 세션에 주는 설명",
  "testerMessage": "테스터에게 전할 문구 (선택)",
  "decidedBy": "agent | human",
  "createdAt": "…", "answeredAt": "…"
}
```

### 7.3 정책

| 설정 | 값 | 뜻 |
|---|---|---|
| `supervisor.batch` | `immediate` / `"15m"` 등 | 깨우기를 즉시 할지 모아서 할지 |
| `supervisor.expireAfter` | 예: `"4h"` | 답이 없으면 `undecided`로 처리하고 needs-spec 티켓으로 남긴다 |
| `supervisor.escalate` | `when-unsure` (기본) / `always` / `never` | 감독이 개발자에게 넘기는 기준 |

같은 내용의 질문이 다시 오면 서브 세션은 이전 답(또는 needs-spec 티켓)을 따른다. 런타임이 답을 `knowledge/decisions.md`에
자동으로 쌓고, `ask_supervisor`가 보내기 전에 비슷한 결정을 찾아 돌려주므로 이 규칙이 강제된다(시간 초과로 처리된 질문은 쌓지 않는다).
감독이 결정한 내용은 회차가 끝나면 `spec.md`에 옮기는 것을 원칙으로 한다.

## 8. 티켓

### 8.1 상태

```
open ──▶ fix-ready(확인 요청) ──▶ verified ──▶ closed
  │            │
  │            └──▶ reopened ──▶ open
  └──(needs-spec 라벨: 결정 대기, 결정되면 open 또는 closed)
```
`fix-ready`는 수정이 감지되면 자동으로(커밋 `fixes QA-3`, GitHub 이슈가 completed로 닫힘; `reverify.on: deploy`면 `qa-hub deployed` 때), 또는 감독이 `qa-hub ticket <id> fix-ready`로 지정한다. 테스터 화면에 "재확인 요청"을 띄우고, 재확인 결과는 서브 세션이 받아 `verified` 또는 `reopened`로 바꾼다.

### 8.2 트래커 어댑터

```ts
interface Tracker {
  search(q: string, opts?: { includeClosed?: boolean }): Promise<TicketSummary[]>
  get(id: string): Promise<Ticket>
  create(t: NewTicket): Promise<TicketSummary>
  comment(id: string, body: string): Promise<void>
  setState(id: string, state: TicketState): Promise<void>
}
```
| | github | builtin |
|---|---|---|
| 저장 | GitHub Issues (`gh`), 상태는 라벨(`qa:fix-ready` 등) + open/closed | D1 `tickets`, `ticket_comments` |
| 개발자가 보는 곳 | GitHub + 개발자 화면 | 개발자 화면 |
| 내보내기 | — | `qa-hub export --format csv|md` |
| 준비 | 라벨·이슈 템플릿 생성 | 없음 |

티켓 본문 항목(공통): 제보자, 관련 케이스, 영역, 심각도, 재현 절차, 기대 결과, 실제 결과, 스크린샷(테스터 첨부), 환경, 에이전트 분석(의심 코드 위치·감독 답변).

## 9. 테스트 콘텐츠 (3단계)

| 파일 | 내용 | 작성 지침 |
|---|---|---|
| `spec.md` | 테스트 대상 버전의 기대 동작 | 규칙마다 숫자·경계값, 화면 문구는 실제와 같게, 해석 기준(시간대 등), **범위 밖 목록 필수**, 기능 ID(F1…) |
| `cases.yml` | 테스트 케이스 | `id: TC-01`, area, feature, steps, expected. 경계값을 밟게, 기대 결과는 화면에서 확인 가능하게, 케이스당 확인 1–4개 |
| `guide.md` | 테스터 안내문 | 대상 환경 주소·계정, 기간, 진행 방법, 문의처 |
| `config.areas` | 영역 5–8개 | 기능 묶음 단위, `기타` 포함 |

에이전트는 코드(라우트·검증 로직·화면 문구)와 기존 문서에서 초안을 만든다. 확인되지 않는 내용은 지어내지 않고 개발자에게 묻는다. `qa-hub lint`가 형식(케이스 ID, 없는 영역, 빈 범위 밖, 채우지 않은 지식 템플릿)을 검사한다.

### 9.1 지식 베이스 (서브 세션용 RAG)

서브 세션은 가벼운 모델이 사람과 실시간으로 대화하는 자리다. 매번 코드를 뒤지면 느리고, 같은 질문이 감독에게 반복해 올라간다.
그래서 개발 에이전트가 3단계에서 **미리 답을 정리해 두고**, 서브 세션은 `search_knowledge` 도구로 먼저 찾는다.

| 파일 | 누가 | 내용 |
|---|---|---|
| `knowledge/faq.md` | 개발 에이전트 (3단계) | 테스터가 물을 만한 질문과 답 (로그인, 테스트 계정, 이번 버전에 없는 것) |
| `knowledge/known-issues.md` | 개발 에이전트 (3·6단계) | 의도된 동작과 이유, 이미 아는 버그와 티켓 번호 |
| `knowledge/codemap.md` | 개발 에이전트 (3단계) | 영역별 화면 → 파일·함수, API 경로, 검증 위치, **화면 문구** |
| `knowledge/decisions.md` | 런타임 (자동) | 감독의 답: 질문, 결정, 메모, 맥락 |
| `knowledge/aliases.yml` | 개발 에이전트 (선택) | 같은 뜻의 말 묶음: 테스터가 쓰는 말과 명세·화면의 말 (`- [주말, 토요일, 일요일]`) |
| spec · cases · guide · `content.context` 문서 | 기존 | 함께 색인 |

- **검색 방식**: 로컬 BM25. 마크다운은 `##` 제목 단위로 나누고(긴 절은 1,200자 안팎에서 문단 단위로 자름), 케이스는 하나씩 한 덩어리.
  토큰은 영문 단어(+camelCase·snake_case 조각)와 한중일 글자 2-gram이라 형태소 분석기 없이 한국어 조사 변화에도 맞는다.
- **임베딩을 쓰지 않는 이유**: 에이전트 중립(D1)·로그인 비제공(D7) 원칙상 별도 API 키를 요구하지 않는다. 문서 규모(수십~수백 덩어리)에서는
  화면 문구·기능 이름이 겹치는 어휘 검색으로 충분하고, 결과를 판단하는 것은 서브 세션 모델이다.
- **갱신**: `serve`가 검색할 때마다 파일 변경 시각을 보고 바뀌었으면 다시 색인한다. 재시작 필요 없음. 지식 파일은 Worker에 올리지 않는다.
- **동의어**: 질문에 `aliases.yml` 한 묶음의 말이 있으면, 같은 묶음의 다른 말로 쓰인 덩어리도 맞는 것으로 본다(점수 0.8배).
  일치율(coverage)도 그만큼 올라가므로 "일요일에도 되나요?"가 "토요일(주말)" 결정과 이어진다. Huddle 예시: 0.53 → 0.63, "공휴일" 0.11 → 0.45.
- **빈틈 기록**: 지식 베이스에 없는 테스터 **질문**에 코드나 명세로 답한 서브 세션은 `note_knowledge_gap`으로 질문과 답을 남긴다
  (로컬 상태 폴더의 `knowledge-gaps.jsonl`, 이름 제거). 검색 점수만으로는 판단하지 않는다: 대화체 한국어는 맞는 FAQ가 1위여도 일치율이 0.2대로
  낮고, 관련 없는 질문도 흔한 2-gram 때문에 0.4 가까이 나온다. 개발 에이전트는 `qa-hub knowledge gaps`로 FAQ 후보를 답과 함께 받는다.
- **품질 확인**: `qa-hub knowledge search "테스터가 쓸 말"`로 상위 3개 안에 맞는 덩어리가 나오는지 본다. 안 나오면 제목에 테스터의 표현을 넣거나 동의어를 더한다.
- **결정 옮기기**: `qa-hub knowledge promote <id> --to spec|faq|known-issues --text "…"`가 결정을 명세의 "QA 중 정한 규칙" 절,
  FAQ, 알려진 동작 중 한 곳에 넣고 decisions.md에서 빼 `.qa-hub/decisions-archive.md`(색인 안 함)로 옮긴다. 명세로 옮기면 `publish`.
- **회차 마감**: 남은 결정을 옮기고, 빈틈을 FAQ에 넣고, 고친 항목은 known-issues.md에서 뺀다. decisions.md와 archive의 맥락 줄은 제보를 인용하므로 커밋 전에 검토한다.

## 10. 설정 스키마 (`.qa-hub/qa-hub.config.json`)

```jsonc
{
  "timezone": "Asia/Seoul",          // 사람이 읽는 모든 시각(허브, 로그, 결정, 리포트)의 표시 기준. 저장은 UTC
  "service": { "name": "Huddle", "version": "v0.3", "description": "사내 회의실 예약 서비스" },
  "target": { "url": "https://dev.example.com", "notes": "사내망 또는 VPN 필요" },
  "content": { "spec": "spec.md", "cases": "cases.yml", "guide": "guide.md", "context": ["CLAUDE.md", "docs/architecture.md"] },
  "areas": [ { "label": "area:booking", "name": "예약 만들기", "features": ["F3"] } ],
  "tracker": { "type": "github", "repo": "owner/name" },          // 또는 { "type": "builtin" }
  "hub": { "apiBase": "https://qa-hub-api.<sub>.workers.dev", "siteUrl": "https://owner.github.io/qa-hub-huddle" },
  "supervisor": { "agent": "claude-code", "wake": "background", "batch": "immediate", "expireAfter": "4h", "escalate": "when-unsure" },
  "subsession": { "runner": "claude", "model": "haiku", "effort": null, "maxConcurrent": 3 },
  "local": { "controlPort": 4700 }
}
```
비밀값(`DAEMON_TOKEN`, 접근 코드)은 설정 파일에 두지 않는다. 로컬 상태 폴더의 `secrets.json`(프로젝트 밖: Windows `%LOCALAPPDATA%\qa-hub\…`, macOS `~/Library/Application Support/qa-hub/…`, Linux `~/.local/state/qa-hub/…`, `QA_HUB_STATE_HOME`으로 변경)에 둔다. 0.1.11까지 쓰던 `.qa-hub/state/`는 처음 실행할 때 옮긴다.

## 11. 백엔드 (Cloudflare Worker)

### 11.1 인증
| 키 | 누가 | 용도 |
|---|---|---|
| `ACCESS_CODE` | 테스터 | 허브 테스터 화면, 채팅, 이미지 업로드 (공용; `hub.sharedCode: false`로 끌 수 있음) |
| 개인 코드 (`qa-hub invite`) | 테스터 한 명 | 위와 같음. 이름이 코드에 묶이고(제보자·진행 표시), 자기 대화만 읽음. D1에는 SHA-256만 저장, 회수하면 열린 채팅도 닫힘 |
| `ADMIN_CODE` | 개발자 | 개발자 화면 |
| `DAEMON_TOKEN` | 로컬 런타임 | 중계 연결, 콘텐츠 publish, 질문·티켓 기록 |

### 11.2 API (기존 + 추가)
| 경로 | 권한 | 상태 |
|---|---|---|
| `GET /api/hub` | tester | **추가**: 서비스 정보·안내문·명세·영역·케이스 |
| `PUT /api/hub` | daemon | **추가**: publish |
| `GET·PUT /api/progress` | tester | 기존 |
| `GET /api/tickets`, `GET /api/tickets/:id` | tester(본인 제보)·admin | **변경**: 이슈 요약 → 티켓(트래커 무관) |
| `POST·PATCH /api/tickets` | daemon | **변경** |
| `GET /api/questions`, `PATCH /api/questions/:id` | admin·daemon | **추가**: 질문함 |
| `GET /api/messages` | tester(본인)·admin(전체) | 기존 + 관리자 |
| `POST /api/shots`, `GET /shots/:key` | tester / 공개 키 | 기존 |
| `GET /api/admin/overview` | admin | **추가**: 진행률, 테스터, 미답 질문, 티켓 통계 |
| `GET /ws` | tester·daemon·admin | 기존 + 관리자 실시간 갱신 |

### 11.3 D1 추가 테이블
`hub_content`(키-값 JSON), `questions`, `tickets`·`ticket_comments`(builtin 트래커와 GitHub 미러 공용), `testers`(이름, 첫 접속, 마지막 접속).

## 12. 로컬 런타임 명령

| 명령 | 누가 쓰나 | 하는 일 |
|---|---|---|
| `qa-hub doctor [--agent]` | 에이전트 | 도구·로그인·설정·Worker·트래커·능력 점검 |
| `qa-hub init` | 에이전트 | `.qa-hub/` 뼈대 생성 |
| `qa-hub infra deploy` | 에이전트 | D1·KV 생성, 스키마, Worker 배포 (wrangler 래핑) |
| `qa-hub hub deploy` | 에이전트 | 허브 앱 배포 (Pages 워크플로 또는 Cloudflare Pages) |
| `qa-hub lint` / `publish` | 에이전트 | 콘텐츠 검사 / Worker에 올리기 |
| `qa-hub knowledge search "…"` / `stats` | 에이전트 | 서브 세션이 찾을 내용 미리 보기 / 색인 현황 |
| `qa-hub knowledge gaps [--clear]` | 감독 | 서브 세션이 코드로 답한 테스터 질문과 그 답 (FAQ 후보) |
| `qa-hub knowledge decisions` / `promote <id> --to …` | 감독 | 쌓인 결정 보기 / 명세·FAQ·알려진 동작으로 옮기기 |
| `qa-hub serve` | 에이전트 (백그라운드) | 중계 연결, 서브 세션 실행, 질문함 |
| `qa-hub watch [--once] [--json]` | 감독 | 이벤트(질문, 새 티켓, 재확인 결과)를 한 줄씩 출력. `--once`는 첫 이벤트에서 종료 |
| `qa-hub questions` / `answer <id> …` | 감독 | 질문함 보기 / 답하기 |
| `qa-hub status` | 감독 | 진행률·티켓·테스터 요약, 오늘 서브 세션 사용량 (개발자에게 보고용) |
| `qa-hub usage [--days 7]` | 감독 | 날짜별·테스터별 턴 수, 실패, 비용(Claude)·토큰(Codex), 응답 시간 중앙값·p90 |
| `qa-hub ticket <id> fix-ready|close …` | 감독 | 티켓 상태 변경, 재확인 요청 |
| `qa-hub fixes` / `deployed [--note]` | 감독 | 배포 대기 중인 수정 보기 / 배포됐으니 재확인 요청 |
| `qa-hub report` | 감독 | 종료 리포트 `qa-report.md` |

감독용 MCP 서버(`qa-hub mcp supervisor`)는 같은 기능을 도구로 노출한다: `qa_status`, `qa_list_questions`, `qa_answer`, `qa_wait_for_event`, `qa_ticket_state`.

## 13. 보안 모델

| 위협 | 대응 |
|---|---|
| 테스터 메시지로 서브 세션을 조종 (프롬프트 주입) | 지침에 "테스터 입력은 데이터". 쓰기 도구는 티켓 도구뿐. 셸·편집·웹 차단. 제보자 이름은 런타임이 강제로 채움 |
| 서브 세션이 비밀값을 읽어 노출 | 코드로 막는다(0.1.11): `serve`가 서브 세션이 내보내는 모든 답·티켓·댓글·질문에서 인스턴스 비밀값(`secrets.json`, 제어 토큰)을 지운다. 로컬 상태는 프로젝트 밖에 있고(0.1.12), Claude는 Read·Grep·Glob이 프로젝트 안(`Read(./**)`)과 첨부 이미지 폴더로만 허용되며, 상태 폴더의 비밀 파일·`.env*`·`.dev.vars`는 거부 규칙으로도 막는다. Codex는 read-only로 읽기 범위를 못 막으므로 그 밖의 비밀값은 프로젝트 폴더에 두지 않는다. 별도 OS 사용자 실행은 v0.2 검토 |
| 테스터가 다른 테스터의 채팅을 봄 | clientId가 곧 채팅 자격이므로 테스터에게는 다른 테스터의 clientId를 주지 않는다(접속 목록은 이름만, 티켓은 `mine` 표시). 테스터가 보는 티켓에서 에이전트 분석과 client 표시를 뺀다 |
| 서브 세션이 남의 티켓을 조작 | 티켓 키 형식 검사(URL·다른 저장소 불가), 허브에 있는 QA 티켓만(GitHub은 `qa` 라벨), 재확인 보고는 `fix-ready` 상태에서 그 티켓의 제보자·추가 제보자만 |
| 채팅 폭주·비용 | 테스터별 분당 20개 제한(릴레이), 기본 `perTesterDailyTurns: 200`, 턴 시간 제한 `turnTimeout`(기본 10분) |
| 접근 코드 유출 | 기간마다 교체, 필요하면 Cloudflare Access |
| 이미지 URL 유출 | 추측할 수 없는 키(UUID)를 아는 사람만 열 수 있음. `hub.imageRetentionDays`(기본 90일)가 지나면 KV에서 자동 삭제 |
| 공용 코드 유출·추측 | 코드는 12자(약 59비트) 무작위(0.1.10 이전 코드는 `doctor`가 경고). 테스터별 개인 코드와 회수, 공용 코드 끄기 |
| 테스터가 다른 이름을 사칭 | 개인 코드는 이름이 서버에서 정해짐(채팅·티켓 제보자·진행 표시). 공용 코드는 이름을 믿을 수밖에 없음 |
| 허브를 다른 사이트에 끼워 넣기, 주입된 스크립트 | 허브 페이지에 CSP(자체 스크립트만, Worker로만 연결), `frame-ancestors 'none'`/`X-Frame-Options: DENY`, `nosniff`, `no-referrer` (`_headers`, GitHub Pages는 `<meta>`) |
| 지식 베이스에 민감 정보 | 지식 파일은 서브 세션(=테스터 응답)에 그대로 쓰인다. 비밀값·개인정보를 넣지 않는다. decisions.md와 빈틈 기록은 테스터 이름을 남기지 않는다. 빈틈 기록은 프로젝트 밖 로컬 상태 폴더에만 둔다 |
| 비밀값 커밋 | 설정과 비밀값 분리, 비밀값은 프로젝트 밖 상태 폴더, `doctor`가 위치를 보여 준다 |
| 에이전트가 사람 대신 안전 확인 승인 | 가이드에 "로그인·폴더 신뢰·외부 리소스 생성은 사람이 한다" 명시 |

## 14. 버전 범위

### v0.1
- 진입: `AGENTS.md` + `guide/` + Claude Code 플러그인
- 런타임: `doctor`, `init`, `infra deploy`, `hub deploy`, `lint`, `publish`, `serve`, `watch`, `questions`, `answer`, `status`, `ticket`, `report`
- 실행기: claude, codex
- 감독 깨우기: background, wait-loop, manual
- 트래커: github, builtin(+ CSV/MD 내보내기)
- 허브: 테스터 화면(기존 + 내 제보·재확인 안내), 개발자 화면(진행률·질문함·티켓·대화)
- 비동기 질문 프로토콜, 티켓 상태 `fix-ready`(수동)
- 예시: Huddle 리허설
- 문서: README(영어) + 한국어 문서

### v0.2 이후
- 재검증 자동화 (배포 감지 → 안내 → 결과 반영)
- headless-fork 깨우기
- Jira·Linear 어댑터
- 서브 세션 격리 강화 (별도 OS 사용자, 컨테이너)
- 테스터 SSO
- 지식 베이스: 선택형 임베딩 검색(사용자가 키를 준 경우), 코드 심볼 색인

## 15. 검증이 필요한 것

| 항목 | 방법 |
|---|---|
| ChatGPT 데스크톱(Codex)의 백그라운드 재반응·MCP 지원 | 데스크톱 앱에서 `qa-hub watch --test` |
| Claude Code 데스크톱 세션을 CLI에서 이어받기 (headless-fork용) | `claude -p --resume <데스크톱 세션> --fork-session` |
| ~~Codex 서브 세션의 지침 주입 방식~~ | ✅ `developer_instructions` 동작 확인. 단 Windows 명령줄 길이 제한 때문에 전체 지침은 새 세션의 첫 메시지로 보낸다 |
| ~~Codex 가벼운 설정~~ | ✅ `model_reasoning_effort="low"`로 입력 토큰 약 16만 → 2.3만, 응답 12–45초 |
| Codex 서브 세션에서 셸 끄기 | 기능 플래그·설정 확인 |
| Windows 샌드박스에서 AppData 밖 프로젝트의 셸 동작 | 일반 경로(`C:\work\…`)에서 `codex exec -s read-only` |
| Claude `dontAsk`에서 프로젝트 밖 Read 차단 여부 | 서브 세션에 밖의 파일 읽기 요청 |

## 16. 지금 구현에서 바뀌는 것

| 지금 (`qa-hub` Huddle 하네스) | v0.1 |
|---|---|
| `site/` + `site/project.json`·`cases.json` | 범용 `hub/` 앱 + 콘텐츠는 `/api/hub` (인스턴스에서 publish) |
| `daemon/` 설정 `daemon/config.json` | `runtime/` + 인스턴스 `.qa-hub/qa-hub.config.json` |
| 감독: channels (`supervisor-channel.js`) | `watch`/`answer` + 감독 MCP, channels 제거 |
| `ask_supervisor`가 최대 10분 동기 대기 | 비동기 질문함, 답이 오면 서브 세션 재개 |
| 실행기: `claude -p` 고정 | 실행기 어댑터 (claude, codex) |
| 트래커: GitHub 고정 | 트래커 어댑터 (github, builtin) |
| 이슈 요약 테이블 `issues` | 티켓 테이블 `tickets` (상태 포함) |
| 개발자 화면 없음 | 개발자 화면 |
| 스킬 `.claude/skills/qa-hub-setup` | `AGENTS.md` + `guide/` (+ 플러그인) |
| `scripts/doctor.js`·`setup-monorepo.js` | `qa-hub doctor`·`infra deploy`·트래커 준비 |
