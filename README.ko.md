# qa-hub

> **개발 에이전트가 사람 테스트(QA)를 운영합니다.** 테스터는 본 것을 말하고, 에이전트가 티켓을 쓰고, 프로젝트를 만든 에이전트가 감독합니다.

[English](README.md)

Claude Code나 Codex와 함께 서비스를 만들었고, 이제 사람에게 테스트를 맡길 차례라면 qa-hub를 쓰면 됩니다.
qa-hub는 개발 에이전트가 읽고 따라 하는 하네스입니다. 서비스 코드는 건드리지 않고 그 옆에 QA 허브를 붙입니다.
테스터가 케이스를 따라 하며 본 것을 말이나 스크린샷으로 전하면, 테스터마다 붙는 서브 세션이 코드에서 원인을 찾아
티켓을 등록하고, 명세에 없는 부분은 개발 에이전트가 답합니다.

<p align="center"><img src="docs/assets/flow.ko.svg" alt="qa-hub 한 바퀴: 준비, 제보, 분석, 티켓, 질문, 재확인" width="960"></p>

## 기존 서비스에서 이렇게 동작합니다

예시는 [Huddle](examples/)입니다. 버그를 심어 둔 작은 회의실 예약 서비스이고, qa-hub 코드에는 Huddle 전용 내용이 없습니다.

1. **준비.** 프로젝트에서 에이전트에게 *"qa-hub의 AGENTS.md를 읽고 이 프로젝트 QA 준비해 줘"*라고 말합니다.
   에이전트가 코드를 읽고 `.qa-hub/`에 명세(기대 동작), 테스트 케이스, 테스터 안내, 지식 베이스(FAQ, 용어, 알려진 제약)를
   씁니다. 그다음 Cloudflare 리소스를 만들고 허브를 게시합니다. 개발자는 로그인과 리소스 승인만 하면 됩니다. 서비스 코드는 그대로입니다.
2. **제보.** 테스터는 테스트할 앱 옆에 허브를 열고 케이스 TC-03을 따라 합니다. 그리고 스크린샷과 함께 이렇게 씁니다.
   *"회의실 B 14:00–15:00으로 예약했는데 화면에는 05:00–06:00으로 보여요."* 채울 양식은 없습니다.
3. **분석.** 개발자 PC의 `qa-hub serve`가 이 메시지를 그 테스터 전용 서브 세션(`claude -p` 또는 `codex exec`)에 넘깁니다.
   서브 세션은 지식 베이스와 열린 티켓을 먼저 찾고, 그다음 코드를 읽습니다. 원인은
   `packages/shared/src/time.js`의 `formatTimeRange`가 `getUTCHours()`를 쓰는 것이었습니다.
4. **티켓.** 제보가 모호하면 먼저 되묻습니다. 충분하면 재현 절차, 원인, 심각도, 제보자 이름을 담아 **QA-3**을 등록합니다
   (GitHub Issues 또는 허브 자체 보드). 다른 테스터가 *"저는 10시로 했는데 1시라고 떠요"*라고 하면 새 티켓 대신 QA-3에
   재현 사례로 더합니다.
5. **질문.** *"매주 반복되는 회의는 어떻게 예약해요?"*는 명세에 없습니다. 서브 세션은 추측하지 않고 개발 에이전트(감독)에게
   묻고, 에이전트가 정하거나 개발자에게 묻습니다. 답("v0.3 범위 밖")은 `knowledge/decisions.md`에 남아서, 다음에 같은 질문이
   오면 바로 답합니다.
6. **재확인.** 고친 커밋에 *"fixes QA-3"*이 있으면 머지될 때 qa-hub가 알아채고 제보자에게 재확인을 요청합니다
   (배포가 따로라면 `qa-hub deployed`를 기다림). 제보자가 확인하면 확인 완료, 아니면 다시 열립니다.

## 들어 있는 것

