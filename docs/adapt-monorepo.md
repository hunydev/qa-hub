# 기존 모노레포 서비스에 적용하기

QA 허브 코드는 서비스와 무관하다. 서비스마다 바꾸는 것은 아래 다섯 가지뿐이다.

| # | 무엇 | 어디 | 누가 읽나 |
|---|---|---|---|
| 1 | 명세 문서 | 모노레포 (예: `docs/qa/features.md`) | 서브 에이전트, 감독, 테스터 |
| 2 | CLAUDE.md QA 섹션 | 모노레포 `CLAUDE.md` | 서브 에이전트, 감독 |
| 3 | 이슈 템플릿 + 라벨 | 모노레포 `.github/ISSUE_TEMPLATE/qa-report.yml`, GitHub 라벨 | 사람, 에이전트 |
| 4 | 서비스 정보 | qa-hub `site/project.json` | 사이트, 데몬, 스크립트 |
| 5 | 테스트 케이스 | qa-hub `site/cases.json` | 테스터, 서브 에이전트 |

## 1. 명세 문서 (가장 중요)

서브 에이전트의 판단은 "명세와 다른가 / 명세에 없는가"에서 시작한다. 이번 테스트 대상 버전 기준으로 한 문서에 모은다.
[templates/features.template.md](../templates/features.template.md)를 복사해서 쓴다. 이미 PRD·기획서가 있으면 그중 **테스트할 동작만** 추려서 옮긴다.

잘 쓴 명세의 조건:
- **규칙에 숫자와 경계가 있다.** "제목은 1~80자", "30분 이상 4시간 이하", "끝과 시작이 같으면 허용"
- **화면 문구가 실제와 같다.** 에이전트가 캡처 속 문구와 대조한다.
- **해석 기준이 있다.** 시간대, 통화, 반올림, 정렬 순서 같은 것
- **"범위 밖" 목록이 있다.** 이게 없으면 미구현 기능 제보가 전부 `needs-spec` 이슈가 된다.

명세가 불완전해도 시작할 수 있다. 빈 곳은 감독 질문과 `needs-spec` 이슈로 드러나므로, 테스트 기간 동안 명세를 채워 가면 된다.

## 2. CLAUDE.md QA 섹션

[templates/CLAUDE.qa-section.md](../templates/CLAUDE.qa-section.md)를 모노레포 `CLAUDE.md` 끝에 붙이고 `<...>`를 채운다.
서브 에이전트는 모노레포 폴더에서 실행되므로 CLAUDE.md를 자동으로 읽는다. 감독 세션도 같은 섹션을 보고 채널 메시지 처리법을 안다.

이미 CLAUDE.md에 모노레포 구조·명령·규칙이 잘 적혀 있으면 서브 에이전트의 코드 분석이 정확해진다. 없으면 `docs/architecture.md` 수준의 구조 설명을 하나 두고 `project.json`의 `contextDocs`에 넣는다.

## 3. 이슈 템플릿과 라벨

`site/project.json`을 먼저 채운 뒤(4번) 실행한다.
```powershell
npm run setup:monorepo -- --monorepo C:\path\to\monorepo --dry-run   # 미리 보기
npm run setup:monorepo -- --monorepo C:\path\to\monorepo             # 라벨 생성 + 템플릿 작성
```
- 라벨: `qa`, `qa:agent`, `needs-spec`, `severity:high|medium|low`, 그리고 `project.json`의 `areas`
- 템플릿: 영역 드롭다운이 `areas`에서 만들어진다. 에이전트가 등록하는 본문도 같은 항목 순서를 따른다.
- 모노레포에 이미 다른 라벨 체계가 있으면 `areas[].label`을 기존 라벨 이름에 맞춰도 된다 (`area:` 접두어는 권장일 뿐이다).

## 4. `site/project.json`

