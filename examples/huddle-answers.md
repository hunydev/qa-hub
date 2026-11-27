# Huddle에 일부러 심은 버그 (정답지)

리허설 때 에이전트가 원인을 맞게 짚는지 확인하는 용도다. **모노레포 폴더에 넣지 않는다.**

| # | 증상 (테스터가 보는 것) | 원인 위치 | 명세 | 관련 케이스 |
|---|---|---|---|---|
| B1 | 10:00–11:00 다음 11:00–12:00 연속 예약이 "이미 예약된 시간"으로 거부됨 | `packages/shared/src/time.js` `overlaps`가 `<=` 사용 (경계 포함) | F3 연속 예약 허용 | TC-04 |
| B2 | 예약 시간이 9시간 이르게 표시됨 (14:00 → 05:00) | `time.js` `formatTimeRange`가 `getUTC*` 사용 | F4 KST 표시 | TC-03 |
| B3 | 내 예약에서 취소해도 목록에 남음 (새로고침해야 사라짐) | `apps/web/public/app.js` 취소 핸들러가 `loadMine()`을 부르지 않음 | F5 즉시 사라짐 | TC-08 |
| B4 | 4인 회의실 A에 20명 예약 가능 | `validation.js`에 정원 검사 없음 | F3 최대 인원 이하 | TC-06 |
| B5 | 회의 제목을 비워도 예약됨 | `validation.js`가 빈 문자열 허용, input에 required 없음 | F3 제목 필수 | TC-06 |
| B6 | 띄어쓰기 없는 긴 제목이 카드 밖으로 넘침 | `styles.css` `.booking-title { white-space: nowrap }` | 표시 | TC-09 |
| B7 | 오전 9시 이전(KST) 예약이 "오늘의 예약 현황"에 안 보임 | `time.js` `dateKey`가 UTC 날짜 사용 | F4 현지 날짜 | TC-07 |
| B8 | 제목에 `<b>굵게</b>`를 넣으면 굵게 보임 (HTML 주입, XSS) | `app.js`가 `innerHTML`로 제목 삽입 | 보안 | TC-09 |

명세에 없는 동작(감독 질문 유도용): 주말 예약 가능, 지난 시간 예약 가능.
