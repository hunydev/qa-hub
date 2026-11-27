// 개발 서버용 인메모리 저장소. 서버를 재시작하면 예약이 초기화된다.
import { randomUUID } from 'node:crypto';

export const rooms = [
  { id: 'room-a', name: '회의실 A', floor: 7, capacity: 4, equipment: ['TV'] },
  { id: 'room-b', name: '회의실 B', floor: 7, capacity: 8, equipment: ['TV', '화이트보드'] },
  { id: 'hall', name: '대회의실', floor: 8, capacity: 20, equipment: ['빔프로젝터', '마이크', '화상회의'] },
  { id: 'booth-1', name: '폰부스 1', floor: 7, capacity: 1, equipment: [] },
];

/** @type {Array<{id:string, roomId:string, title:string, owner:string, start:string, end:string, attendees:number, createdAt:string}>} */
export const bookings = [];

export function findRoom(id) {
  return rooms.find((r) => r.id === id);
}

export function addBooking(data) {
  const booking = { id: randomUUID(), createdAt: new Date().toISOString(), ...data };
  bookings.push(booking);
  return booking;
}

export function removeBooking(id) {
  const idx = bookings.findIndex((b) => b.id === id);
  if (idx === -1) return null;
  return bookings.splice(idx, 1)[0];
}
