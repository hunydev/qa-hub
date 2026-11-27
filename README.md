# QA 허브

사내 테스트 기간에 테스터가 **가이드·체크리스트를 보고**, 이상한 점을 **AI 채팅으로 제보**하면
내 PC의 개발 에이전트가 중복을 확인하고 GitHub 이슈로 정리해 주는 시스템.

```
 테스터 브라우저 (GitHub Pages: site/)
   │  가이드·테스트 케이스·팀 현황·이슈 목록      ── HTTPS ──┐
   │  채팅 + 탭 캡처                              ── WSS ───┤
   ▼                                                        ▼
 Cloudflare Worker (worker/)  ── D1: 진행 현황·이슈 요약·채팅 기록
   │                          ── KV: 탭 캡처 이미지
   │                          ── Durable Object "Relay": 채팅 중계
   ▲  WSS (내 PC가 밖으로 여는 연결 하나뿐, 포트 개방 없음)
 내 PC: daemon/daemon.js
   ├─ 테스터마다 claude -p (Haiku 서브 에이전트, 읽기 전용 + 이슈 도구)
   │     └─ subagent-mcp.js : search_issues / get_issue / create_issue / comment_issue / ask_supervisor
   └─ 제어 API 127.0.0.1:4700
         └─ supervisor-channel.js : 대화형 claude 세션(감독)에 질문을 밀어 넣는 채널
```

## 구성 요소

| 폴더 | 내용 |
|------|------|
| `site/` | GitHub Pages 정적 사이트. `cases.json`이 테스트 케이스, `config.js`가 API 주소 |
| `worker/` | Cloudflare Worker + D1 + KV + Durable Object |
| `daemon/` | 내 PC에서 도는 데몬과 MCP 서버 2개 |

## 감독(메인 개발 에이전트) 연결 방식

Claude Code의 **channels**(연구 미리보기) 기능을 쓴다. 감독은 평소처럼 모노레포에서 대화형 `claude` 세션으로 일한다.
서브 에이전트가 모르는 것을 `ask_supervisor`로 물으면 그 세션에 `<channel source="qa-supervisor" kind="question">` 메시지가 끼어 들어온다.
감독은 `reply` 도구로 답한다. 내 채팅에도 계속 답할 수 있다.

```powershell
# 모노레포 폴더에서
claude --mcp-config <qa-hub>/daemon/.data/supervisor.mcp.json --dangerously-load-development-channels server:qa-supervisor
```

- 직접 만든 채널은 `--dangerously-load-development-channels`가 필요하다. 이 플래그를 쓰면 시작할 때 확인 창이 한 번 뜬다. CLI 대화형 세션에서만 동작한다.
- Team/Enterprise 조직이면 관리자가 `channelsEnabled`를 켜야 한다.

## 설치

### 1. Worker (WSL 또는 wrangler가 되는 환경)
```bash
cd worker
wrangler d1 create qa-hub            # 나온 database_id를 wrangler.jsonc에 넣는다
wrangler kv namespace create SHOTS   # 나온 id를 wrangler.jsonc에 넣는다
wrangler d1 execute qa-hub --remote --file schema.sql
wrangler secret put ACCESS_CODE      # 테스터 접근 코드
wrangler secret put DAEMON_TOKEN     # 데몬 토큰 (긴 랜덤 문자열)
wrangler deploy
```

### 2. 사이트
`site/config.js`의 `apiBase`를 Worker 주소로 바꾸고 main에 푸시하면 Actions가 Pages에 배포한다.
`worker/wrangler.jsonc`의 `ALLOWED_ORIGINS`에 Pages 주소를 넣는다.

### 3. 데몬 (모노레포가 있는 PC)
```powershell
cd daemon
npm install
copy config.example.json config.json   # apiBase, daemonToken, monorepoPath, claudePath 채우기
npm start
```
`claude` CLI는 구독 계정으로 로그인해 두어야 한다(`claude auth login`). `gh`도 로그인되어 있어야 한다.

## 보안 메모
- 서브 에이전트 허용 도구: `Read/Grep/Glob` + 이슈 도구 5개. `Bash/Edit/Write/Web*`은 막는다. `--permission-mode dontAsk`이므로 허용 목록 밖은 자동으로 거부된다.
- 테스터 입력은 신뢰하지 않는 데이터로 다룬다(시스템 프롬프트에 명시). 이슈 제보자 이름은 MCP 서버가 접속 정보로 강제로 채운다.
- 테스터 인증은 공유 접근 코드 하나다. 사내 SSO가 필요하면 Cloudflare Access를 Worker 앞에 둔다.
- 캡처 이미지는 키(UUID)를 아는 사람만 볼 수 있지만 인증은 없다. 이슈 본문에 이미지를 보이게 하려는 선택이다.
