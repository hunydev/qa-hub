# Huddle 구조

```
huddle/
├─ apps/
│  ├─ api/            Node 개발 서버 (의존성 없음). REST API + 웹 정적 파일 제공
│  │  └─ src/
│  │     ├─ server.js   HTTP 서버, 정적 파일(/, /shared/)
│  │     ├─ routes.js   /api/* 라우팅, 겹침 검사
│  │     └─ store.js    인메모리 저장소 (회의실 시드, 예약 배열)
│  └─ web/            빌드 없는 ES 모듈 SPA
│     └─ public/       index.html, app.js, styles.css
├─ packages/
│  └─ shared/         API와 웹이 함께 쓰는 유틸
│     └─ src/
│        ├─ time.js        겹침 판정, 시간 표시, 날짜 키
│        └─ validation.js  예약 입력 검증
└─ docs/              기능 명세, 구조 문서
```

## 데이터 흐름
1. 웹은 사용자가 고른 현지 날짜·시간을 `toISOString()`으로 UTC ISO 문자열로 바꿔 보낸다.
2. API는 `packages/shared`의 `validateBooking`으로 검증하고, 같은 회의실 예약과 `overlaps`로 겹침을 검사한다.
3. 화면 표시는 `formatTimeRange`를 쓴다.

## API
| 메서드 | 경로 | 설명 |
|--------|------|------|
| GET | /api/health | 상태 확인 |
| GET | /api/rooms | 회의실 목록 |
| GET | /api/bookings?roomId=&date=&owner= | 예약 조회 (date는 YYYY-MM-DD) |
| POST | /api/bookings | 예약 생성. 400 검증 실패, 409 시간 겹침 |
| DELETE | /api/bookings/:id?owner= | 예약 취소. 403 본인 아님, 404 없음 |
