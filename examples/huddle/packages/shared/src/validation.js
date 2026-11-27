import { durationMinutes } from './time.js';

export const MAX_TITLE_LENGTH = 80;
export const MIN_DURATION_MIN = 30;
export const MAX_DURATION_MIN = 240;

/**
 * 예약 요청을 검증하고 에러 메시지 배열을 돌려준다. 빈 배열이면 통과.
 * @param {object} input  { title, roomId, start, end, attendees, owner }
 * @param {object|undefined} room  예약하려는 회의실
 */
export function validateBooking(input, room) {
  const errors = [];
  const { title, start, end, attendees, owner } = input ?? {};

  if (typeof owner !== 'string' || owner.trim() === '') {
    errors.push('예약자 이름이 필요합니다.');
  }
  if (typeof title !== 'string') {
    errors.push('회의 제목이 필요합니다.');
  } else if (title.length > MAX_TITLE_LENGTH) {
    errors.push(`회의 제목은 ${MAX_TITLE_LENGTH}자 이하여야 합니다.`);
  }
  if (!room) {
    errors.push('존재하지 않는 회의실입니다.');
  }

  const s = Date.parse(start);
  const e = Date.parse(end);
  if (Number.isNaN(s) || Number.isNaN(e)) {
    errors.push('시작/종료 시간이 올바르지 않습니다.');
  } else if (s >= e) {
    errors.push('종료 시간은 시작 시간보다 늦어야 합니다.');
  } else {
    const mins = durationMinutes(start, end);
    if (mins < MIN_DURATION_MIN) errors.push(`최소 ${MIN_DURATION_MIN}분 이상 예약해야 합니다.`);
    if (mins > MAX_DURATION_MIN) errors.push(`최대 ${MAX_DURATION_MIN / 60}시간까지 예약할 수 있습니다.`);
  }

  if (!Number.isInteger(attendees) || attendees < 1) {
    errors.push('참석 인원은 1명 이상이어야 합니다.');
  }

  return errors;
}
