// Relay Durable Object (single instance "main").
//
// Connections (WebSocket, JSON messages):
//   tester : hub tester page.  hello{code,name,clientId}
//   admin  : hub developer page. hello{role:'admin', code}
//   daemon : the developer PC's local runtime (one at a time). hello{role:'daemon', token}
//
//   tester → : chat{text,shots[]}
//   → tester : welcome{daemonOnline} presence{daemonOnline} reply{text,system?,code?} status{state} echo{text,shots} changed{what}
//   (chat sent while the daemon is offline is queued in storage and delivered when it says hello again)
//   daemon → : reply{clientId,name,text,system?} status{clientId,state}
//   → daemon : welcome{testers[]} chat{clientId,name,text,shots[]} question_answered{id} ticket_state{key,state,note}
//   → admin  : welcome{daemonOnline,testers[]} presence{…} live{clientId,name,role,text,shots} status{clientId,state} changed{what}
import { DurableObject } from 'cloudflare:workers';
import { safeEqual, now, CLIENT_ID, SHOT_KEY, testerAuth } from './util.js';

export class Relay extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/status') return Response.json(this.status());
    if (url.pathname === '/kick' && req.method === 'POST') {
      // a revoked personal code: close its open chats
      const { inviteId } = await req.json();
      for (const ws of this.sockets((a) => a.role === 'tester' && a.inviteId && a.inviteId === inviteId)) ws.close(4003, 'access revoked');
      return Response.json({ ok: true });
    }
    if (url.pathname === '/send' && req.method === 'POST') {
      // internal: { to: 'testers'|'admins'|'all'|'daemon', msg }
      const { to, msg } = await req.json();
      if (to === 'daemon') {
        const d = this.daemon();
        if (d) this.send(d, msg);
      } else {
        const roles = to === 'all' ? ['tester', 'admin'] : [to === 'admins' ? 'admin' : 'tester'];
        for (const ws of this.sockets((a) => roles.includes(a.role))) this.send(ws, msg);
      }
      return Response.json({ ok: true });
    }
    if (req.headers.get('upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ role: 'pending' });
    return new Response(null, { status: 101, webSocket: client });
  }

  // ---------- helpers ----------
  sockets(filter, exclude) {
    return this.ctx.getWebSockets().filter((ws) => {
      if (ws === exclude) return false;
      const a = ws.deserializeAttachment();
      return a && filter(a);
    });
  }
  daemon(exclude) {
    return this.sockets((a) => a.role === 'daemon', exclude)[0];
  }
  testersOnline(exclude) {
    const seen = new Map();
    for (const ws of this.sockets((a) => a.role === 'tester', exclude)) {
      const a = ws.deserializeAttachment();
      seen.set(a.clientId, a.name);
    }
    return [...seen].map(([clientId, name]) => ({ clientId, name }));
  }
  status() {
    return { daemonOnline: Boolean(this.daemon()), testersOnline: this.testersOnline() };
  }
  send(ws, msg) {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      /* closed */
    }
  }
  toTester(clientId, msg) {
    for (const ws of this.sockets((a) => a.role === 'tester' && a.clientId === clientId)) this.send(ws, msg);
  }
  toAdmins(msg) {
    for (const ws of this.sockets((a) => a.role === 'admin')) this.send(ws, msg);
  }
  broadcastPresence(exclude) {
    const daemonOnline = Boolean(this.daemon(exclude));
    for (const ws of this.sockets((a) => a.role === 'tester' || a.role === 'admin', exclude)) {
      this.send(ws, { type: 'presence', daemonOnline, testers: this.testersOnline(exclude) });
    }
  }
  async log(clientId, tester, role, text, shots) {
    await this.env.DB.prepare(
      'INSERT INTO messages (client_id, tester, role, text, shots, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
      .bind(clientId, tester, role, text, JSON.stringify(shots ?? []), now())
      .run();
  }

  // ---------- WebSocket events (hibernation API) ----------
  async webSocketMessage(ws, raw) {
    let msg;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw));
    } catch {
      return;
    }
    const att = ws.deserializeAttachment() ?? { role: 'pending' };
    if (att.role === 'pending') return this.hello(ws, msg);
    if (att.role === 'tester') return this.fromTester(ws, att, msg);
    if (att.role === 'daemon') return this.fromDaemon(msg);
  }

  async webSocketClose(ws) {
    const att = ws.deserializeAttachment();
    if (att?.role === 'daemon' || att?.role === 'tester') this.broadcastPresence(ws);
    try {
      ws.close(1000, 'bye');
    } catch {
      /* already closed */
    }
  }

  async webSocketError(ws) {
    const att = ws.deserializeAttachment();
    if (att?.role === 'daemon' || att?.role === 'tester') this.broadcastPresence(ws);
  }

  async hello(ws, msg) {
    if (msg.type !== 'hello') return ws.close(4001, 'hello required');

    if (msg.role === 'daemon') {
      if (!(await safeEqual(msg.token, this.env.DAEMON_TOKEN))) return ws.close(4003, 'bad token');
      for (const old of this.sockets((a) => a.role === 'daemon')) old.close(4000, 'replaced');
      ws.serializeAttachment({ role: 'daemon' });
      this.send(ws, { type: 'welcome', testers: this.testersOnline() });
      const queue = (await this.ctx.storage.get('pending')) ?? [];
      if (queue.length) {
        for (const m of queue) this.send(ws, m);
        await this.ctx.storage.delete('pending');
      }
      this.broadcastPresence();
      return;
    }

    if (msg.role === 'admin') {
      if (!(await safeEqual(msg.code, this.env.ADMIN_CODE))) return ws.close(4003, 'bad admin code');
      ws.serializeAttachment({ role: 'admin' });
      this.send(ws, { type: 'welcome', ...this.status() });
      return;
    }

    const who = await testerAuth(this.env, msg.code);
    if (!who) return ws.close(4003, 'bad access code');
    const name = who.invite ? who.invite.name : String(msg.name ?? '').trim().slice(0, 30); // a personal code fixes the name
    const clientId = String(msg.clientId ?? '');
    if (!name || !CLIENT_ID.test(clientId)) return ws.close(4002, 'name and clientId required');
    ws.serializeAttachment({ role: 'tester', name, clientId, inviteId: who.invite?.id ?? null });
    const t = now();
    await this.env.DB.prepare(
      `INSERT INTO testers (client_id, name, first_seen, last_seen) VALUES (?, ?, ?, ?)
       ON CONFLICT (client_id) DO UPDATE SET name = excluded.name, last_seen = excluded.last_seen`,
    )
      .bind(clientId, name, t, t)
      .run();
    this.send(ws, { type: 'welcome', daemonOnline: Boolean(this.daemon()) });
    this.broadcastPresence();
  }

  async fromTester(ws, att, msg) {
    if (msg.type !== 'chat') return;
    const text = String(msg.text ?? '').slice(0, 4000);
    const shots = (Array.isArray(msg.shots) ? msg.shots : []).filter((k) => SHOT_KEY.test(k)).slice(0, 5);
    if (!text.trim() && !shots.length) return;

    await this.log(att.clientId, att.name, 'tester', text, shots);
    await this.env.DB.prepare('UPDATE testers SET last_seen = ? WHERE client_id = ?').bind(now(), att.clientId).run();
    for (const other of this.sockets((a) => a.role === 'tester' && a.clientId === att.clientId, ws)) {
      this.send(other, { type: 'echo', text, shots });
    }
    this.toAdmins({ type: 'live', clientId: att.clientId, name: att.name, role: 'tester', text, shots });

    const chat = { type: 'chat', clientId: att.clientId, name: att.name, text, shots };
    const daemon = this.daemon();
    if (!daemon) {
      // the developer's runtime is offline (PC asleep, restarting): keep the message and hand it over on reconnect
      const queue = (await this.ctx.storage.get('pending')) ?? [];
      queue.push({ ...chat, queuedAt: now() });
      await this.ctx.storage.put('pending', queue.slice(-500));
      const reply = 'The QA agent is offline right now. Your message is saved and will be answered when it is back.';
      await this.log(att.clientId, att.name, 'system', reply, []);
      this.toTester(att.clientId, { type: 'reply', text: reply, system: true, code: 'queued' });
      return;
    }
    this.send(daemon, chat);
  }

  async fromDaemon(msg) {
    if (!CLIENT_ID.test(String(msg.clientId ?? ''))) return;
    if (msg.type === 'reply') {
      const text = String(msg.text ?? '').slice(0, 20000);
      const role = msg.system ? 'system' : 'agent';
      await this.log(msg.clientId, String(msg.name ?? ''), role, text, []);
      this.toTester(msg.clientId, { type: 'reply', text, system: Boolean(msg.system), ...(msg.code ? { code: String(msg.code) } : {}) });
      this.toAdmins({ type: 'live', clientId: msg.clientId, name: msg.name ?? '', role, text, shots: [] });
    } else if (msg.type === 'status') {
      const m = { type: 'status', clientId: msg.clientId, state: msg.state, detail: msg.detail ?? '' };
      this.toTester(msg.clientId, m);
      this.toAdmins(m);
    }
  }
}