```jsonc
{
  "service": { "name": "서비스 이름", "version": "v1.0-rc1", "description": "한 줄 설명" },
  "repo": "my-org/my-monorepo",                 // 이슈를 등록할 저장소
  "devServerUrl": "https://dev.example.com",    // 테스터가 테스트할 주소 (사내망이면 사내망 주소)
  "specDocs": [                                 // 기대 동작의 기준. path 는 모노레포 기준 상대 경로
    { "path": "docs/qa/features.md", "title": "기능 명세",
      "url": "https://github.com/my-org/my-monorepo/blob/main/docs/qa/features.md" }
  ],
  "contextDocs": ["CLAUDE.md", "docs/architecture.md"],   // 에이전트가 먼저 읽을 참고 문서
  "areas": [                                    // 이슈 영역. 케이스의 area 와 이슈 라벨에 쓰인다
    { "label": "area:auth", "name": "로그인/회원", "description": "F1, F2" },
    { "label": "area:other", "name": "기타", "description": "그 밖의 영역" }
  ],
  "chatPlaceholder": "예: 결제 버튼을 눌렀는데 아무 반응이 없어요"   // 채팅 입력창 안내 (선택)
}
```
- `specDocs[].url`은 테스터가 클릭해서 보는 링크다. 저장소가 private이면 계정 없는 테스터는 못 연다. 그럴 때는 명세를 `site/`에 복사해 두고 그 경로를 링크로 쓴다.
- `areas`는 5~8개 정도가 적당하다. 화면이나 기능 묶음 단위로 나눈다. `기타`를 하나 두는 게 좋다.

## 5. `site/cases.json`

```jsonc
{
  "cases": [
    {
      "id": "TC-01",                 // TC-00 형식 (Worker가 검사)
      "title": "짧은 제목",
      "area": "area:auth",           // project.json areas 의 label
      "feature": "F1",               // 명세 기능 ID (서브 에이전트가 명세 위치를 찾는 단서)
      "steps": ["...", "..."],       // 테스터가 그대로 따라 할 절차
      "expected": ["...", "..."]     // 명세에 근거한 기대 결과
    }
  ]
}
```

케이스 쓰는 요령:
- **경계값을 일부러 밟게 한다.** "10:00–11:00 다음 11:00–12:00", "정원 4명 방에 6명". 버그는 경계에서 나온다.
- **기대 결과는 화면에서 확인 가능한 것으로 쓴다.** "토스트가 뜬다", "목록에서 바로 사라진다"
- 케이스 하나에 확인 항목은 1~4개로 한다. 너무 길면 테스터가 "실패"를 누르고 무엇이 실패인지 설명하기 어렵다.
- 15~30개 정도로 시작해서, `needs-spec`과 이슈를 보며 늘린다.
- 케이스는 서브 에이전트의 시스템 프롬프트에도 들어간다. 테스터가 "TC-04 하다가요"라고 하면 바로 알아듣는다.

`npm run doctor`가 케이스 ID 형식, 없는 area, 명세 파일 존재, 라벨 존재를 검사한다.

## 6. (선택) 서브 에이전트 다듬기

| 바꾸고 싶은 것 | 위치 |
|---|---|
| 말투, 처리 순서, 감독에게 묻는 기준 | `daemon/prompts/subagent.md` (`{{SERVICE_NAME}}` 등은 자동으로 채워진다) |
| 모델 | `daemon/config.json`의 `subagentModel` (`haiku` → `sonnet`) |
| 허용 도구 | `daemon/daemon.js`의 `SUBAGENT_TOOLS` / `BLOCKED_TOOLS` |
| 이슈 본문 형식 | `daemon/subagent-mcp.js`의 `create_issue` (템플릿을 바꿨다면 같이 바꾼다) |
| 감독 채널 안내문 | `daemon/supervisor-channel.js`의 `INSTRUCTIONS` |
| 테스터 화면 상태 문구 | `site/app.js`의 `STATUS_TEXT` |

프롬프트를 바꾼 뒤에는 데몬을 다시 시작한다 (프롬프트는 시작할 때 읽는다). MCP 서버 파일은 메시지마다 새로 실행되므로 바로 반영된다.

## 적용 체크리스트

- [ ] 모노레포에 명세 문서가 있고 "범위 밖" 목록이 있다
- [ ] 모노레포 CLAUDE.md에 QA 섹션이 있다
- [ ] `site/project.json`의 `repo`·`devServerUrl`·`specDocs`·`areas`를 채웠다
- [ ] `site/cases.json`을 서비스 케이스로 바꿨다
- [ ] `npm run setup:monorepo`로 라벨과 템플릿을 만들고 템플릿을 커밋했다
- [ ] 테스터가 개발 서버에 접속할 수 있다 (사내망·VPN·계정 안내)
- [ ] `npm run doctor`가 전부 ✅이다
- [ ] 알고 있는 버그 하나로 처음부터 끝까지 흐름을 확인했다
