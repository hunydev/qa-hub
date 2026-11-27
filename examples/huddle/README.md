# Huddle

사내 회의실 예약 서비스 모노레포. 현재 v0.3 사내 테스트 중이다.

## 실행

```bash
npm run dev    # http://localhost:4000
npm test
```

의존성이 없어 `npm install` 없이 바로 실행된다. (Node 20 이상)

## 문서
- [기능 명세](docs/features.md) — 테스트 기준이 되는 기대 동작
- [구조](docs/architecture.md)

## 버그 제보
사내 테스트 중 발견한 문제는 QA 허브의 AI 채팅으로 제보한다. 에이전트가 중복을 확인하고 이 저장소에 `qa` 라벨로 이슈를 등록한다.
직접 등록할 때는 **QA 테스트 제보** 이슈 템플릿을 쓴다.
