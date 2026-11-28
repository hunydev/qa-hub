import { $, store, esc, md, api, connectRelay, t, setLang, applyI18n, API } from './common.js';

const state = {
  name: store.get('qa:name'),
  code: store.get('qa:code'),
  clientId: store.get('qa:clientId'),
  hub: null,
  progress: [],
  attachments: [],
  relay: null,
};
if (!state.clientId) {
  state.clientId = crypto.randomUUID();
  store.set('qa:clientId', state.clientId);
}
const call = (path, opts = {}) => api(path, { code: state.code, ...opts });
applyI18n();

// ---------------- gate ----------------
$('#gate-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#gate-error').textContent = '';
  state.name = $('#gate-name').value.trim();
  state.code = $('#gate-code').value.trim();
  try {
    await call('/api/status');
    store.set('qa:name', state.name);
    store.set('qa:code', state.code);
    start();
  } catch (err) {
    $('#gate-error').textContent = err.status === 401 ? t('badCode') : err.message;
  }
});
$('#leave').addEventListener('click', () => {
  store.del('qa:name');
  store.del('qa:code');
  location.reload();
});

// ---------------- hub content ----------------
async function loadHub() {
  state.hub = await call('/api/hub');
  const h = state.hub;
  if (h.language) setLang(h.language);
  applyI18n();
  $('#not-published').classList.toggle('hidden', !h.empty);
  if (h.empty) return;
  const title = `${h.service.name} ${t('hub')}`;
  document.title = title;
  document.querySelectorAll('.js-title').forEach((el) => (el.textContent = title));
  $('#version').textContent = h.service.version ?? '';
  $('#target-link').href = h.target?.url ?? '#';
  $('#target-link').textContent = h.target?.url ?? '';
  $('#target-notes').textContent = h.target?.notes ?? '';
  $('#guide-body').innerHTML = md(h.guide);
  $('#spec-body').innerHTML = md(h.spec);
  renderCases();
}

// ---------------- cases ----------------
const LABEL = (s) => t(s);
const mine = (id) => state.progress.find((p) => p.tester === state.name && p.caseId === id);

