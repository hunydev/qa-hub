# 코드 지도

화면·기능 → 코드 위치. 서브 세션이 코드를 열기 전에 어디를 볼지 정하는 데 쓴다.

## 로그인 (F1, area:login)
- 화면: `apps/web/public/app.js` `renderAuth()` — 이름 입력, 로그아웃 버튼, localStorage 저장
- UI 문구: "로그아웃", "○○ 님"

## 회의실 목록 (F2, area:rooms)
- 데이터: `apps/api/src/store.js` 회의실 시드(room-a, room-b, hall, booth-1)
- API: `GET /api/rooms` → `apps/api/src/routes.js`
- 화면: `app.js` `loadRooms()`

## 예약 만들기 (F3, area:booking)
- 입력 검증: `packages/shared/src/validation.js` `validateBooking` (API와 웹이 같이 씀)
- 겹침 판정: `packages/shared/src/time.js` `overlaps`, API에서 409 응답 → `routes.js`
- 화면: `app.js` 예약 폼 submit 핸들러, 오류는 `#form-error`, 성공 토스트 "예약되었습니다."
- 시간 전송: 웹이 현지 시간을 `toISOString()`(UTC)으로 보냄

## 오늘의 예약 현황 (F4, area:today)
- 화면: `app.js` `loadTimeline()`, 오늘 날짜 `todayKey()`
- 시간 표시: `time.js` `formatTimeRange`, 날짜 키: `time.js` `dateKey`
- API: `GET /api/bookings?date=YYYY-MM-DD`

## 내 예약 / 취소 (F5, area:my-bookings)
- 화면: `app.js` `loadMine()`, 취소 버튼 핸들러, 토스트 "예약이 취소되었습니다."
- API: `DELETE /api/bookings/:id?owner=` — 403 본인 아님, 404 없음 (`routes.js`)

## 공통
- 표시 스타일: `apps/web/public/styles.css` (예약 카드 `.booking-title`)
- 개발 서버, 정적 파일: `apps/api/src/server.js` (`/shared/*` → `packages/shared/src`)
