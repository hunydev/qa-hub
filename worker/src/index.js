// QA 허브 API (Cloudflare Worker)
//
//   GET  /api/health
//   GET  /api/status                 에이전트 연결 여부, 접속 중인 테스터     [tester]
//   GET  /api/progress               팀 전체 테스트 진행 현황                [tester]
//   PUT  /api/progress               { tester, caseId, status, note }        [tester]
//   GET  /api/issues                 에이전트가 등록한 이슈 요약              [tester|daemon]
//   POST /api/issues                 이슈 요약 등록/갱신                     [daemon]
//   GET  /api/messages?clientId=     내 채팅 기록                           [tester]
//   POST /api/shots                  탭 캡처 이미지 업로드 (본문 = 이미지)    [tester]
//   GET  /shots/:key                 캡처 이미지 (키를 아는 사람만)
//   GET  /ws                         채팅 WebSocket → Relay Durable Object
//
// [tester] = x-access-code 헤더, [daemon] = Authorization: Bearer <DAEMON_TOKEN>
import { Relay } from './relay.js';
import { safeEqual, now } from './util.js';

export { Relay };

const STATUSES = new Set(['pass', 'fail', 'blocked', 'todo']);
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_SHOT_BYTES = 4 * 1024 * 1024;

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const corsHeaders = cors(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders });

    try {
      const res = await route(req, env, url);
      if (res.status === 101) return res; // WebSocket 업그레이드는 CORS가 필요 없다
      // Durable Object가 돌려준 응답은 헤더가 읽기 전용이라 새 응답으로 복사한다
      const out = new Response(res.body, res);
      for (const [k, v] of Object.entries(corsHeaders)) out.headers.set(k, v);
      return out;
    } catch (err) {
      console.error(err);
      return json({ error: 'internal error' }, 500, corsHeaders);
    }
  },
};