function renderCases() {
  const cases = state.hub?.cases ?? [];
  const done = cases.filter((c) => ['pass', 'fail', 'blocked'].includes(mine(c.id)?.status)).length;
  $('#my-progress').textContent = `${t('myProgress')} ${done}/${cases.length}`;
  $('#case-list').innerHTML = cases
    .map((c) => {
      const p = mine(c.id);
      const st = p?.status ?? 'todo';
      return `<details class="case st-${st}" data-case="${esc(c.id)}">
        <summary><span class="case-id">${esc(c.id)}</span><span class="case-title">${esc(c.title)}</span><span class="pill st-${st}">${LABEL(st)}</span></summary>
        <div class="case-body">
          <div><h4>${t('steps')}</h4><ol>${c.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol></div>
          <div><h4>${t('expected')}</h4><ul>${c.expected.map((s) => `<li>${esc(s)}</li>`).join('')}</ul></div>
          ${c.feature ? `<p class="muted">${esc(c.feature)}</p>` : ''}
          <div class="case-actions">
            <button data-set="pass" class="ok">${t('pass')}</button>
            <button data-set="fail" class="bad">${t('fail')}</button>
            <button data-set="blocked" class="warn">${t('blocked')}</button>
            <input class="note" placeholder="${esc(t('note'))}" value="${esc(p?.note ?? '')}" />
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
  try {
    await call('/api/progress', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tester: state.name, caseId, status, note: box.querySelector('.note').value }),
    });
    await loadProgress();
    if (status === 'fail') {
      const c = state.hub.cases.find((x) => x.id === caseId);
      if (!$('#chat-input').value.trim()) $('#chat-input').value = `${caseId} (${c.title}) — ${t('fail')}: `;
      $('#chat-input').focus();
    }
  } catch (err) {
    alert(err.message);
  }
});

async function loadProgress() {
  state.progress = await call('/api/progress');
  renderCases();
  renderTeam();
}

function renderTeam() {
  const cases = state.hub?.cases ?? [];
  const testers = [...new Set([state.name, ...state.progress.map((p) => p.tester)])];
  const cell = (who, id) => {
    const p = state.progress.find((x) => x.tester === who && x.caseId === id);
    const st = p?.status ?? 'todo';
    return `<td class="cell st-${st}" title="${esc(p?.note ?? '')}">${st === 'todo' ? '' : LABEL(st)}</td>`;
  };
  $('#team-table').innerHTML = `<thead><tr><th></th>${cases.map((c) => `<th>${esc(c.id)}</th>`).join('')}</tr></thead>
    <tbody>${testers.map((w) => `<tr><th>${esc(w)}</th>${cases.map((c) => cell(w, c.id)).join('')}</tr>`).join('')}</tbody>`;
}

// ---------------- tickets ----------------
const SEV = { 'severity:high': 'high', 'severity:medium': 'medium', 'severity:low': 'low' };
const ticketLabel = (x) => (x.tracker === 'github' ? `#${x.number}` : x.key);
function ticketItem(x) {
  const st = t('state')[x.state] ?? x.state;
  return `<li class="ticket st-${x.state}">
    ${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(ticketLabel(x))}</a>` : `<b>${esc(ticketLabel(x))}</b>`}
    <span class="ticket-title">${esc(x.title)}</span>
    <span class="ticket-meta">
      ${x.severity ? `<span class="pill sev-${SEV[x.severity]}">${SEV[x.severity]}</span>` : ''}
      ${x.caseId ? `<span class="pill">${esc(x.caseId)}</span>` : ''}
      <span class="pill state">${esc(st)}</span>
      ${esc(x.reporter)}${x.reports > 1 ? ` ${t('reports', x.reports - 1)}` : ''}
    </span>
    ${x.state === 'fix-ready' && x.clientId === state.clientId ? `<div class="reverify">🔁 ${t('reverify')}</div>` : ''}
  </li>`;
}
async function loadTickets() {
  const all = await call('/api/tickets');
  const my = all.filter((x) => x.clientId === state.clientId);
  $('#all-tickets').innerHTML = all.length ? all.map(ticketItem).join('') : `<li class="muted">${t('noTickets')}</li>`;
  $('#my-tickets').innerHTML = my.length ? my.map(ticketItem).join('') : `<li class="muted">${t('noMine')}</li>`;
}

async function loadStatus() {
  const s = await call('/api/status');
  const names = [...new Set(s.testersOnline.map((x) => x.name))];
  $('#online').textContent = names.length ? `${t('onlineNow')}: ${names.join(', ')}` : '';
}

// ---------------- chat ----------------
function addMessage(role, text, shots = []) {
  const el = document.createElement('div');
  el.className = `msg ${role}`;
  const imgs = shots.map((k) => `<a href="${API}/shots/${k}" target="_blank" rel="noopener"><img src="${API}/shots/${k}" alt="" /></a>`).join('');
  el.innerHTML = `${role === 'tester' ? esc(text).replace(/\n/g, '<br>') : md(text)}${imgs ? `<div class="shots">${imgs}</div>` : ''}`;
  $('#messages').appendChild(el);
  $('#messages').scrollTop = $('#messages').scrollHeight;
}

async function loadHistory() {
  const list = await call(`/api/messages?clientId=${state.clientId}`);
  $('#messages').innerHTML = '';
  if (!list.length) addMessage('agent', t('hello', state.name, state.hub?.service?.name ?? ''));
  for (const m of list) addMessage(m.role, m.text, m.shots);
}

function setPresence(s) {
  const el = $('#presence');
  el.textContent = t(s === true ? 'online' : s === false ? 'offline' : s);
  el.className = `presence ${s === true ? 'on' : 'off'}`;
}

function connect() {
  setPresence('connecting');
  state.relay = connectRelay(
    { code: state.code, name: state.name, clientId: state.clientId },
    (m) => {
      if (m.type === 'welcome' || m.type === 'presence') setPresence(m.daemonOnline);
      else if (m.type === 'reply') {
        $('#agent-status').textContent = '';
        addMessage(m.system ? 'system' : 'agent', m.text);
        loadTickets().catch(() => {});
      } else if (m.type === 'echo') addMessage('tester', m.text, m.shots);
      else if (m.type === 'status') $('#agent-status').textContent = t('status')[m.state] ?? '';
      else if (m.type === 'changed') {
        if (m.what === 'progress') loadProgress().catch(() => {});
        if (m.what === 'tickets') loadTickets().catch(() => {});
        if (m.what === 'hub') loadHub().catch(() => {});
      }
    },
    setPresence,
  );
}

$('#chat-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('#chat-input').value.trim();
  if (!text && !state.attachments.length) return;
  $('#send-btn').disabled = true;
  try {
    const shots = [];
    for (const a of state.attachments) {
      const r = await call('/api/shots', { method: 'POST', headers: { 'content-type': a.blob.type }, body: a.blob });
      shots.push(r.key);
    }
    if (!state.relay.send({ type: 'chat', text, shots })) return alert(t('notConnected'));
    addMessage('tester', text, shots);
    $('#chat-input').value = '';
    clearAttachments();
    $('#agent-status').textContent = t('status').thinking;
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
// ---------------- image attachments (paste · file · drop) ----------------
const MAX_SIDE = 2000;
const KEEP_BYTES = 1.5 * 1024 * 1024;
// Keep small PNG/JPEG/WebP as-is; downscale and re-encode the rest (GIF, huge screenshots) to JPEG.
async function normalizeImage(file) {
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { return null; }
  const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
  if (scale === 1 && file.size <= KEEP_BYTES && ['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    bmp.close();
    return file;
  }
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
}
async function addFiles(files) {
  for (const f of files) {
    if (!f.type.startsWith('image/')) { alert(t('badImage')); continue; }
    if (state.attachments.length >= 5) { alert(t('maxShots')); break; }
    const blob = await normalizeImage(f);
    if (!blob) { alert(t('badImage')); continue; }
    state.attachments.push({ blob, url: URL.createObjectURL(blob) });
  }
  renderAttachments();
}
function clearAttachments() {
  state.attachments.forEach((a) => URL.revokeObjectURL(a.url));
  state.attachments = [];
  renderAttachments();
}
function renderAttachments() {
  $('#attachments').innerHTML = state.attachments
    .map((a, i) => `<div class="thumb"><img src="${a.url}" alt="" /><button type="button" data-rm="${i}">×</button></div>`)
    .join('');
}
$('#attachments').addEventListener('click', (e) => {
  const i = e.target.dataset?.rm;
  if (i === undefined) return;
  URL.revokeObjectURL(state.attachments[i].url);
  state.attachments.splice(Number(i), 1);
  renderAttachments();
});
$('#chat-input').addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.items ?? [])].filter((x) => x.kind === 'file' && x.type.startsWith('image/')).map((x) => x.getAsFile());
  if (!files.length) return;
  e.preventDefault();
  addFiles(files);
});
$('#attach-btn').addEventListener('click', () => $('#file-input').click());
$('#file-input').addEventListener('change', (e) => {
  addFiles([...e.target.files]);
  e.target.value = '';
});
{
  const chat = $('aside.chat');
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');
  chat.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (depth++ === 0) { chat.dataset.drop = t('dropHere'); chat.classList.add('dragging'); }
  });
  chat.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  chat.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; chat.classList.remove('dragging'); } });
  chat.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth = 0;
    chat.classList.remove('dragging');
    addFiles([...e.dataTransfer.files]);
  });
}

// ---------------- start ----------------
async function start() {
  $('#gate').classList.add('hidden');
  $('#app').classList.remove('hidden');
  $('#me-name').textContent = state.name;
  try {
    await loadHub();
    await Promise.all([loadProgress(), loadTickets(), loadHistory(), loadStatus()]);
  } catch (err) {
    if (err.status === 401) {
      store.del('qa:code');
      return location.reload();
    }
  }
  connect();
  setInterval(() => loadStatus().catch(() => {}), 30000);
}

if (state.name && state.code) start();
else {
  $('#gate').classList.remove('hidden');
  if (state.name) $('#gate-name').value = state.name;
}
