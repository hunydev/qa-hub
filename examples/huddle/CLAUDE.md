# Huddle — 에이전트 작업 안내

사내 회의실 예약 서비스 모노레포. 구조는 `docs/architecture.md`, 기대 동작은 `docs/features.md`가 기준이다.

## 명령
- `npm run dev` — 개발 서버 (http://localhost:4000, API + 웹)
- `npm test` — node:test 단위 테스트
- 의존성 없음. 빌드 단계 없음.

## 규칙
- 시간은 API에서 항상 UTC ISO 문자열로 주고받는다. 표시는 사용자 현지 시간(KST).
- 검증 로직은 `packages/shared`에만 두고 API와 웹이 같이 쓴다.
- 웹은 빌드 없이 브라우저 ES 모듈로 동작한다. `/shared/*` 경로는 개발 서버가 `packages/shared/src`로 연결한다.

## QA 이슈 처리 (사내 테스트 기간)
- 테스터 제보는 QA 허브 에이전트가 이 저장소에 등록한다. 라벨: `qa` + `area:*` + `severity:*`, 에이전트 등록이면 `qa:agent`.
- 본문은 `.github/ISSUE_TEMPLATE/qa-report.yml`의 항목 순서를 따른다. 제보자 이름은 테스터가 말한 이름을 쓴다.
- 등록 전에 열린 `qa` 이슈를 검색해 중복이면 새로 만들지 않고 기존 이슈에 댓글로 재현 사례를 더한다.
- 명세(`docs/features.md`)에 없는 동작은 버그로 단정하지 말고 "명세 확인 필요"로 표시한다.