| | |
|---|---|
| **테스터 허브** | 안내, 지금 할 케이스(절차·기대 결과), 통과·실패·막힘, 팀 현황, 명세, 스크린샷을 붙여넣거나 끌어다 놓는 채팅 |
| **개발자 화면** | 티켓, 열린 질문, 접속 중인 테스터, 서브 세션 사용량과 비용, 개인 접속 코드 |
| **서브 세션** | 테스터마다 하나. 읽기 전용 도구와 qa 도구(`search_knowledge`, `search_tickets`, `create_ticket`, `comment_ticket`, `ask_supervisor` 등)만 씁니다. 제보자 이름은 모델이 아니라 접속 정보에서 옵니다 |
| **지식 베이스** | `.qa-hub/knowledge/`와 명세·케이스를 로컬 BM25로 검색합니다(한국어 2글자 단위, 동의어 `aliases.yml`). 결정은 자동으로 쌓이고, 코드를 읽어 답한 질문은 FAQ 후보가 됩니다(`knowledge gaps`, `knowledge promote`) |
| **감독** | 개발 에이전트는 `qa-hub watch`나 MCP 서버 `qa-hub mcp supervisor`로 질문과 이벤트를 받습니다 |
| **재확인** | `reverify.on`: `merge`(기본), `deploy`, `off` |
| **운영** | 턴 기록(`state/turns.jsonl`), `qa-hub usage`, 하루 예산(`subsession.budget`), 실패하거나 느린 턴 알림 |
| **접근 관리** | 공용 코드 또는 테스터별 개인 코드(`qa-hub invite`, SHA-256으로만 저장, 바로 회수 가능), `hub.sharedCode: false`, CSP·프레임 차단, 첨부 이미지 보관 기간(`hub.imageRetentionDays`) |

```
 테스터 ── 허브 (안내 · 케이스 · 진행 · 채팅 · 스크린샷) ── 개발자 화면
              │ HTTPS / WebSocket
              ▼
   Cloudflare Worker ── D1 (콘텐츠, 진행, 채팅, 질문, 티켓) · KV (이미지) · Durable Object (릴레이)
              ▲ 바깥으로 나가는 WebSocket 하나 — 들어오는 포트 없음
              │
   개발자 PC: qa-hub serve
      ├─ 테스터별 서브 세션: claude -p | codex exec   (읽기 전용 + 지식 검색 + 티켓 도구)
      ├─ 지식 베이스: .qa-hub/knowledge/ + 명세 + 케이스 (로컬 BM25, 결정 자동 추가)
      ├─ 질문함  ──이벤트──▶  개발 에이전트(감독): qa-hub watch / answer
      ├─ 수정 감지: 머지된 커밋의 "fixes QA-3" → 제보자에게 재확인 요청
      └─ 트래커: GitHub Issues | builtin
```

## 쓰는 법

프로젝트에서 에이전트에게 이렇게 말하면 됩니다.

> https://github.com/hunydev/qa-hub/blob/main/AGENTS.md 를 읽고 이 프로젝트 QA 준비해 줘.

에이전트가 하네스를 받고, 몇 가지를 묻고, [`guide/`](guide/) 순서대로 진행합니다.
진단 → 인프라 → 콘텐츠 → 오픈 → 감독 → 관찰 → 재확인 → 마무리. 사람은 로그인(Cloudflare, GitHub, 에이전트 CLI)과
만들어지는 리소스 승인만 하면 됩니다.

Claude Code는 플러그인으로도 설치할 수 있습니다: `/plugin marketplace add hunydev/qa-hub` → `/plugin install qa-hub`.

### 자주 보게 될 명령

