# 운영 가이드

## 테스트 기간 루틴

### 시작 전 (D-1)
- [ ] `npm run doctor` 전부 ✅
- [ ] 개발 서버에 테스트 대상 버전이 배포되어 있고, `project.json`의 `service.version`과 맞다
- [ ] 접근 코드를 정해 `wrangler secret put ACCESS_CODE`, 팀 채널에 허브 주소와 함께 공유
- [ ] 알고 있는 버그 하나로 리허설 (제보 → 이슈 → 감독 알림)
- [ ] 이전 테스트의 데이터가 남아 있으면 초기화 (아래)

### 매일
1. 데몬 실행: `npm run daemon`
2. 감독 세션 실행: `.\daemon\start-supervisor.ps1 --continue`. 어제 대화를 이어 가면 그동안의 판단 맥락이 남는다.
3. 감독 세션에서 평소처럼 개발한다. 질문은 끼어 들어와 처리되고, `fyi`로 새 이슈가 알려진다.
4. 하루 한 번 감독에게 "오늘 QA 이슈 정리해 줘"라고 한다. 감독이 `qa` 라벨 이슈를 묶어서 보고하고, `needs-spec` 결정 거리를 올린다.
5. `needs-spec`을 결정하면 감독에게 명세 문서 반영을 맡긴다. 이후 같은 질문은 서브 에이전트가 명세로 답한다.

### 종료
- 접근 코드를 바꾸거나(`wrangler secret put ACCESS_CODE`) Worker를 내려 접수를 막는다.
- 데몬과 감독 세션을 끈다.
- 데이터를 남길지 결정한다. 이슈는 GitHub에 남고, 허브 데이터(진행 현황·채팅·캡처)는 Cloudflare에 남는다.

## 데이터

| 데이터 | 위치 | 지우는 법 |
|---|---|---|
| 테스트 진행 현황 | D1 `progress` | `wrangler d1 execute qa-hub --remote --command "DELETE FROM progress"` |
| 이슈 요약 (허브 표시용) | D1 `issues` | `... --command "DELETE FROM issues"` |
| 채팅 기록 | D1 `messages` | `... --command "DELETE FROM messages"` |
| 탭 캡처 이미지 | KV `SHOTS` | `wrangler kv key list --binding SHOTS` 후 삭제. 이슈 본문에 링크되어 있으니 이슈를 정리한 뒤 지운다 |
| 테스터별 에이전트 대화 | 개발자 PC `~/.claude/projects/<모노레포 경로>/*.jsonl`, 매핑은 `daemon/.data/sessions.json` | `sessions.json`을 지우면 다음 메시지부터 새 대화로 시작한다 |
| 캡처 로컬 사본 | `daemon/.data/shots/` | 그냥 지워도 된다 |

## 사용량과 속도

- 테스터 메시지 하나에 `claude -p`(Haiku) 한 번이 돈다. 실측으로는 답변까지 **10~27초**가 걸렸다. 감독 질문이 끼면 그 시간만큼 늘어난다.
- 사용량은 개발자의 Claude 구독 한도에서 나간다. 테스터가 많거나 대화가 길면 한도에 닿을 수 있다. `maxConcurrent`로 동시 실행 수를 제한한다.
- 대화가 길어지면 컨텍스트가 커진다. 테스트 주기가 바뀌면 `daemon/.data/sessions.json`을 비워 새로 시작한다.

## 장애 대응

| 증상 | 원인 | 해결 |
|---|---|---|
| 허브 입장 시 "접근 코드가 올바르지 않아요"인데 코드는 맞다 | secret에 줄바꿈(CRLF)이 섞여 들어감 | `wrangler secret put ACCESS_CODE`를 프롬프트에 직접 입력해 다시 넣는다 |
| 데몬이 `relay가 DAEMON_TOKEN을 거부` 후 종료 | 같은 원인이거나 값 불일치 | `DAEMON_TOKEN`을 다시 넣고 `config.json`과 맞춘다. `npm run doctor`로 확인한다 |
| 허브에서 에이전트가 계속 **오프라인** | 데몬이 꺼졌거나 다른 데몬이 연결을 가져감 | 데몬 로그를 본다. `다른 데몬이 연결되어 교체`가 보이면 다른 PC의 데몬을 끈다 (relay는 데몬 하나만 유지한다) |
| 브라우저에서 API가 CORS 오류 | `ALLOWED_ORIGINS`에 사이트 주소가 없음 | `wrangler.jsonc`에 추가하고 다시 배포한다. 주소는 끝 슬래시 없이 scheme+host로 쓴다 |
| 배포 직후 잠깐 500·이전 동작 | 배포 전파 지연 | 몇 초 뒤 다시 시도한다 |
| "처리 중에 문제가 생겼어요" 답변 | `claude -p` 실패 (로그인 만료, 사용량 한도, 경로 오류) | 데몬 로그의 `처리 실패` 줄을 본다. `claude auth status`를 확인한다 |
| 테스터 화면이 "물어보는 중…"에서 오래 멈춤 | 감독 세션이 바쁘거나 꺼져 있음 | 감독 세션에서 `list_pending` 도구로 밀린 질문을 확인한다. `supervisorTimeoutSec`이 지나면 서브 에이전트는 `needs-spec`으로 처리한다 |
| 감독 세션에 질문이 안 들어옴 (데몬 로그엔 `감독 채널 연결됨`) | 개발 채널 미승인 또는 조직 정책 | 세션을 다시 열어 확인 창을 승인한다. Team/Enterprise면 관리자에게 `channelsEnabled`를 요청한다 |
| 감독 세션 시작 시 `supervisor.mcp.json 없음` | 데몬을 한 번도 안 띄움 | `npm run daemon`을 먼저 실행한다 |
| 감독 세션이 엉뚱한 질문에 자동으로 답함 | `test/smoke.js`를 실제 감독과 함께 돌림 | smoke.js는 자체 가짜 감독을 붙인다. 실제 감독이 연결된 상태에서는 `ask-supervisor.js`를 쓴다 |
| 이슈에 캡처 이미지가 깨짐 | 캡처 URL 접두어가 `apiBase`와 다름 | MCP 서버는 `<apiBase>/shots/` URL만 첨부한다. Worker 주소를 바꿨다면 `config.json`을 맞춘다 |

## 보안 점검

- 접근 코드는 테스트 기간마다 바꾼다. 퇴사자·외부인에게 공유된 채널에 올리지 않는다.
- 사이트를 public으로 배포했다면 가이드·케이스·개발 서버 주소가 외부에 보인다는 점을 감안한다. 민감하면 Cloudflare Access를 쓴다.
- 서브 에이전트는 모노레포 폴더에서 `Read/Grep/Glob`만 쓴다. 모노레포에 비밀값(.env 등)이 커밋되어 있지 않은지 확인한다.
- 이슈는 개발자 gh 계정으로 등록된다. 등록 내용은 테스터 입력을 바탕으로 에이전트가 쓴 것이므로, 외부 공개 저장소에는 쓰지 않는다.
- `daemon/config.json`과 `daemon/.data/`는 커밋하지 않는다 (`.gitignore`에 들어 있다).
