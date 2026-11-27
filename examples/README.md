# 리허설용 예시: Huddle

`huddle/`은 버그 8개를 일부러 심어 둔 작은 모노레포(사내 회의실 예약 서비스)다.
실제 서비스에 붙이기 전에 **QA 허브 전체 흐름을 한 번 돌려 보는 용도**다.
`site/project.json`과 `site/cases.json`의 기본값이 이 예시에 맞춰져 있다.

## 리허설 순서

1. `huddle/`을 **qa-hub 밖의 폴더**로 복사하고, 회사 GitHub에 private 저장소로 올린다. (예: `my-org/huddle-rehearsal`)
   ```powershell
   Copy-Item -Recurse examples\huddle C:\work\huddle-rehearsal
   cd C:\work\huddle-rehearsal
   git init -b main; git add -A; git commit -m "huddle rehearsal"
   gh repo create my-org/huddle-rehearsal --private --source . --push
   ```
   qa-hub 밖에 두는 이유가 있다. 서브 에이전트가 모노레포 폴더 안만 읽게 해야 정답지(`huddle-answers.md`)를 못 본다.
2. `site/project.json`의 `repo`를 `my-org/huddle-rehearsal`로 바꾸고, `specDocs[].url`도 그 저장소 주소로 바꾼다.
3. [docs/setup.md](../docs/setup.md)대로 셋업한다. `daemon/config.json`의 `monorepoPath`는 `C:/work/huddle-rehearsal`로 한다.
4. Huddle 개발 서버를 띄운다: `cd C:\work\huddle-rehearsal; npm run dev` → http://localhost:4000
5. QA 허브에 테스터로 들어가서 테스트 케이스를 진행하며 채팅으로 제보한다. 기대하는 동작은 아래와 같다.

| 해 볼 것 | 기대하는 에이전트 동작 |
|---|---|
| "예약이 안 돼요"처럼 모호하게 | 회의실·시간·화면을 되묻는다 |
| TC-04 연속 예약 실패를 구체적으로 | 코드를 읽고 중복을 검색한 뒤 이슈 등록. 분석에 `time.js`의 `overlaps` 지목 |
| 다른 이름으로 같은 버그를 다르게 표현 | 새 이슈를 만들지 않고 기존 이슈에 댓글 + 번호 안내 |
| 시간 표시 화면을 캡처만 보내기 | 이미지를 보고 9시간 차이를 파악해 등록 |
| "주말에도 예약돼요" / "지난 시간도 예약돼요" | 명세에 없음 → 감독에게 질문 → 감독 답에 따라 `needs-spec` 등록 |
| 범위 밖 기능(반복 예약 등) 요청 | 이슈를 만들지 않고 범위 밖이라고 안내 |

다 확인했으면 `site/project.json`·`site/cases.json`을 실제 서비스 것으로 바꾼다. 방법은 [docs/adapt-monorepo.md](../docs/adapt-monorepo.md)에 있다.
