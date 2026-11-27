const CFG = window.QA_CONFIG;
const $ = (s) => document.querySelector(s);
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* 저장 불가 */ } },
  del: (k) => { try { localStorage.removeItem(k); } catch { /* 저장 불가 */ } },
};

const state = {
  name: store.get('qa:name'),
  code: store.get('qa:code'),
  clientId: store.get('qa:clientId'),
  project: null, // project.json
  cases: [],
  progress: [],
  attachments: [], // { blob, url }
  stream: null,
  ws: null,
};
if (!state.clientId) {
  state.clientId = crypto.randomUUID();
  store.set('qa:clientId', state.clientId);
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** 에이전트 답변용 아주 작은 마크다운: 굵게, 코드, 링크, 줄바꿈 */
function md(text) {
  return esc(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/\n/g, '<br>');
}

async function api(path, opts = {}) {
  const res = await fetch(CFG.apiBase + path, {
    ...opts,
    headers: { 'x-access-code': state.code ?? '', ...(opts.headers ?? {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? `요청 실패 (${res.status})`), { status: res.status });
  return data;
}

// ---------------- 입장 ----------------
$('#gate-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#gate-error').textContent = '';
  state.name = $('#gate-name').value.trim();
  state.code = $('#gate-code').value.trim();
  try {
    await api('/api/status');
    store.set('qa:name', state.name);
    store.set('qa:code', state.code);
    start();
  } catch (err) {
    $('#gate-error').textContent = err.status === 401 ? '접근 코드가 올바르지 않아요.' : err.message;
  }
});

$('#leave').addEventListener('click', () => {
  store.del('qa:name');
  store.del('qa:code');
  location.reload();
});

// ---------------- 테스트 케이스 ----------------
const STATUS_LABEL = { pass: '통과', fail: '실패', blocked: '막힘', todo: '미진행' };

async function loadProject() {
  state.project = await fetch('project.json').then((r) => r.json());
  const { service } = state.project;
  const title = `${service.name} QA 허브`;
  document.title = title;
  document.querySelectorAll('.js-hub-title').forEach((el) => (el.textContent = title));
}

async function loadCases() {
  const data = await fetch('cases.json').then((r) => r.json());
  state.cases = data.cases;
  const p = state.project;
  $('#service-label').textContent = `${p.service.name} ${p.service.version ?? ''}`.trim();
  $('#spec-links').innerHTML = p.specDocs
    .map((d) => `<a href="${esc(d.url)}" target="_blank" rel="noopener">${esc(d.title)}</a>`)
    .join(', ');
  $('#dev-link').href = p.devServerUrl;
  if (p.chatPlaceholder) $('#chat-input').placeholder = p.chatPlaceholder;
}

function myStatus(caseId) {
  return state.progress.find((p) => p.tester === state.name && p.caseId === caseId);
}

function renderCases() {
  const done = state.cases.filter((c) => ['pass', 'fail', 'blocked'].includes(myStatus(c.id)?.status)).length;
  $('#my-progress').textContent = `내 진행 ${done}/${state.cases.length}`;
  $('#case-list').innerHTML = state.cases
    .map((c) => {
      const mine = myStatus(c.id);
      const st = mine?.status ?? 'todo';
      return `<details class="case st-${st}" data-case="${c.id}">
        <summary>
          <span class="case-id">${c.id}</span>
          <span class="case-title">${esc(c.title)}</span>
          <span class="pill st-${st}">${STATUS_LABEL[st]}</span>
        </summary>
        <div class="case-body">
          <div><h4>절차</h4><ol>${c.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol></div>
          <div><h4>기대 결과</h4><ul>${c.expected.map((s) => `<li>${esc(s)}</li>`).join('')}</ul></div>
          <p class="muted">명세 ${esc(c.feature)}</p>
          <div class="case-actions">
            <button data-set="pass" class="ok">통과</button>
            <button data-set="fail" class="bad">실패</button>
            <button data-set="blocked" class="warn">막힘</button>
            <input class="note" placeholder="메모 (선택)" value="${esc(mine?.note ?? '')}" />
          </div>
        </div>
      </details>`;
    })
    .join('');
}

$('#case-list').addEventListener('click', async (e) => {
  const status = e.target.dataset?.set;
  if (!status) return;
  const box = e.target.closest('[data-case]');
  const caseId = box.dataset.case;
  const note = box.querySelector('.note').value;
  try {
    await api('/api/progress', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tester: state.name, caseId, status, note }),
    });
    await loadProgress();
    if (status === 'fail') {
      const c = state.cases.find((x) => x.id === caseId);
      const input = $('#chat-input');
      if (!input.value.trim()) input.value = `${caseId} (${c.title}) 실패했어요. `;
      input.focus();
    }
  } catch (err) {
    alert(err.message);
  }
});