```bash
qa-hub init --language ko --tracker github --runner claude   # 프로젝트에 .qa-hub/ 만들기
qa-hub doctor                  # 도구, 로그인, 설정, 콘텐츠, Worker, 트래커 점검
qa-hub publish                 # 안내·명세·케이스를 허브에 올리기
qa-hub serve                   # QA 기간 동안 켜 두기
qa-hub watch                   # 감독용 이벤트, 한 줄에 하나
qa-hub answer q-m4x2a1 --decision intended --note "v0.3 범위 밖"
qa-hub invite "김민지"          # 개인 접속 코드 (한 번만 보여 줌)
qa-hub usage                   # 날짜·테스터별 턴, 시간, 비용, 실패
qa-hub report                  # QA 종료 보고서
```

전체 목록은 `qa-hub help`에 있습니다.

## 지원 에이전트

| | 감독 | 서브 세션 실행기 |
|---|---|---|
| Claude Code (데스크톱·CLI) | ✅ 백그라운드 `qa-hub watch`가 끝나면 자동으로 깨어남 | ✅ `claude -p` |
| Codex (CLI) | ✅ 대기 루프 또는 수동 (백그라운드 완료 시 자동 반응 없음, 샌드박스 설정은 `guide/agents/codex.md`) | ✅ `codex exec` |
| ChatGPT 데스크톱 (Codex) | Codex와 같을 것으로 예상, 미확인 | Codex CLI 사용 |

감독과 서브 세션은 서로 다른 에이전트여도 됩니다. 모두 운영자 본인의 로그인(구독 또는 API 키)으로 동작하며,
qa-hub가 로그인을 대신 제공하지 않습니다. 서브 세션이 운영자 계정으로 다른 사람(테스터)의 요청을 처리하므로,
사용하는 플랜의 약관과 사용량 한도를 확인하세요.

## 얼마나 잘 되나

Huddle에서 실제 모델로 측정했습니다([`evals/`](evals/README.md)).

- **품질** (`npm run eval`): 시나리오 21개(심어 둔 버그 8개, 중복 제보, FAQ로 답할 질문, 버그가 아닌 제보, 명세 공백,
  모호한 제보, 프롬프트 인젝션). Claude Haiku 21/21, 버그 8개 모두 원인까지 찾음, 턴 중앙값 11초, 1회 약 $0.09.
  Codex(effort low) 21/21.
- **부하** (`npm run load`): 테스터 20명이 동시에 보내도 실패 없음. 하네스가 턴마다 더하는 시간은 약 1초이고, 나머지는 모델 시간입니다.

## 필요한 것

Node 22 이상, Cloudflare 계정(무료 플랜 가능), `claude` 또는 `codex` CLI, GitHub 기능을 쓰려면 `gh`.
Windows ARM64에서는 wrangler를 WSL에서 실행하세요.

## 저장소 구성

| 경로 | |
|---|---|
| [`AGENTS.md`](AGENTS.md), [`guide/`](guide/) | 에이전트가 따라 하는 단계별 안내 |
| `runtime/` | `qa-hub` CLI와 로컬 런타임(`serve`, 실행기, 트래커, MCP 서버, 수정 감지) |
| `worker/` | Cloudflare Worker(API, 릴레이)와 D1 스키마 |
| `hub/` | 정적 허브 앱(테스터·개발자 화면, 한국어·영어) |
| `templates/instance/` | `qa-hub init`이 프로젝트에 만드는 `.qa-hub/` |
| [`examples/`](examples/README.md) | 리허설용 예시 프로젝트 Huddle(심어 둔 버그 포함) |
| [`evals/`](evals/README.md) | 품질·부하 측정 결과와 시나리오 |
| `scripts/`, `test/` | 검사, 단위 테스트, e2e(가짜 모델), 평가·부하 실행기 |
| [`docs/`](docs/design.md) | 설계 문서, `assets/` 다이어그램 |

기여: PR마다 CI에서 `npm run check`, `npm test`, `npm run e2e`가 돕니다. [CLAUDE.md](CLAUDE.md)를 참고하세요.

상태: v0.1.10, 초기 단계. MIT 라이선스.
