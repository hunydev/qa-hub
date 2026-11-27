# 셋업 (모노레포가 있는 PC에서 처음 한 번)

순서: **준비물 → Cloudflare Worker → QA 허브 사이트 → 데몬 → 감독 세션 → 점검**.
서비스별 내용(명세, 케이스, 영역)은 [adapt-monorepo.md](adapt-monorepo.md)에서 따로 준비한다. 처음이면 [examples/](../examples/README.md)의 Huddle로 리허설부터 해도 된다.

> 에이전트에게 맡기려면 이 저장소에서 Claude Code를 열고 "QA 허브 셋업해 줘"라고 하면 된다.
> 그러면 [`.claude/skills/qa-hub-setup`](../.claude/skills/qa-hub-setup/SKILL.md)이 이 순서대로 진행한다.
> 로그인과 Claude Code 확인 창은 직접 해야 한다.

## 0. 준비물

| 항목 | 확인 방법 | 비고 |
|---|---|---|
| Node 22 이상 | `node -v` | 데몬이 내장 WebSocket을 쓴다 |
| GitHub CLI 로그인 | `gh auth status` | 모노레포 저장소에 이슈·라벨을 쓸 권한이 필요하다 (`repo` 범위) |
| Claude Code CLI 로그인 | `claude auth status` → `"loggedIn": true` | 서브 에이전트와 감독 세션이 쓴다. 데스크톱 앱에 들어 있는 CLI도 따로 로그인해야 한다 |
| Cloudflare 계정 | 대시보드 로그인 | 무료 플랜으로 충분하다 (Workers, D1, KV, SQLite 기반 Durable Object) |
| wrangler | `npx wrangler --version` | **Windows ARM64에서는 WSL에 설치**한다 (아래 참고) |

## 1. Cloudflare Worker

```bash
cd worker
npx wrangler login
npx wrangler d1 create qa-hub              # 출력의 database_id → wrangler.jsonc
npx wrangler kv namespace create SHOTS     # 출력의 id → wrangler.jsonc
npx wrangler d1 execute qa-hub --remote --file schema.sql
```

`wrangler.jsonc`에서 바꿀 것:
- `<D1_DATABASE_ID>`, `<KV_NAMESPACE_ID>`
- `ALLOWED_ORIGINS`: QA 허브 사이트 주소. GitHub Pages라면 `https://<owner>.github.io`처럼 끝 슬래시 없이 쓴다.

비밀값 두 개를 넣는다. **프롬프트에 직접 입력하는 방식이 가장 안전하다.** 파이프로 넣으면 Windows 줄바꿈(CRLF)이 섞여 인증이 계속 실패할 수 있다.
```bash
npx wrangler secret put ACCESS_CODE    # 테스터 접근 코드 (팀 채널에 공유할 값)
npx wrangler secret put DAEMON_TOKEN   # 데몬 토큰 (길고 무작위로. 예: openssl rand -hex 24)
npx wrangler deploy                    # 출력의 https://qa-hub-api.<subdomain>.workers.dev 를 기록
```

확인 (배포 직후 몇 초는 이전 버전이 응답할 수 있다):
```bash
curl https://qa-hub-api.<subdomain>.workers.dev/api/health          # {"ok":true}
curl -H "x-access-code: <ACCESS_CODE>" https://qa-hub-api.<subdomain>.workers.dev/api/status
```

### Windows ARM64: WSL에서 wrangler 쓰기
wrangler의 로컬 실행 엔진(workerd)에는 Windows ARM64 빌드가 없다. 배포는 WSL(Ubuntu, aarch64)에서 한다.
```bash
# WSL 안에서
curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
. ~/.nvm/nvm.sh && nvm install 22
npm i -g wrangler@4
cd /mnt/c/<qa-hub 경로>/worker
wrangler login --browser=false   # 출력된 링크를 Windows 브라우저에서 열기. localhost:8976 콜백이 WSL로 전달된다
```
PowerShell에서 `wsl -- bash -lc '...'`로 명령을 넘기면 `$` 변수와 따옴표가 깨지기 쉽다. 스크립트 파일로 만들어 `wsl -- bash /mnt/c/.../script.sh`로 실행한다.

## 2. QA 허브 사이트

1. `site/config.js`의 `apiBase`를 Worker 주소로 바꾼다.
2. `site/project.json`과 `site/cases.json`을 서비스에 맞게 채운다. 방법은 [adapt-monorepo.md](adapt-monorepo.md)를 본다.
3. 배포 방법을 하나 고른다.

