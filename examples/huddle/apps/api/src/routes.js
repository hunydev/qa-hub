import { overlaps, validateBooking, dateKey } from '../../../packages/shared/src/index.js';
import { rooms, bookings, findRoom, addBooking, removeBooking } from './store.js';

/**
 * API 라우터. 처리했으면 true, 해당 경로가 아니면 false를 돌려준다.
 *
 *   GET    /api/health
 *   GET    /api/rooms
 *   GET    /api/bookings?roomId=&date=YYYY-MM-DD&owner=
 *   POST   /api/bookings          { title, roomId, start, end, attendees, owner }
 *   DELETE /api/bookings/:id?owner=
 */
export async function handleApi(req, res, url) {
  const { pathname, searchParams } = url;
  if (!pathname.startsWith('/api/')) return false;

  if (req.method === 'GET' && pathname === '/api/health') {
    return json(res, 200, { ok: true, version: '0.3.0' });
  }

  if (req.method === 'GET' && pathname === '/api/rooms') {
    return json(res, 200, rooms);
  }

  if (req.method === 'GET' && pathname === '/api/bookings') {
    const roomId = searchParams.get('roomId');
    const date = searchParams.get('date');
    const owner = searchParams.get('owner');
    let list = bookings;
    if (roomId) list = list.filter((b) => b.roomId === roomId);
    if (date) list = list.filter((b) => dateKey(b.start) === date);
    if (owner) list = list.filter((b) => b.owner === owner);
    list = [...list].sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    return json(res, 200, list);
  }

  if (req.method === 'POST' && pathname === '/api/bookings') {
    let body;
    try {
      body = await readJson(req);
    } catch {
      return json(res, 400, { errors: ['잘못된 JSON 요청입니다.'] });
    }
    const room = findRoom(body.roomId);
    const errors = validateBooking(body, room);
    if (errors.length) return json(res, 400, { errors });

    const conflict = bookings.find(
      (b) => b.roomId === body.roomId && overlaps(b.start, b.end, body.start, body.end),
    );
    if (conflict) {
      return json(res, 409, {
        errors: [`이미 예약된 시간입니다. (${conflict.title} / ${conflict.owner})`],
      });
    }

    const booking = addBooking({
      roomId: body.roomId,
      title: body.title,
      owner: body.owner.trim(),
      start: body.start,
      end: body.end,
      attendees: body.attendees,
    });
    return json(res, 201, booking);
  }

  const del = pathname.match(/^\/api\/bookings\/([\w-]+)$/);
  if (req.method === 'DELETE' && del) {
    const target = bookings.find((b) => b.id === del[1]);
    if (!target) return json(res, 404, { errors: ['예약을 찾을 수 없습니다.'] });
    if (target.owner !== searchParams.get('owner')) {
      return json(res, 403, { errors: ['본인 예약만 취소할 수 있습니다.'] });
    }
    removeBooking(target.id);
    return json(res, 200, { ok: true });
  }

  return json(res, 404, { errors: ['알 수 없는 API 경로입니다.'] });
}

function json(res, status, data) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
  return true;
}

async function readJson(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}
