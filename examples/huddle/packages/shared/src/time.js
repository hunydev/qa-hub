// 예약 시간 유틸. API와 웹이 함께 쓴다.
// 서버와 클라이언트는 모든 시간을 ISO 8601(UTC) 문자열로 주고받는다.

/** 두 예약 구간이 겹치는지 검사한다. */
export function overlaps(aStart, aEnd, bStart, bEnd) {
  const as = Date.parse(aStart);
  const ae = Date.parse(aEnd);
  const bs = Date.parse(bStart);
  const be = Date.parse(bEnd);
  return as <= be && bs <= ae;
}

/** 예약 길이(분) */
export function durationMinutes(startIso, endIso) {
  return Math.round((Date.parse(endIso) - Date.parse(startIso)) / 60000);
}

const pad = (n) => String(n).padStart(2, '0');

/** "11/27 14:00–15:00" 형태로 표시한다. */
export function formatTimeRange(startIso, endIso) {
  const s = new Date(startIso);
  const e = new Date(endIso);
  const hm = (d) => `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  return `${s.getUTCMonth() + 1}/${s.getUTCDate()} ${hm(s)}–${hm(e)}`;
}

/** ISO 시각이 속한 날짜 키 "YYYY-MM-DD" */
export function dateKey(iso) {
  return new Date(iso).toISOString().slice(0, 10);
}