async function route(req, env, url) {
  const { pathname } = url;
  const relay = () => env.RELAY.get(env.RELAY.idFromName('main'));

  if (pathname === '/ws') return relay().fetch(req);
  if (pathname === '/api/health') return json({ ok: true });

  const shot = pathname.match(/^\/shots\/([\w-]{10,80})$/);
  if (shot && req.method === 'GET') {
    const { value, metadata } = await env.SHOTS.getWithMetadata(shot[1], 'arrayBuffer');
    if (!value) return new Response('Not Found', { status: 404 });
    return new Response(value, {
      headers: {
        'content-type': metadata?.type ?? 'image/jpeg',
        'cache-control': 'public, max-age=31536000, immutable',
      },
    });
  }

  if (!pathname.startsWith('/api/')) return new Response('Not Found', { status: 404 });

  const isDaemon = await safeEqual(req.headers.get('authorization') ?? '', `Bearer ${env.DAEMON_TOKEN}`);
  const isTester = isDaemon || (await safeEqual(req.headers.get('x-access-code') ?? '', env.ACCESS_CODE));
  if (!isTester) return json({ error: '접근 코드가 올바르지 않습니다.' }, 401);

  // ----- 상태 -----
  if (pathname === '/api/status' && req.method === 'GET') {
    return relay().fetch('https://relay/status');
  }

  // ----- 테스트 진행 현황 -----
  if (pathname === '/api/progress' && req.method === 'GET') {
    const { results } = await env.DB.prepare(
      'SELECT tester, case_id AS caseId, status, note, updated_at AS updatedAt FROM progress ORDER BY tester, case_id',
    ).all();
    return json(results);
  }
  if (pathname === '/api/progress' && req.method === 'PUT') {
    const body = await req.json().catch(() => ({}));
    const tester = String(body.tester ?? '').trim().slice(0, 30);
    const caseId = String(body.caseId ?? '');
    const note = String(body.note ?? '').slice(0, 1000);
    if (!tester || !/^TC-\d{2}$/.test(caseId) || !STATUSES.has(body.status)) {
      return json({ error: 'tester, caseId(TC-00), status(pass|fail|blocked|todo)가 필요합니다.' }, 400);
    }
    await env.DB.prepare(
      `INSERT INTO progress (tester, case_id, status, note, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (tester, case_id) DO UPDATE SET status = excluded.status, note = excluded.note, updated_at = excluded.updated_at`,
    )
      .bind(tester, caseId, body.status, note, now())
      .run();
    await broadcast(relay(), { type: 'changed', what: 'progress' });
    return json({ ok: true });
  }

  // ----- 이슈 요약 -----
  if (pathname === '/api/issues' && req.method === 'GET') {
    const { results } = await env.DB.prepare(
      `SELECT number, title, url, reporter, case_id AS caseId, severity, area, state, reports,
              created_at AS createdAt, updated_at AS updatedAt
       FROM issues ORDER BY number DESC`,
    ).all();
    return json(results);
  }
  if (pathname === '/api/issues' && req.method === 'POST') {
    if (!isDaemon) return json({ error: 'daemon only' }, 403);
    const b = await req.json().catch(() => ({}));
    if (!Number.isInteger(b.number) || !b.title || !b.url) return json({ error: 'number, title, url이 필요합니다.' }, 400);
    const t = now();
    await env.DB.prepare(
      `INSERT INTO issues (number, title, url, reporter, case_id, severity, area, state, reports, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
       ON CONFLICT (number) DO UPDATE SET
         title = excluded.title,
         state = excluded.state,
         severity = COALESCE(excluded.severity, issues.severity),
         area = COALESCE(excluded.area, issues.area),
         reports = issues.reports + ?,
         updated_at = excluded.updated_at`,
    )
      .bind(
        b.number, String(b.title), String(b.url), String(b.reporter ?? ''), b.caseId ?? null,
        b.severity ?? null, b.area ?? null, b.state === 'closed' ? 'closed' : 'open', t, t,
        b.bump ? 1 : 0,
      )
      .run();
    await broadcast(relay(), { type: 'changed', what: 'issues' });
    return json({ ok: true });
  }

  // ----- 채팅 기록 -----
  if (pathname === '/api/messages' && req.method === 'GET') {
    const clientId = url.searchParams.get('clientId') ?? '';
    if (!/^[\w-]{8,64}$/.test(clientId)) return json({ error: 'clientId가 필요합니다.' }, 400);
    const { results } = await env.DB.prepare(
      `SELECT role, text, shots, created_at AS at FROM messages WHERE client_id = ? ORDER BY id DESC LIMIT 100`,
    )
      .bind(clientId)
      .all();
    return json(results.reverse().map((m) => ({ ...m, shots: JSON.parse(m.shots) })));
  }

  // ----- 탭 캡처 업로드 -----
  if (pathname === '/api/shots' && req.method === 'POST') {
    const type = (req.headers.get('content-type') ?? '').split(';')[0].trim();
    if (!IMAGE_TYPES.has(type)) return json({ error: 'jpeg/png/webp 이미지만 올릴 수 있습니다.' }, 415);
    const body = await req.arrayBuffer();
    if (body.byteLength > MAX_SHOT_BYTES) return json({ error: '이미지는 4MB 이하여야 합니다.' }, 413);
    const key = crypto.randomUUID();
    await env.SHOTS.put(key, body, { metadata: { type, at: now() } });
    return json({ key, url: `${url.origin}/shots/${key}` }, 201);
  }

  return json({ error: 'not found' }, 404);
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  });
}

function cors(req, env) {
  const origin = req.headers.get('origin');
  const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim());
  if (!origin || !allowed.includes(origin)) return {};
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET, POST, PUT, OPTIONS',
    'access-control-allow-headers': 'content-type, x-access-code, authorization',
    'access-control-max-age': '86400',
    vary: 'origin',
  };
}

async function broadcast(stub, msg) {
  await stub.fetch('https://relay/broadcast', { method: 'POST', body: JSON.stringify(msg) });
}
