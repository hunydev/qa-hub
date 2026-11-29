// qa-hub API (Cloudflare Worker)
//
// Roles:  tester = x-access-code   admin = x-admin-code   daemon = Authorization: Bearer <DAEMON_TOKEN>
// admin and daemon can read everything a tester can.
//
//   GET  /api/health
//   GET  /api/hub                         hub content (service, guide, spec, areas, cases)   tester+
//   PUT  /api/hub                         publish hub content                                 daemon
//   GET  /api/status                      daemon online, testers online                      tester+
//   GET  /api/progress                    all progress                                        tester+
//   PUT  /api/progress                    { tester, caseId, status, note }                    tester+
//   GET  /api/tickets[?clientId=][&me=]   ticket summaries (testers: `mine` instead of clientId) tester+
//   GET  /api/tickets/search?q=&closed=1  search (builtin tracker); &full=1: all candidates with body  daemon
//   GET  /api/tickets/:key                ticket + comments                                   tester+
//   POST /api/tickets                     create / upsert                                     daemon
//   PATCH /api/tickets/:key               { state?, bump?, title?, url? }                     daemon|admin
//   POST /api/tickets/:key/comments       { author, body }                                    daemon
//   GET  /api/questions[?status=open]     questions to the supervisor                         daemon|admin
//   POST /api/questions                   { id, clientId, tester, question, context }         daemon
//   PATCH /api/questions/:id              { status, decision, note, testerMessage, decidedBy } daemon|admin
//   GET  /api/messages?clientId=          chat history (testers: their own)                  tester+
//   GET  /api/admin/overview              dashboard data (+ usage metrics)                    daemon|admin
//   PUT  /api/metrics                     sub-session usage published by the local runtime    daemon
//   POST /api/shots                       upload a chat image (body = image)                  tester+
//   GET  /shots/:key                      capture image (unguessable key)
//   GET  /api/me                          the tester behind this code (invites fix the name)   tester+
//   GET  /api/invites                     personal access codes (no codes, only metadata)       daemon|admin
//   POST /api/invites                     { name } → { id, name, code } (the code is shown once) daemon|admin
//   DELETE /api/invites/:id               revoke: the code stops working, open chats close      daemon|admin
//   GET  /ws                              WebSocket → Relay
import { Relay } from './relay.js';
import { safeEqual, now, CLIENT_ID, SHOT_KEY, testerAuth, hubSettings, randomCode, sha256hex, ticketForTester, namesOnly } from './util.js';

export { Relay };

const PROGRESS = new Set(['pass', 'fail', 'blocked', 'todo']);
const TICKET_STATES = new Set(['open', 'fix-ready', 'verified', 'closed', 'reopened']);
const DECISIONS = new Set(['intended', 'bug', 'undecided']);
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_SHOT_BYTES = 4 * 1024 * 1024;

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const corsHeaders = cors(req, env);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders });
    try {
      const res = await route(req, env, url);
      if (res.status === 101) return res;
      const out = new Response(res.body, res); // DO responses have immutable headers
      for (const [k, v] of Object.entries(corsHeaders)) out.headers.set(k, v);
      for (const [k, v] of Object.entries(securityHeaders(out.headers.get('content-type'), url))) out.headers.set(k, v);
      return out;
    } catch (err) {
      console.error(err);
      return json({ error: 'internal error' }, 500, corsHeaders);
    }
  },
};

