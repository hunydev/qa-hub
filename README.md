# QA 허브

> **테스터는 말하고, 개발 맥락을 아는 에이전트가 티켓을 쓴다.**

서비스 오픈 전 사내 테스트용 하네스다. 구성은 세 가지다.
- 테스터가 보는 **가이드·체크리스트 사이트**
- 제보를 받는 **AI 채팅**
- 모노레포를 개발하던 **감독 에이전트**와의 연결

테스터가 이상한 점을 채팅으로 말하면 에이전트가 처리한다.
1. 정보가 부족하면 되묻는다.
2. 명세와 코드로 판단한다.
3. 중복을 확인한다.
4. GitHub 이슈로 정리한다. 판단이 안 서는 것은 개발 세션(감독)에게 묻는다.

```
 테스터 브라우저 ── QA 허브 사이트 (site/, GitHub Pages 등)
   │  가이드 · 테스트 케이스 · 팀 진행 현황 · 등록된 이슈 · 채팅 · 탭 캡처
   │ HTTPS / WSS
   ▼
 Cloudflare Worker (worker/)
   ├─ D1  : 진행 현황 · 이슈 요약 · 채팅 기록
   ├─ KV  : 탭 캡처 이미지
   └─ Durable Object "Relay" : 채팅 중계
   ▲ WSS (개발자 PC가 바깥으로 여는 연결 하나. 포트 개방 없음)
   │
 개발자 PC (모노레포가 있는 곳)
   ├─ daemon/daemon.js
   │    └─ 테스터마다 서브 에이전트: claude -p (Haiku, 읽기 전용 + 이슈 도구)
   │         └─ subagent-mcp.js : search_issues · get_issue · create_issue · comment_issue · ask_supervisor
   └─ 감독 세션: 평소 쓰는 대화형 claude  ◀── supervisor-channel.js (Claude Code channels)
                                               질문이 세션에 끼어 들어오고 reply 도구로 답한다
```

## 문서

| 문서 | 내용 |
|---|---|
| [docs/concept.md](docs/concept.md) | **컨셉**: 풀려는 문제, 역할, 제보 처리 흐름, 설계 원칙, 검토한 대안, 한계 |
| [docs/setup.md](docs/setup.md) | **셋업**: Cloudflare · 사이트 · 데몬 · 감독 세션, 동작 확인 |
| [docs/adapt-monorepo.md](docs/adapt-monorepo.md) | **기존 모노레포에 적용**: 명세, CLAUDE.md, 이슈 템플릿·라벨, project.json, 테스트 케이스 |
| [docs/operations.md](docs/operations.md) | **운영**: 테스트 기간 루틴, 데이터, 사용량, 장애 대응, 보안 점검 |
| [examples/](examples/README.md) | **리허설**: 버그 8개를 심은 예시 모노레포(Huddle)와 정답지 |

## 빠른 시작

```powershell
# 0) 서비스 정보와 케이스 채우기
#    site/project.json, site/cases.json  (처음엔 examples/ 의 Huddle 그대로 리허설 가능)
# 1) Worker 배포  → docs/setup.md 1장
# 2) site/config.js 의 apiBase 설정 후 사이트 배포
# 3) 데몬 설정
copy daemon\config.example.json daemon\config.json   # 값 채우기
npm --prefix daemon install
npm run setup:monorepo -- --monorepo C:\path\to\monorepo
npm run doctor
# 4) 실행
npm run daemon
.\daemon\start-supervisor.ps1          # 다른 터미널. 확인 창은 직접 승인
```

에이전트에게 맡기려면 이 폴더에서 Claude Code를 열고 **"QA 허브 셋업해 줘"**라고 하면 된다. 그러면 [`.claude/skills/qa-hub-setup`](.claude/skills/qa-hub-setup/SKILL.md) 스킬이 진행한다.

## 폴더

```
site/         QA 허브 사이트 (정적). project.json · cases.json · config.js 를 서비스에 맞게 바꾼다
worker/       Cloudflare Worker (API, Relay DO, D1 스키마)
daemon/       개발자 PC 데몬, 서브 에이전트 MCP, 감독 채널 MCP, 프롬프트, 테스트 스크립트
scripts/      setup-monorepo.js (라벨·이슈 템플릿), doctor.js (점검)
templates/    모노레포에 넣을 것: CLAUDE.md QA 섹션, 명세 템플릿
examples/     리허설용 Huddle 모노레포 + 정답지
docs/         컨셉 · 셋업 · 적용 · 운영
```

## 요구 사항

- Node 22+, GitHub CLI(`gh`) 로그인, Claude Code CLI 로그인
- Cloudflare 계정 (무료 플랜 가능). wrangler는 Windows ARM64면 WSL에서 쓴다
- 감독 연결은 Claude Code **channels**(연구 미리보기)를 쓴다. 직접 만든 채널은 `--dangerously-load-development-channels`로 불러오며 CLI 대화형 세션에서만 된다