| 방법 | 언제 | 하는 일 |
|---|---|---|
| **GitHub Pages (public 저장소)** | 가이드가 외부에 보여도 될 때 | 저장소 Settings → Pages → Source: GitHub Actions. main에 푸시하면 `.github/workflows/pages.yml`이 `site/`를 배포한다 |
| GitHub Pages (Enterprise의 private/internal 저장소) | 회사가 GitHub Enterprise Cloud일 때 | Pages 접근 제어로 조직 구성원만 보게 할 수 있다. 같은 워크플로를 쓴다 |
| Cloudflare Pages + Access | 사내 인증을 붙이고 싶을 때 | `npx wrangler pages deploy site --project-name qa-hub`, 그리고 Zero Trust → Access로 회사 이메일 도메인만 허용한다 |

API 데이터는 접근 코드가 있어야 보이므로 사이트 자체가 공개여도 진행 현황·채팅은 노출되지 않는다. 다만 가이드·케이스 문서와 개발 서버 주소는 보인다.

배포한 주소는 Worker의 `ALLOWED_ORIGINS`에 들어 있어야 한다. 바꿨다면 다시 `wrangler deploy` 한다.

## 3. 데몬 (모노레포가 있는 PC)

```powershell
cd daemon
npm install
copy config.example.json config.json
```

`config.json`:
| 키 | 값 |
|---|---|
| `apiBase` | Worker 주소 |
| `daemonToken` | `DAEMON_TOKEN`과 같은 값 |
| `monorepoPath` | 모노레포 절대 경로. 서브 에이전트의 작업 폴더가 된다 |
| `claudePath` | `claude` (PATH에 있을 때) 또는 claude 실행 파일 전체 경로 |
| `subagentModel` | `haiku` (기본). 판단이 부족하면 `sonnet` |
| `maxConcurrent` | 동시에 돌릴 서브 에이전트 수 (기본 3) |
| `controlPort` | 127.0.0.1 제어 포트 (기본 4700) |
| `supervisorTimeoutSec` | 감독 답을 기다리는 최대 시간 (기본 600) |

모노레포 쪽 준비(라벨·이슈 템플릿)를 한다.
```powershell
cd ..
npm run setup:monorepo -- --monorepo C:\path\to\monorepo    # 라벨 생성 + .github/ISSUE_TEMPLATE/qa-report.yml 작성
npm run doctor                                              # 전부 ✅ 가 될 때까지
```
그다음 템플릿을 모노레포에 커밋하고, [CLAUDE.md 섹션](../templates/CLAUDE.qa-section.md)을 모노레포 CLAUDE.md에 붙인다.

실행:
```powershell
npm run daemon
# relay 연결됨. 접속 중인 테스터: 없음  ← 이 줄이 보이면 정상
```

## 4. 감독 세션

데몬을 한 번 실행하면 `daemon/.data/supervisor.mcp.json`이 만들어진다. 그다음 새 터미널에서 실행한다.
```powershell
.\daemon\start-supervisor.ps1            # 모노레포 폴더로 이동해 채널과 함께 claude 실행
.\daemon\start-supervisor.ps1 --continue # 그 폴더의 마지막 대화를 이어서
```

처음 실행하면 Claude Code가 확인 창을 띄운다. **직접 확인한다.**
1. 이 폴더를 신뢰할지
2. 개발 채널(`server:qa-supervisor`)을 불러올지

연결되면 데몬 로그에 `감독 채널 연결됨 (1)`이 찍힌다. 이 세션에서 평소처럼 개발하면 된다.

- 채널은 **CLI 대화형 세션에서만** 동작한다 (`-p`/SDK/데스크톱 앱 Code 탭 미확인).
- Team/Enterprise 조직에서 채널이 막혀 있으면 관리자 설정 `channelsEnabled`가 필요하다.
- 이미 쓰던 감독 세션이 있다면 그 세션을 종료하고 `start-supervisor.ps1 --resume <세션ID>`로 채널을 붙여 다시 연다.

## 5. 동작 확인

1. QA 허브 사이트에 테스터로 들어간다 (이름 + 접근 코드). 오른쪽 위 에이전트가 **연결됨**인지 본다.
2. 테스트 케이스 하나를 "통과"로 바꿔 팀 현황에 반영되는지 본다.
3. 채팅에 일부러 모호하게 "안 돼요"라고 보낸다 → 되묻는 답이 와야 한다.
4. 알고 있는 버그를 구체적으로 제보한다 → 이슈가 등록되고, 감독 세션에 `fyi` 알림이 보여야 한다.
5. 명세에 없는 동작을 제보한다 → 테스터 화면에 "담당 개발 에이전트에게 물어보는 중…"이 뜨고, 감독 세션에 질문이 와야 한다.

브라우저 없이 확인하려면 `daemon/test/`의 스크립트를 쓴다.
```powershell
cd daemon
node test/tester-sim.js <apiBase> <ACCESS_CODE> 테스트 sim-test-00000001 "제보 내용" [캡처.jpg]
node test/ask-supervisor.js "질문" "맥락"    # 감독 세션에 질문이 가고 답이 돌아오는지
```
