// 채팅 중계 Durable Object (인스턴스 하나: "main")
//
// 연결은 둘 중 하나다.
//   tester : GitHub Pages의 테스터 브라우저. 접근 코드 + 이름 + clientId로 인사한다.
//   daemon : 내 PC의 로컬 데몬. DAEMON_TOKEN으로 인사한다. 항상 하나만 유지한다.
// 내 PC는 바깥으로 WebSocket 하나만 열면 되므로 포트를 열 필요가 없다.
//
// 메시지 (JSON)
//   tester → : hello{code,name,clientId} | chat{text,shots[]}
//   → tester : welcome{daemonOnline} | presence{daemonOnline} | reply{text} | status{state,detail}
//              | echo{text,shots} | changed{what}
//   daemon → : hello{token} | reply{clientId,name,text} | status{clientId,state,detail}
//   → daemon : welcome{testers[]} | chat{clientId,name,text,shots[]}
import { DurableObject } from 'cloudflare:workers';
import { safeEqual, now } from './util.js';

const SHOT_KEY = /^[\w-]{10,80}$/;
const CLIENT_ID = /^[\w-]{8,64}$/;

export class Relay extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    // 연결 유지용 ping은 DO를 깨우지 않고 응답한다.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === '/status') return Response.json(this.status());
    if (url.pathname === '/broadcast' && req.method === 'POST') {
      const msg = await req.json();
      for (const ws of this.sockets((a) => a.role === 'tester')) this.send(ws, msg);
      return Response.json({ ok: true });
    }
    if (req.headers.get('upgrade') !== 'websocket') {
      return new Response('expected websocket', { status: 426 });
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ role: 'pending' });
    return new Response(null, { status: 101, webSocket: client });
  }

  // ---------- 도우미 ----------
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
  status() {
    const names = this.sockets((a) => a.role === 'tester').map((ws) => ws.deserializeAttachment().name);
    return { daemonOnline: Boolean(this.daemon()), testersOnline: [...new Set(names)] };
  }
  send(ws, msg) {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      /* 이미 닫힌 소켓 */
    }
  }
  toTester(clientId, msg) {
    for (const ws of this.sockets((a) => a.role === 'tester' && a.clientId === clientId)) this.send(ws, msg);
  }
  broadcastPresence(exclude) {
    const daemonOnline = Boolean(this.daemon(exclude));
    for (const ws of this.sockets((a) => a.role === 'tester', exclude)) this.send(ws, { type: 'presence', daemonOnline });
  }
  async log(clientId, tester, role, text, shots) {
    await this.env.DB.prepare(
      'INSERT INTO messages (client_id, tester, role, text, shots, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
      .bind(clientId, tester, role, text, JSON.stringify(shots ?? []), now())
      .run();
  }

  // ---------- WebSocket 이벤트 (hibernation API) ----------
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

  async webSocketClose(ws, code) {
    const att = ws.deserializeAttachment();
    if (att?.role === 'daemon') this.broadcastPresence(ws);
    try {
      ws.close(1000, 'bye');
    } catch {
      /* 이미 닫힘 */
    }
  }

  async webSocketError(ws) {
    const att = ws.deserializeAttachment();
    if (att?.role === 'daemon') this.broadcastPresence(ws);
  }

  async hello(ws, msg) {
    if (msg.type !== 'hello') return ws.close(4001, 'hello required');

    if (msg.role === 'daemon') {
      if (!(await safeEqual(msg.token, this.env.DAEMON_TOKEN))) return ws.close(4003, 'bad token');
      for (const old of this.sockets((a) => a.role === 'daemon')) old.close(4000, 'replaced');
      ws.serializeAttachment({ role: 'daemon' });
      this.send(ws, { type: 'welcome', testers: this.status().testersOnline });
      this.broadcastPresence();
      return;
    }

    if (!(await safeEqual(msg.code, this.env.ACCESS_CODE))) return ws.close(4003, 'bad access code');
    const name = String(msg.name ?? '').trim().slice(0, 30);
    const clientId = String(msg.clientId ?? '');
    if (!name || !CLIENT_ID.test(clientId)) return ws.close(4002, 'name and clientId required');
    ws.serializeAttachment({ role: 'tester', name, clientId });
    this.send(ws, { type: 'welcome', daemonOnline: Boolean(this.daemon()) });
  }

  async fromTester(ws, att, msg) {
    if (msg.type !== 'chat') return;
    const text = String(msg.text ?? '').slice(0, 4000);
    const shots = (Array.isArray(msg.shots) ? msg.shots : []).filter((k) => SHOT_KEY.test(k)).slice(0, 5);
    if (!text.trim() && !shots.length) return;

    await this.log(att.clientId, att.name, 'tester', text, shots);
    // 같은 테스터의 다른 탭에도 보여준다
    for (const other of this.sockets((a) => a.role === 'tester' && a.clientId === att.clientId, ws)) {
      this.send(other, { type: 'echo', text, shots });
    }

    const daemon = this.daemon();
    if (!daemon) {
      const text = '지금은 QA 에이전트가 연결되어 있지 않아요. 메시지는 기록해 두었어요.';
      await this.log(att.clientId, att.name, 'system', text, []);
      this.toTester(att.clientId, { type: 'reply', text, system: true });
      return;
    }
    this.send(daemon, { type: 'chat', clientId: att.clientId, name: att.name, text, shots });
  }

  async fromDaemon(msg) {
    if (!CLIENT_ID.test(String(msg.clientId ?? ''))) return;
    if (msg.type === 'reply') {
      const text = String(msg.text ?? '').slice(0, 20000);
      await this.log(msg.clientId, String(msg.name ?? ''), 'agent', text, []);
      this.toTester(msg.clientId, { type: 'reply', text });
    } else if (msg.type === 'status') {
      this.toTester(msg.clientId, { type: 'status', state: msg.state, detail: msg.detail ?? '' });
    }
  }
}