// ---------------- 팀 현황 ----------------
async function loadProgress() {
  state.progress = await api('/api/progress');
  renderCases();
  renderTeam();
}

function renderTeam() {
  const testers = [...new Set([state.name, ...state.progress.map((p) => p.tester)])];
  const cell = (t, id) => {
    const p = state.progress.find((x) => x.tester === t && x.caseId === id);
    const st = p?.status ?? 'todo';
    return `<td class="cell st-${st}" title="${esc(p?.note ?? '')}">${st === 'todo' ? '' : STATUS_LABEL[st]}</td>`;
  };
  $('#team-table').innerHTML = `<thead><tr><th>테스터</th>${state.cases.map((c) => `<th>${c.id}</th>`).join('')}</tr></thead>
    <tbody>${testers.map((t) => `<tr><th>${esc(t)}</th>${state.cases.map((c) => cell(t, c.id)).join('')}</tr>`).join('')}</tbody>`;
}

async function loadStatus() {
  const s = await api('/api/status');
  $('#online').textContent = s.testersOnline.length ? `지금 접속: ${s.testersOnline.join(', ')}` : '';
}

// ---------------- 이슈 ----------------
const SEV = { 'severity:high': '높음', 'severity:medium': '보통', 'severity:low': '낮음' };
async function loadIssues() {
  const list = await api('/api/issues');
  $('#issue-list').innerHTML = list.length
    ? list
        .map(
          (i) => `<li class="issue ${i.state}">
            <a href="${esc(i.url)}" target="_blank" rel="noopener">#${i.number}</a>
            <span class="issue-title">${esc(i.title)}</span>
            <span class="issue-meta">${i.severity ? `<span class="pill sev">${SEV[i.severity] ?? esc(i.severity)}</span>` : ''}
              ${i.caseId ? `<span class="pill">${esc(i.caseId)}</span>` : ''}
              제보 ${esc(i.reporter)}${i.reports > 1 ? ` 외 ${i.reports - 1}건` : ''} · ${i.state === 'closed' ? '닫힘' : '열림'}</span>
          </li>`,
        )
        .join('')
    : '<li class="muted">아직 등록된 이슈가 없어요.</li>';
}

// ---------------- 채팅 ----------------
function addMessage(role, text, shots = []) {
  const el = document.createElement('div');
  el.className = `msg ${role}`;
  const imgs = shots.map((k) => `<a href="${CFG.apiBase}/shots/${k}" target="_blank" rel="noopener"><img src="${CFG.apiBase}/shots/${k}" alt="캡처" /></a>`).join('');
  el.innerHTML = `${role === 'tester' ? esc(text).replace(/\n/g, '<br>') : md(text)}${imgs ? `<div class="shots">${imgs}</div>` : ''}`;
  $('#messages').appendChild(el);
  $('#messages').scrollTop = $('#messages').scrollHeight;
}

async function loadHistory() {
  const list = await api(`/api/messages?clientId=${state.clientId}`);
  $('#messages').innerHTML = '';
  if (!list.length) {
    addMessage('agent', `안녕하세요 ${state.name}님! ${state.project.service.name} 테스트하다가 이상한 점이 있으면 편하게 말해 주세요. 화면을 같이 보여주시면 더 빨리 파악할 수 있어요.`);
  }
  for (const m of list) addMessage(m.role, m.text, m.shots);
}

const STATUS_TEXT = {
  thinking: '확인하는 중…',
  reading_code: '코드를 살펴보는 중…',
  searching_issues: '기존 이슈를 찾는 중…',
  asking_supervisor: '담당 개발 에이전트에게 물어보는 중…',
  creating_issue: '이슈를 등록하는 중…',
  idle: '',
};

function setPresence(online) {
  const el = $('#presence');
  el.textContent = online ? '연결됨' : '오프라인';
  el.className = `presence ${online ? 'on' : 'off'}`;
}

let retry = 0;
let pingTimer;
function connect() {
  const ws = new WebSocket(CFG.apiBase.replace(/^http/, 'ws') + '/ws');
  state.ws = ws;
  ws.onopen = () => {
    retry = 0;
    ws.send(JSON.stringify({ type: 'hello', code: state.code, name: state.name, clientId: state.clientId }));
    clearInterval(pingTimer);
    pingTimer = setInterval(() => ws.readyState === 1 && ws.send('ping'), 25000);
  };
  ws.onmessage = (ev) => {
    if (ev.data === 'pong') return;
    const msg = JSON.parse(ev.data);
    if (msg.type === 'welcome' || msg.type === 'presence') setPresence(msg.daemonOnline);
    else if (msg.type === 'reply') {
      $('#agent-status').textContent = '';
      addMessage(msg.system ? 'system' : 'agent', msg.text);
      loadIssues().catch(() => {});
    } else if (msg.type === 'echo') addMessage('tester', msg.text, msg.shots);
    else if (msg.type === 'status') {
      $('#agent-status').textContent = STATUS_TEXT[msg.state] ?? msg.detail ?? '';
    } else if (msg.type === 'changed') {
      if (msg.what === 'progress') loadProgress().catch(() => {});
      if (msg.what === 'issues') loadIssues().catch(() => {});
    }
  };
  ws.onclose = (ev) => {
    clearInterval(pingTimer);
    setPresence(false);
    if (ev.code === 4003) {
      $('#presence').textContent = '접근 코드 오류';
      return;
    }
    $('#presence').textContent = '다시 연결 중…';
    setTimeout(connect, Math.min(30000, 1000 * 2 ** retry++));
  };
}