async function route(req, env, url) {
  const { pathname: p } = url;
  const relay = env.RELAY.get(env.RELAY.idFromName('main'));
  const notify = (to, msg) => relay.fetch('https://relay/send', { method: 'POST', body: JSON.stringify({ to, msg }) });

  if (p === '/ws') return relay.fetch(req);
  if (p === '/api/health') return json({ ok: true, version: '0.1.11' });

  const shot = p.match(/^\/shots\/([\w-]{10,80})$/);
  if (shot && req.method === 'GET') {
    const { value, metadata } = await env.SHOTS.getWithMetadata(shot[1], 'arrayBuffer');
    if (!value) return new Response('Not Found', { status: 404 });
    return new Response(value, {
      headers: { 'content-type': metadata?.type ?? 'image/jpeg', 'cache-control': 'public, max-age=31536000, immutable' },
    });
  }

  // Worker static assets (optional hosting mode): anything else that is not /api/ is served by the assets binding
  if (!p.startsWith('/api/')) {
    if (env.ASSETS) return env.ASSETS.fetch(req);
    return new Response('Not Found', { status: 404 });
  }

  const isDaemon = await safeEqual((req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, ''), env.DAEMON_TOKEN ?? '');
  const isAdmin = !isDaemon && (await safeEqual(req.headers.get('x-admin-code') ?? '', env.ADMIN_CODE ?? ''));
  const who = isDaemon || isAdmin ? null : await testerAuth(env, req.headers.get('x-access-code') ?? '');
  const invite = who?.invite ?? null; // a personal code: this tester's name is fixed
  const isTester = isDaemon || isAdmin || Boolean(who);
  if (!isTester) return json({ error: 'invalid access code' }, 401);
  const testerView = Boolean(who); // a tester (not admin/daemon): no other tester's clientId, no agent analysis
  const need = (ok) => (ok ? null : json({ error: 'forbidden' }, 403));
  const body = async () => req.json().catch(() => ({}));
  const DB = env.DB;

  if (p === '/api/me' && req.method === 'GET') return json({ name: invite?.name ?? null, invite: Boolean(invite) });

  // ---------------- personal access codes ----------------
  if (p === '/api/invites' && req.method === 'GET') {
    const deny = need(isDaemon || isAdmin);
    if (deny) return deny;
    const { results } = await DB.prepare(
      'SELECT id, name, created_at AS createdAt, revoked_at AS revokedAt, last_used AS lastUsed FROM invites ORDER BY created_at DESC',
    ).all();
    return json(results);
  }
  if (p === '/api/invites' && req.method === 'POST') {
    const deny = need(isDaemon || isAdmin);
    if (deny) return deny;
    const name = String((await body()).name ?? '').trim().slice(0, 30);
    if (!name) return json({ error: 'name required' }, 400);
    const code = randomCode();
    const id = randomCode(1);
    await DB.prepare('INSERT INTO invites (id, name, code_hash, created_at) VALUES (?, ?, ?, ?)').bind(id, name, await sha256hex(code), now()).run();
    await notify('admins', { type: 'changed', what: 'invites' });
    return json({ id, name, code }, 201);
  }
  const inv = p.match(/^\/api\/invites\/([\w-]{1,20})$/);
  if (inv && req.method === 'DELETE') {
    const deny = need(isDaemon || isAdmin);
    if (deny) return deny;
    const r = await DB.prepare('UPDATE invites SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').bind(now(), inv[1]).run();
    if (!r.meta.changes) return json({ error: 'not found or already revoked' }, 404);
    await relay.fetch('https://relay/kick', { method: 'POST', body: JSON.stringify({ inviteId: inv[1] }) });
    await notify('admins', { type: 'changed', what: 'invites' });
    return json({ ok: true });
  }

  // ---------------- hub content ----------------
  if (p === '/api/hub' && req.method === 'GET') {
    const row = await DB.prepare("SELECT value, updated_at FROM hub_content WHERE key = 'hub'").first();
    return json(row ? { ...JSON.parse(row.value), updatedAt: row.updated_at } : { empty: true });
  }
  if (p === '/api/hub' && req.method === 'PUT') {
    const deny = need(isDaemon);
    if (deny) return deny;
    const b = await body();
    const settings = { sharedCode: b.access?.sharedCode !== false, imageRetentionDays: Number(b.access?.imageRetentionDays ?? 90) };
    await DB.batch(['hub', 'settings'].map((key) => DB.prepare(
      `INSERT INTO hub_content (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).bind(key, JSON.stringify(key === 'hub' ? b : settings), now())));
    await notify('all', { type: 'changed', what: 'hub' });
    return json({ ok: true });
  }

  if (p === '/api/status' && req.method === 'GET') {
    const s = await relay.fetch('https://relay/status').then((r) => r.json());
    return json(testerView ? { ...s, testersOnline: namesOnly(s.testersOnline) } : s);
  }

  // ---------------- progress ----------------
  if (p === '/api/progress' && req.method === 'GET') {
    const { results } = await DB.prepare(
      'SELECT tester, case_id AS caseId, status, note, updated_at AS updatedAt FROM progress ORDER BY tester, case_id',
    ).all();
    return json(results);
  }
  if (p === '/api/progress' && req.method === 'PUT') {
    const b = await body();
    const tester = invite ? invite.name : String(b.tester ?? '').trim().slice(0, 30); // a personal code marks only its own row
    const caseId = String(b.caseId ?? '');
    if (!tester || !/^[\w.-]{1,40}$/.test(caseId) || !PROGRESS.has(b.status)) {
      return json({ error: 'tester, caseId, status(pass|fail|blocked|todo) required' }, 400);
    }
    await DB.prepare(
      `INSERT INTO progress (tester, case_id, status, note, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (tester, case_id) DO UPDATE SET status = excluded.status, note = excluded.note, updated_at = excluded.updated_at`,
    )
      .bind(tester, caseId, b.status, String(b.note ?? '').slice(0, 1000), now())
      .run();
    await notify('all', { type: 'changed', what: 'progress' });
    return json({ ok: true });
  }

  // ---------------- tickets ----------------
  const TICKET_COLS = `key, tracker, number, url, title, reporter, client_id AS clientId, case_id AS caseId, area, severity,
    needs_spec AS needsSpec, state, reports, created_at AS createdAt, updated_at AS updatedAt`;

  if (p === '/api/tickets' && req.method === 'GET') {
    const clientId = url.searchParams.get('clientId');
    const q = clientId
      ? DB.prepare(`SELECT ${TICKET_COLS} FROM tickets WHERE client_id = ? ORDER BY created_at DESC`).bind(clientId)
      : DB.prepare(`SELECT ${TICKET_COLS} FROM tickets ORDER BY created_at DESC`);
    const { results } = await q.all();
    // testers pass their own id as ?me= and get `mine` per ticket instead of everyone's clientId
    return json(testerView ? results.map((t) => ticketForTester(t, url.searchParams.get('me'))) : results);
  }
  if (p === '/api/tickets/search' && req.method === 'GET') {
    const deny = need(isDaemon);
    if (deny) return deny;
    const q = `%${(url.searchParams.get('q') ?? '').trim()}%`;
    const closed = url.searchParams.get('closed') === '1';
    if (url.searchParams.get('full') === '1') {
      // candidates with their body, for ranking by the local runtime (word-level, synonyms)
      const { results } = await DB.prepare(
        `SELECT ${TICKET_COLS}, body FROM tickets ${closed ? '' : "WHERE state NOT IN ('closed', 'verified')"} ORDER BY created_at DESC LIMIT 300`,
      ).all();
      return json(results);
    }
    const { results } = await DB.prepare(
      `SELECT ${TICKET_COLS} FROM tickets WHERE (title LIKE ?1 OR body LIKE ?1)
       ${closed ? '' : "AND state NOT IN ('closed', 'verified')"} ORDER BY created_at DESC LIMIT 30`,
    )
      .bind(q)
      .all();
    return json(results);
  }
  if (p === '/api/tickets' && req.method === 'POST') {
    const deny = need(isDaemon);
    if (deny) return deny;
    const b = await body();
    if (!b.title || !b.reporter) return json({ error: 'title and reporter required' }, 400);
    const tracker = b.tracker === 'github' ? 'github' : 'builtin';
    let { key, number } = b;
    if (tracker === 'builtin' && !key) {
      const row = await DB.prepare(
        `INSERT INTO counters (name, value) VALUES ('ticket', 1)
         ON CONFLICT (name) DO UPDATE SET value = value + 1 RETURNING value`,
      ).first();
      number = row.value;
      key = `QA-${number}`;
    }
    if (!key || !Number.isInteger(number)) return json({ error: 'key and number required for github tickets' }, 400);
    const t = now();
    await DB.prepare(
      `INSERT INTO tickets (key, tracker, number, url, title, body, reporter, client_id, case_id, area, severity, needs_spec, state, reports, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', 1, ?, ?)
       ON CONFLICT (key) DO UPDATE SET title = excluded.title, url = excluded.url, updated_at = excluded.updated_at`,
    )
      .bind(key, tracker, number, b.url ?? null, String(b.title), String(b.body ?? ''), String(b.reporter), b.clientId ?? null,
        b.caseId ?? null, b.area ?? null, b.severity ?? null, b.needsSpec ? 1 : 0, t, t)
      .run();
    await notify('all', { type: 'changed', what: 'tickets' });
    return json(await DB.prepare(`SELECT ${TICKET_COLS} FROM tickets WHERE key = ?`).bind(key).first(), 201);
  }

  const tk = p.match(/^\/api\/tickets\/([\w-]{1,40})(\/comments)?$/);
  if (tk && !tk[2] && req.method === 'GET') {
    const ticket = await DB.prepare(`SELECT ${TICKET_COLS}, body FROM tickets WHERE key = ?`).bind(tk[1]).first();
    if (!ticket) return json({ error: 'not found' }, 404);
    const { results } = await DB.prepare(
      'SELECT author, body, created_at AS createdAt FROM ticket_comments WHERE ticket_key = ? ORDER BY id',
    )
      .bind(tk[1])
      .all();
    const full = { ...ticket, comments: results };
    return json(testerView ? ticketForTester(full, url.searchParams.get('me')) : full);
  }
  if (tk && !tk[2] && req.method === 'PATCH') {
    const deny = need(isDaemon || isAdmin);
    if (deny) return deny;
    const b = await body();
    if (b.state && !TICKET_STATES.has(b.state)) return json({ error: 'invalid state' }, 400);
    const r = await DB.prepare(
      `UPDATE tickets SET state = COALESCE(?, state), title = COALESCE(?, title), url = COALESCE(?, url),
         needs_spec = COALESCE(?, needs_spec), reports = reports + ?, updated_at = ? WHERE key = ?`,
    )
      .bind(b.state ?? null, b.title ?? null, b.url ?? null, b.needsSpec === undefined ? null : b.needsSpec ? 1 : 0,
        b.bump ? 1 : 0, now(), tk[1])
      .run();
    if (!r.meta.changes) return json({ error: 'not found' }, 404);
    await notify('all', { type: 'changed', what: 'tickets' });
    // changed from the developer page: the local runtime runs the rest (re-verify request, GitHub labels)
    if (isAdmin && b.state) await notify('daemon', { type: 'ticket_state', key: tk[1], state: b.state, note: b.note ?? null });
    return json({ ok: true });
  }
  if (tk && tk[2] && req.method === 'POST') {
    const deny = need(isDaemon);
    if (deny) return deny;
    const b = await body();
    await DB.prepare('INSERT INTO ticket_comments (ticket_key, author, body, created_at) VALUES (?, ?, ?, ?)')
      .bind(tk[1], String(b.author ?? ''), String(b.body ?? ''), now())
      .run();
    await notify('admins', { type: 'changed', what: 'tickets' });
    return json({ ok: true }, 201);
  }

  // ---------------- questions ----------------
  const Q_COLS = `id, client_id AS clientId, tester, question, context, status, decision, note,
    tester_message AS testerMessage, decided_by AS decidedBy, created_at AS createdAt, answered_at AS answeredAt`;
  if (p === '/api/questions' && req.method === 'GET') {
    const deny = need(isDaemon || isAdmin);
    if (deny) return deny;
    const status = url.searchParams.get('status');
    const q = status
      ? DB.prepare(`SELECT ${Q_COLS} FROM questions WHERE status = ? ORDER BY created_at`).bind(status)
      : DB.prepare(`SELECT ${Q_COLS} FROM questions ORDER BY created_at DESC LIMIT 200`);
    return json((await q.all()).results);
  }
  if (p === '/api/questions' && req.method === 'POST') {
    const deny = need(isDaemon);
    if (deny) return deny;
    const b = await body();
    if (!b.id || !CLIENT_ID.test(String(b.clientId ?? '')) || !b.question) return json({ error: 'id, clientId, question required' }, 400);
    await DB.prepare(
      'INSERT INTO questions (id, client_id, tester, question, context, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
      .bind(String(b.id), b.clientId, String(b.tester ?? ''), String(b.question), String(b.context ?? ''), 'open', now())
      .run();
    await notify('admins', { type: 'changed', what: 'questions' });
    return json({ ok: true }, 201);
  }
  const qm = p.match(/^\/api\/questions\/([\w-]{1,40})$/);
  if (qm && req.method === 'PATCH') {
    const deny = need(isDaemon || isAdmin);
    if (deny) return deny;
    const b = await body();
    if (b.decision && !DECISIONS.has(b.decision)) return json({ error: 'decision must be intended|bug|undecided' }, 400);
    const status = b.status === 'expired' ? 'expired' : 'answered';
    const r = await DB.prepare(
      `UPDATE questions SET status = ?, decision = ?, note = ?, tester_message = ?, decided_by = ?, answered_at = ?
       WHERE id = ? AND status = 'open'`,
    )
      .bind(status, b.decision ?? 'undecided', String(b.note ?? ''), b.testerMessage ?? null,
        isAdmin ? 'human' : String(b.decidedBy ?? 'agent'), now(), qm[1])
      .run();
    if (!r.meta.changes) return json({ error: 'not found or already answered' }, 409);
    await notify('admins', { type: 'changed', what: 'questions' });
    if (isAdmin) await notify('daemon', { type: 'question_answered', id: qm[1] }); // answered from the web
    return json({ ok: true });
  }

  // ---------------- chat history ----------------
  if (p === '/api/messages' && req.method === 'GET') {
    const clientId = url.searchParams.get('clientId') ?? '';
    if (!CLIENT_ID.test(clientId)) return json({ error: 'clientId required' }, 400);
    if (invite) {
      const t = await DB.prepare('SELECT name FROM testers WHERE client_id = ?').bind(clientId).first();
      if (t && t.name !== invite.name) return json({ error: 'forbidden' }, 403); // personal codes read only their own chats
    }
    const { results } = await DB.prepare(
      'SELECT role, text, shots, created_at AS at FROM messages WHERE client_id = ? ORDER BY id DESC LIMIT 200',
    )
      .bind(clientId)
      .all();
    return json(results.reverse().map((m) => ({ ...m, shots: JSON.parse(m.shots) })));
  }

  // ---------------- usage metrics (published by the local runtime) ----------------
  if (p === '/api/metrics' && req.method === 'PUT') {
    const deny = need(isDaemon);
    if (deny) return deny;
    await DB.prepare(
      `INSERT INTO hub_content (key, value, updated_at) VALUES ('metrics', ?, ?)
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
      .bind(JSON.stringify(await body()), now())
      .run();
    await notify('admins', { type: 'changed', what: 'metrics' });
    return json({ ok: true });
  }

  // ---------------- admin overview ----------------
  if (p === '/api/admin/overview' && req.method === 'GET') {
    const deny = need(isDaemon || isAdmin);
    if (deny) return deny;
    const [testers, progress, questions, tickets, status, metrics] = await Promise.all([
      DB.prepare(
        `SELECT t.client_id AS clientId, t.name, t.first_seen AS firstSeen, t.last_seen AS lastSeen,
           (SELECT COUNT(*) FROM messages m WHERE m.client_id = t.client_id AND m.role = 'tester') AS messages
         FROM testers t ORDER BY t.last_seen DESC`,
      ).all(),
      DB.prepare('SELECT tester, case_id AS caseId, status, note, updated_at AS updatedAt FROM progress').all(),
      DB.prepare(`SELECT ${Q_COLS} FROM questions ORDER BY created_at DESC LIMIT 100`).all(),
      DB.prepare(`SELECT ${TICKET_COLS} FROM tickets ORDER BY created_at DESC`).all(),
      relay.fetch('https://relay/status').then((r) => r.json()),
      DB.prepare("SELECT value FROM hub_content WHERE key = 'metrics'").first(),
    ]);
    return json({
      ...status,
      testers: testers.results,
      progress: progress.results,
      questions: questions.results,
      tickets: tickets.results,
      metrics: metrics ? JSON.parse(metrics.value) : null,
    });
  }

  // ---------------- captures ----------------
  if (p === '/api/shots' && req.method === 'POST') {
    const type = (req.headers.get('content-type') ?? '').split(';')[0].trim();
    if (!IMAGE_TYPES.has(type)) return json({ error: 'jpeg/png/webp only' }, 415);
    if (Number(req.headers.get('content-length') ?? 0) > MAX_SHOT_BYTES) return json({ error: 'image must be 4MB or smaller' }, 413);
    const data = await req.arrayBuffer();
    if (data.byteLength > MAX_SHOT_BYTES) return json({ error: 'image must be 4MB or smaller' }, 413);
    const key = crypto.randomUUID();
    const days = (await hubSettings(env)).imageRetentionDays;
    await env.SHOTS.put(key, data, { metadata: { type, at: now() }, ...(days > 0 ? { expirationTtl: Math.max(60, Math.round(days * 86400)) } : {}) });
    return json({ key, url: `${url.origin}/shots/${key}` }, 201);
  }

  return json({ error: 'not found' }, 404);
}

/** Hardening for every response; HTML (the hub pages) also gets a content security policy. */
function securityHeaders(contentType, url) {
  const h = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };
  if (String(contentType ?? '').startsWith('text/html')) {
    const ws = `wss://${url.host} ws://${url.host}`;
    h['x-frame-options'] = 'DENY';
    h['content-security-policy'] = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
      `connect-src 'self' ${ws}; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`;
  }
  return h;
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  });
}

function cors(req, env) {
  const origin = req.headers.get('origin');
  const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'access-control-allow-headers': 'content-type, x-access-code, x-admin-code, authorization',
    'access-control-max-age': '86400',
    vary: 'origin',
  };
}
