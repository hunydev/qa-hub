---
name: qa-hub-setup
description: QA 허브(사내 테스트용 가이드 사이트 + AI 제보 접수 + 감독 세션 연결)를 셋업하거나 기존 모노레포 서비스에 적용한다. "QA 허브 셋업해 줘", "우리 모노레포에 QA 허브 붙여 줘", "사내 테스트 준비", "테스트 케이스 만들어 줘", "QA 허브 점검"이라고 하면 사용한다.
---

# QA 허브 셋업·적용 절차

이 저장소(qa-hub) 루트에서 실행한다. 먼저 `docs/concept.md`를 읽어 전체 그림을 잡고, 단계마다 `docs/setup.md`·`docs/adapt-monorepo.md`의 해당 절을 참고한다.
단계를 시작할 때 무엇을 할지 한 줄로 말하고, 끝나면 확인 결과를 말한다.

## 사용자에게 맡길 것 (대신 하지 않는다)

- 각종 로그인: `gh auth login`, `claude auth login`, `wrangler login`. 로그인 URL이 나오면 전달하고 기다린다.
- Claude Code의 폴더 신뢰·개발 채널 불러오기 확인 창. 이건 사용자가 직접 승인하는 안전 장치다.
- 접근 코드 값 결정, 사이트 공개 범위(public Pages / Enterprise Pages / Cloudflare Access) 결정
- 외부에 영향이 있는 첫 실행: 저장소 생성, 라벨 생성, Worker 배포. 무엇을 어디에 만들지 말하고 확인받는다.

## 0. 현황 파악

1. `npm run doctor`를 실행해서 무엇이 준비됐고 무엇이 빠졌는지 본다. 처음이면 대부분 ❌인 것이 정상이다.
2. 사용자에게 확인한다. 이미 정해져 있으면 묻지 않는다.
   - 적용할 모노레포 경로와 GitHub 저장소(owner/name)
   - 테스트 대상 버전, 개발 서버 주소 (테스터가 접속 가능한 주소인지)
   - 명세 문서가 있는지, 어디 있는지
   - 리허설(examples/huddle)을 먼저 할지
   - 사이트 배포 방식

## 1. 모노레포 준비물 (docs/adapt-monorepo.md)

1. **명세**: 기존 문서가 있으면 읽고, 없으면 `templates/features.template.md` 형식으로 초안을 만든다.
   코드(라우트, 검증 로직, 화면 문구)를 읽어 규칙·경계값·문구를 뽑아낸다. 사용자에게 검토를 받는다.
   "범위 밖" 목록을 꼭 채운다. 모르는 부분은 비워 두고 사용자에게 묻는다. 지어내지 않는다.
2. **영역**: 명세의 기능 묶음으로 5~8개 `areas`를 정한다 (`기타` 포함).
3. **`site/project.json`**: service, repo, devServerUrl, specDocs(path, title, url), contextDocs, areas, chatPlaceholder
4. **`site/cases.json`**: 명세 기능마다 정상 1개 이상 + 경계값·오류 케이스를 만든다. ID는 `TC-00` 형식이다.
   기대 결과는 명세 문장에 근거하고, 화면에서 확인 가능하게 쓴다.
5. **CLAUDE.md 섹션**: `templates/CLAUDE.qa-section.md`를 채워 모노레포 CLAUDE.md 끝에 붙인다.
6. **라벨·템플릿**: `npm run setup:monorepo -- --monorepo <경로> --dry-run`으로 보여 준 뒤 확인받고 실행한다. 모노레포에서 템플릿과 CLAUDE.md 변경을 커밋할지 묻는다.

## 2. Cloudflare Worker (docs/setup.md 1장)

1. wrangler를 쓸 수 있는지 확인한다. Windows ARM64면 WSL에 Node 22와 wrangler를 설치한다. 명령은 스크립트 파일로 실행한다.
2. `wrangler login` → URL 전달 → 사용자가 로그인할 때까지 기다린다.
3. D1·KV를 만들고 그 ID를 `worker/wrangler.jsonc`에 넣는다. 스키마를 적용하고 `ALLOWED_ORIGINS`를 설정한다.
4. 비밀값: 사용자에게 터미널에서 `wrangler secret put ACCESS_CODE` / `DAEMON_TOKEN`을 직접 입력하게 한다.
   대신 넣어야 하면 줄바꿈 없이 넣는다: bash `printf '%s' "$V" | wrangler secret put NAME`. PowerShell 파이프는 쓰지 않는다.
   `DAEMON_TOKEN`은 `daemon/config.json`에도 같은 값으로 넣는다. 값을 채팅에 다시 출력하지 않는다.
5. 배포한 뒤 `/api/health`를 확인하고, 접근 코드로 `/api/status`를 확인한다.

## 3. 사이트

1. `site/config.js`의 apiBase를 설정한다.
2. 사용자가 고른 방식으로 배포한다. GitHub Pages면 Settings → Pages → Source: GitHub Actions (`gh api -X POST repos/<o>/<r>/pages -f build_type=workflow`).
3. 배포 주소가 `ALLOWED_ORIGINS`에 있는지 확인한다.

## 4. 데몬·감독

1. `daemon/config.json`을 채운다 (monorepoPath, claudePath, apiBase, daemonToken). `npm --prefix daemon install`을 실행한다.
2. `npm run doctor`가 전부 ✅가 될 때까지 고친다.
3. 데몬을 백그라운드로 실행한다 (`npm run daemon`). 로그에서 `relay 연결됨`을 확인한다.
4. 감독 세션: 사용자의 터미널에서 `.\daemon\start-supervisor.ps1`을 실행하도록 안내하거나 터미널 탭에 띄운다.
   확인 창은 사용자가 승인한다. 데몬 로그에 `감독 채널 연결됨`이 찍히는지 본다.

## 5. 검증

다음을 순서대로 확인하고 결과를 표로 보고한다. 테스트로 만든 이슈는 목록으로 알려 주고, 지울지는 사용자에게 묻는다.
1. `node daemon/test/tester-sim.js ... "안 돼요"` → 되묻는 답
2. 알려진 버그를 구체적으로 제보 → 이슈 등록, 감독 세션에 fyi
3. 같은 버그를 다른 이름·표현으로 → 기존 이슈에 댓글
4. 명세에 없는 동작 → `asking_supervisor` 상태, 감독 답변, `needs-spec` 또는 설명
5. `node daemon/test/ask-supervisor.js` → 실제 감독 답이 돌아옴

리허설이면 결과를 `examples/huddle-answers.md`와 대조한다.

## 하지 않는 것

- 토큰·접근 코드·D1/KV ID를 커밋하거나 채팅에 다시 출력하는 것
- 서브 에이전트 허용 도구에 Bash/Edit/Write/Web*을 추가하는 것
- 사용자 대신 Claude Code 확인 창을 승인하는 것
- 명세 내용을 근거 없이 지어내는 것