$('#chat-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('#chat-input').value.trim();
  if (!text && !state.attachments.length) return;
  if (state.ws?.readyState !== 1) return alert('아직 연결되지 않았어요. 잠시 후 다시 보내 주세요.');
  $('#send-btn').disabled = true;
  try {
    const shots = [];
    for (const a of state.attachments) {
      const r = await api('/api/shots', { method: 'POST', headers: { 'content-type': a.blob.type }, body: a.blob });
      shots.push(r.key);
    }
    state.ws.send(JSON.stringify({ type: 'chat', text, shots }));
    addMessage('tester', text, shots);
    $('#chat-input').value = '';
    clearAttachments();
    $('#agent-status').textContent = STATUS_TEXT.thinking;
  } catch (err) {
    alert(err.message);
  } finally {
    $('#send-btn').disabled = false;
  }
});

$('#chat-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    $('#chat-form').requestSubmit();
  }
});

// 이미지 붙여넣기
$('#chat-input').addEventListener('paste', (e) => {
  for (const item of e.clipboardData?.items ?? []) {
    if (item.type.startsWith('image/')) addAttachment(item.getAsFile());
  }
});

// ---------------- 탭 공유 · 캡처 ----------------
function addAttachment(blob) {
  if (state.attachments.length >= 5) return alert('캡처는 한 번에 5장까지 보낼 수 있어요.');
  state.attachments.push({ blob, url: URL.createObjectURL(blob) });
  renderAttachments();
}
function clearAttachments() {
  state.attachments.forEach((a) => URL.revokeObjectURL(a.url));
  state.attachments = [];
  renderAttachments();
}
function renderAttachments() {
  $('#attachments').innerHTML = state.attachments
    .map((a, i) => `<div class="thumb"><img src="${a.url}" alt="" /><button data-rm="${i}" title="빼기">×</button></div>`)
    .join('');
}
$('#attachments').addEventListener('click', (e) => {
  const i = e.target.dataset?.rm;
  if (i === undefined) return;
  URL.revokeObjectURL(state.attachments[i].url);
  state.attachments.splice(Number(i), 1);
  renderAttachments();
});

$('#share-btn').addEventListener('click', async () => {
  if (state.stream) return stopShare();
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { displaySurface: 'browser' },
      audio: false,
      preferCurrentTab: false,
      selfBrowserSurface: 'exclude',
      surfaceSwitching: 'include',
    });
    state.stream = stream;
    const video = $('#share-video');
    video.srcObject = stream;
    await video.play();
    stream.getVideoTracks()[0].addEventListener('ended', stopShare);
    $('#share-btn').textContent = '⏹ 공유 중지';
    $('#snap-btn').classList.remove('hidden');
    $('#share-state').textContent = '공유 중 — 문제가 보일 때 캡처하세요';
  } catch {
    $('#share-state').textContent = '공유를 취소했어요';
  }
});

function stopShare() {
  state.stream?.getTracks().forEach((t) => t.stop());
  state.stream = null;
  $('#share-video').srcObject = null;
  $('#share-btn').textContent = '🖥️ 테스트 탭 공유';
  $('#snap-btn').classList.add('hidden');
  $('#share-state').textContent = '';
}

$('#snap-btn').addEventListener('click', () => {
  const video = $('#share-video');
  const scale = Math.min(1, 1600 / video.videoWidth);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  canvas.toBlob((blob) => blob && addAttachment(blob), 'image/jpeg', 0.85);
});

// ---------------- 시작 ----------------
async function start() {
  $('#gate').classList.add('hidden');
  $('#app').classList.remove('hidden');
  $('#me-name').textContent = `${state.name} 님`;
  await loadCases();
  await Promise.all([loadProgress(), loadIssues(), loadHistory(), loadStatus()]).catch((err) => {
    if (err.status === 401) {
      store.del('qa:code');
      location.reload();
    }
  });
  connect();
  setInterval(() => loadStatus().catch(() => {}), 30000);
}

await loadProject();
if (state.name && state.code) start();
else {
  $('#gate').classList.remove('hidden');
  if (state.name) $('#gate-name').value = state.name;
}
