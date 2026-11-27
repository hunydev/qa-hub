// 테스터 흉내: node test/tester-sim.js <apiBase> <accessCode> <이름> <clientId> "<메시지>" [이미지 경로]
// 브라우저 없이 채팅 흐름(업로드 → 전송 → 상태 → 답변)을 확인한다.
import { readFile } from 'node:fs/promises';

const [apiBase, code, name, clientId, text, image] = process.argv.slice(2);
const shots = [];
if (image) {
  const res = await fetch(`${apiBase}/api/shots`, {
    method: 'POST',
    headers: { 'x-access-code': code, 'content-type': 'image/jpeg' },
    body: await readFile(image),
  });
  const r = await res.json();
  if (!res.ok) throw new Error(r.error);
  shots.push(r.key);
  console.log('캡처 업로드:', r.url);
}

const ws = new WebSocket(apiBase.replace(/^http/, 'ws') + '/ws');
const t0 = Date.now();
ws.onopen = () => ws.send(JSON.stringify({ type: 'hello', code, name, clientId }));
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  const t = ((Date.now() - t0) / 1000).toFixed(1).padStart(5);
  if (m.type === 'welcome') {
    console.log(`${t}s 연결 (에이전트 ${m.daemonOnline ? '온라인' : '오프라인'})`);
    ws.send(JSON.stringify({ type: 'chat', text, shots }));
  } else if (m.type === 'status') console.log(`${t}s 상태: ${m.state}`);
  else if (m.type === 'reply') {
    console.log(`${t}s 답변:\n${m.text}`);
    ws.close();
    process.exit(0);
  }
};
ws.onclose = (ev) => console.log('closed', ev.code);
setTimeout(() => (console.log('시간 초과'), process.exit(1)), 15 * 60 * 1000);
