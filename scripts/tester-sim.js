// Play a tester without a browser: upload images, send a chat message, print statuses and the reply.
//   node scripts/tester-sim.js --api <apiBase> --code <ACCESS_CODE> --name 김테스터 --client sim-kim-0001 "message" [--image shot.jpg] [--wait-next]
// --wait-next keeps listening after the first reply (e.g. for a follow-up after a supervisor answer).
import { readFile } from 'node:fs/promises';
import { parseArgs } from '../runtime/lib/util.js';

const a = parseArgs(process.argv.slice(2));
const text = a._[0] ?? '';
const shots = [];
for (const img of [].concat(a.image ?? [])) {
  const res = await fetch(`${a.api}/api/shots`, {
    method: 'POST',
    headers: { 'x-access-code': a.code, 'content-type': /\.png$/i.test(img) ? 'image/png' : /\.webp$/i.test(img) ? 'image/webp' : 'image/jpeg' },
    body: await readFile(img),
  });
  const r = await res.json();
  if (!res.ok) throw new Error(r.error);
  shots.push(r.key);
  console.log('image uploaded:', r.url);
}

const ws = new WebSocket(a.api.replace(/^http/, 'ws') + '/ws');
const t0 = Date.now();
const ts = () => ((Date.now() - t0) / 1000).toFixed(1).padStart(6) + 's';
let replies = 0;
ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', code: a.code, name: a.name, clientId: a.client }));
ws.onmessage = (ev) => {
  if (ev.data === 'pong') return;
  const m = JSON.parse(ev.data);
  if (m.type === 'welcome') {
    console.log(`${ts()} connected (agent ${m.daemonOnline ? 'online' : 'OFFLINE'})`);
    if (text || shots.length) ws.send(JSON.stringify({ type: 'chat', text, shots }));
  } else if (m.type === 'status') console.log(`${ts()} status: ${m.state}`);
  else if (m.type === 'reply') {
    console.log(`${ts()} reply${m.system ? ' (system)' : ''}:\n${m.text}\n`);
    replies++;
    if (!a['wait-next'] || replies >= 2) process.exit(0);
  }
};
ws.onclose = (ev) => console.log('closed', ev.code);
setTimeout(() => (console.log('timeout'), process.exit(1)), Number(a.timeout ?? 900) * 1000);
