// Tester page: a work panel that sits next to the app under test — the current case, then the chat.
import { $, $$, store, esc, md, api, connectRelay, t, setLang, applyI18n, applyTheme, messageEl, notify, keyboardClicks, tabKeys } from './common.js';

const state = {
  name: store.get('qa:name'),
  code: store.get('qa:code'),
  clientId: store.get('qa:clientId'),
  hub: null,
  progress: [],
  tickets: [],
  attachments: [],
  relay: null,
  current: null, // case id on screen
  ctx: null, // { id, title } attached to the next chat messages
};
if (!state.clientId) {
  state.clientId = crypto.randomUUID();
  store.set('qa:clientId', state.clientId);
}
const call = (path, opts = {}) => api(path, { code: state.code, ...opts });
const DONE = ['pass', 'fail', 'blocked'];
applyI18n();
keyboardClicks();

// ---------------- gate ----------------
$('#gate-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#gate-error').textContent = '';
  state.name = $('#gate-name').value.trim();
  state.code = $('#gate-code').value.trim();
  try {
    await call('/api/status');
    const me = await call('/api/me').catch(() => ({}));
    if (me.invite) state.name = me.name; // a personal code comes with the tester's name
    else if (!state.name) {
      $('#gate-error').textContent = t('nameNeeded');
      return $('#gate-name').focus();
    }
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

// ---------------- tabs ----------------
function showTab(name) {
  $$('.tabs [data-tab]').forEach((b) => {
    b.classList.toggle('on', b.dataset.tab === name);
    b.setAttribute('aria-selected', String(b.dataset.tab === name));
    b.tabIndex = b.dataset.tab === name ? 0 : -1;
  });
  $$('.work [data-pane]').forEach((p) => p.classList.toggle('hidden', p.dataset.pane !== name));
  $('.work').scrollTop = 0;
  if (name === 'guide') {
    // first visit: "Start testing"; opened again while testing: "Back to cases", so it does not look like a restart
    const done = $('#guide-done');
    done.dataset.i18n = store.get(guideKey()) ? 'backToCases' : 'startTesting';
    done.textContent = t(done.dataset.i18n);
  }
}
$('.tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]');
  if (b) showTab(b.dataset.tab);
});
tabKeys($('.tabs'), (b) => showTab(b.dataset.tab));
const guideKey = () => `qa:guide-seen:${state.hub?.service?.name ?? ''}:${state.hub?.service?.version ?? ''}`;
$('#guide-done').addEventListener('click', () => {
  store.set(guideKey(), '1');
  showTab('work');
});

// ---------------- hub content ----------------
async function loadHub() {
  state.hub = await call('/api/hub');
  const h = state.hub;
  if (h.language) setLang(h.language);
  applyI18n();
  applyTheme(h.theme);
  $('#not-published').classList.toggle('hidden', !h.empty);
  if (h.empty) return;
  document.title = `${h.service.name} ${t('hub')}`;
  $$('.js-title').forEach((el) => (el.textContent = h.service.name));
  $('#version').textContent = h.service.version ?? '';
  $('#target-link').href = h.target?.url ?? '#';
  $('#target-link').textContent = h.target?.url ?? '';
  $('#target-notes').textContent = h.target?.notes ?? '';
  $('#guide-body').innerHTML = md(h.guide);
  $('#spec-body').innerHTML = md(h.spec);
  renderCases();
}

// ---------------- cases ----------------
const cases = () => state.hub?.cases ?? [];
const mark = (id) => state.progress.find((p) => p.tester === state.name && p.caseId === id);
const statusOf = (id) => mark(id)?.status ?? 'todo';
const isDone = (id) => DONE.includes(statusOf(id));
const stepsKey = (id) => `qa:steps:${state.name}:${id}`;
const checkedSteps = (id) => new Set(JSON.parse(store.get(stepsKey(id)) ?? '[]'));

/** The case on screen: the one the tester picked, else the first one without a result. */
function pickCurrent() {
  const list = cases();
  if (!list.length) return null;
  const has = (id) => id && list.some((c) => c.id === id);
  if (state.picked && has(state.current)) return state.current;
  const saved = store.get(currentKey());
  if (has(saved)) return saved;
  return (list.find((c) => !isDone(c.id)) ?? list[0]).id;
}
const currentKey = () => `qa:current:${state.name}`;
function setCurrent(id) {
  state.current = id;
  state.picked = true;
  store.set(currentKey(), id);
  renderCases();
  showTab('work');
}
function nextUndone(after) {
  const list = cases();
  const i = list.findIndex((c) => c.id === after);
  return [...list.slice(i + 1), ...list.slice(0, i)].find((c) => !isDone(c.id))?.id ?? null;
}

function renderMeter() {
  const list = cases();
  const n = (s) => list.filter((c) => statusOf(c.id) === s).length;
  const done = list.filter((c) => isDone(c.id)).length;
  $('#meter-text').textContent = `${done}/${list.length}`;
  const pct = (k) => (list.length ? (n(k) / list.length) * 100 : 0);
  $('#meter-bar').innerHTML = ['pass', 'fail', 'blocked'].map((s) => `<i style="width:${pct(s)}%;background:var(--${s})"></i>`).join('');
  $('#rail-count').textContent = `${done}/${list.length}`;
}

function renderCases() {
  state.current = pickCurrent();
  renderMeter();
  const list = cases();
  $('#rail').innerHTML = list
    .map((c) => `<li class="row click ${c.id === state.current ? 'sel' : ''} ${isDone(c.id) ? 'done' : ''}" data-case="${esc(c.id)}" role="button" tabindex="0" aria-current="${c.id === state.current ? 'step' : 'false'}">
      <span class="dot ${statusOf(c.id)}"></span><span class="key">${esc(c.id)}</span><span class="grow">${esc(c.title)}</span></li>`)
    .join('');
  $('#case-picker').innerHTML = list
    .map((c) => `<option value="${esc(c.id)}" ${c.id === state.current ? 'selected' : ''}>${esc(c.id)} · ${esc(c.title)} — ${t(statusOf(c.id))}</option>`)
    .join('');
  const c = list.find((x) => x.id === state.current);
  if (!c) {
    $('#case').innerHTML = '';
    return;
  }
  const st = statusOf(c.id);
  const checked = checkedSteps(c.id);
  const i = list.indexOf(c);
  $('#case').innerHTML = `
    <div class="case-head"><span class="key">${esc(c.id)}</span><h2>${esc(c.title)}</h2>${st !== 'todo' ? `<span class="st-text ${st}">${t(st)}</span>` : ''}</div>
    <p class="case-sub">${[c.feature, state.hub.areas?.find((x) => x.label === c.area)?.name].filter(Boolean).map(esc).join(' · ')}</p>
    <div class="block-label">${t('steps')}</div>
    <ol class="steps">${c.steps.map((s, n) => `<li data-step="${n}" class="${checked.has(n) ? 'done' : ''}" role="checkbox" tabindex="0" aria-checked="${checked.has(n)}"><span class="box">${checked.has(n) ? '✓' : ''}</span><span class="txt">${esc(s)}</span></li>`).join('')}</ol>
    <div class="block-label">${t('expected')}</div>
    <ul class="expect">${c.expected.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>
    <div class="verdict">
      <button data-set="pass" class="st-pass ${st === 'pass' ? 'on' : ''}">${t('pass')}</button>
      <button data-set="fail" class="st-fail ${st === 'fail' ? 'on' : ''}">${t('fail')}</button>
      <button data-set="blocked" class="st-blocked ${st === 'blocked' ? 'on' : ''}">${t('blocked')}</button>
      <input class="note" placeholder="${esc(t('note'))}" value="${esc(mark(c.id)?.note ?? '')}" />
      <button data-report>${t('reportThis')}</button>
    </div>
    <div class="nav-cases">
      <button class="plain" data-go="${esc(list[i - 1]?.id ?? '')}" ${i > 0 ? '' : 'disabled'}>← ${t('prev')}</button>
      <button class="plain" data-go="${esc(list[i + 1]?.id ?? '')}" ${i < list.length - 1 ? '' : 'disabled'}>${t('next')} →</button>
    </div>
    ${list.every((x) => isDone(x.id)) ? `<p class="muted" style="margin-top:18px">${t('allDone')}</p>` : ''}`;
}

$('#rail').addEventListener('click', (e) => {
  const row = e.target.closest('[data-case]');
  if (row) setCurrent(row.dataset.case);
});
$('#case-picker').addEventListener('change', (e) => setCurrent(e.target.value));
$('#case').addEventListener('click', async (e) => {
  const c = cases().find((x) => x.id === state.current);
  if (!c) return;
  const step = e.target.closest('[data-step]');
  if (step) {
    const set = checkedSteps(c.id);
    const n = Number(step.dataset.step);
    set.has(n) ? set.delete(n) : set.add(n);
    store.set(stepsKey(c.id), JSON.stringify([...set]));
    return renderCases();
  }
  const go = e.target.closest('[data-go]')?.dataset.go;
  if (go) return setCurrent(go);
  if (e.target.closest('[data-report]')) return setContext({ id: c.id, title: c.title });
  const status = e.target.closest('[data-set]')?.dataset.set;
  if (!status) return;
  try {
    await call('/api/progress', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tester: state.name, caseId: c.id, status, note: $('#case .note').value }),
    });
    await loadProgress();
    if (status === 'fail') setContext({ id: c.id, title: c.title });
    else {
      const next = nextUndone(c.id);
      if (next) setCurrent(next);
    }
  } catch (err) {
    notify(err.message);
  }
});

async function loadProgress() {
  state.progress = await call('/api/progress');
  renderCases();
  renderTeam();
}

function renderTeam() {
  const list = cases();
  const testers = [...new Set([state.name, ...state.progress.map((p) => p.tester)])];
  const cell = (who, id) => {
    const p = state.progress.find((x) => x.tester === who && x.caseId === id);
    const st = p?.status ?? 'todo';
    return `<td class="cell ${st}" title="${esc(p?.note ?? '')}">${st === 'todo' ? '' : t(st)}</td>`;
  };
  $('#team-table').innerHTML = `<thead><tr><th></th>${list.map((c) => `<th class="case" title="${esc(c.title)}">${esc(c.id)}</th>`).join('')}</tr></thead>
    <tbody>${testers.map((w) => `<tr><th>${esc(w)}</th>${list.map((c) => cell(w, c.id)).join('')}</tr>`).join('')}</tbody>`;
}

// ---------------- tickets ----------------
const ticketLabel = (x) => (x.tracker === 'github' ? `#${x.number}` : x.key);
const isMine = (x) => x.mine || x.clientId === state.clientId || x.reporter === state.name; // the hub sends `mine`, never other testers' ids
function ticketRow(x) {
  const st = t('state')[x.state] ?? x.state;
  const dot = x.needsSpec && !['closed', 'verified'].includes(x.state) ? 'spec' : x.state;
  return `<li class="row ${['closed', 'verified'].includes(x.state) ? 'done' : ''}">
    <span class="dot ${dot}" title="${esc(st)}"></span>
    ${x.url ? `<a class="key" href="${esc(x.url)}" target="_blank" rel="noopener">${esc(ticketLabel(x))}</a>` : `<span class="key">${esc(ticketLabel(x))}</span>`}
    <span class="grow" title="${esc(x.title)}">${esc(x.title.replace(/^\[QA\]\s*/, ''))}</span>
    ${x.state === 'fix-ready' && isMine(x) ? `<button data-recheck="${esc(x.key)}">${t('recheck')}</button>` : `<span class="meta">${esc(st)}</span>`}
    <span class="meta">${x.caseId ? esc(x.caseId) + ' · ' : ''}${esc(x.reporter)}${x.reports > 1 ? ` ${t('reports', x.reports - 1)}` : ''}</span>
  </li>`;
}
async function loadTickets() {
  state.tickets = await call(`/api/tickets?me=${encodeURIComponent(state.clientId)}`);
  const all = state.tickets;
  const my = all.filter(isMine);
  $('#all-tickets').innerHTML = all.length ? all.map(ticketRow).join('') : `<li class="empty">${t('noTickets')}</li>`;
  $('#my-tickets').innerHTML = my.length ? my.map(ticketRow).join('') : `<li class="empty">${t('noMine')}</li>`;
  $('#mine-count').textContent = my.length || '';
  $('#tickets-count').textContent = all.length || '';
  const recheck = my.filter((x) => x.state === 'fix-ready');
  $('#alerts').innerHTML = recheck
    .map((x) => `<div class="alert"><span class="dot fix-ready"></span><span class="key">${esc(ticketLabel(x))}</span>
      <span class="grow">${t('reverifyAsk')}: ${esc(x.title.replace(/^\[QA\]\s*/, ''))}</span><button data-recheck="${esc(x.key)}">${t('recheck')}</button></div>`)
    .join('');
}
document.addEventListener('click', (e) => {
  const key = e.target.closest('[data-recheck]')?.dataset.recheck;
  if (!key) return;
  const x = state.tickets.find((y) => y.key === key);
  if (x) setContext({ id: ticketLabel(x), title: x.title.replace(/^\[QA\]\s*/, '') });
});

async function loadStatus() {
  const s = await call('/api/status');
  const names = [...new Set(s.testersOnline.map((x) => x.name))];
  $('#online').textContent = names.length ? `${t('onlineNow')}: ${names.join(', ')}` : '';
}

// ---------------- chat ----------------
function setContext(ctx) {
  state.ctx = ctx;
  $('#ctx-line').classList.toggle('hidden', !ctx);
  $('#ctx-chip').textContent = ctx ? `${ctx.id} ${ctx.title}` : '';
  $('#chat-input').focus();
}
$('#ctx-clear').addEventListener('click', () => setContext(null));

function addMessage(role, text, shots = []) {
  $('#messages').appendChild(messageEl(role, text, shots));
  $('#messages').scrollTop = $('#messages').scrollHeight;
}

async function loadHistory() {
  const list = await call(`/api/messages?clientId=${state.clientId}`);
  $('#messages').innerHTML = '';
  if (!list.length) addMessage('agent', t('hello', state.name, state.hub?.service?.name ?? ''));
  for (const m of list) addMessage(m.role, m.role === 'system' && /^The QA agent is offline/.test(m.text) ? t('queued') : m.text, m.shots);
}

function setPresence(s) {
  $('#presence').textContent = t(s === true ? 'online' : s === false ? 'offline' : s);
  $('#presence-dot').className = `dot ${s === true ? 'on' : 'off'}`;
}
// a status that nothing follows for a while turns into "still working" instead of looking stuck
let statusTimer;
function setAgentStatus(s) {
  clearTimeout(statusTimer);
  $('#agent-status').textContent = s ? t('status')[s] ?? '' : '';
  if (s && !['idle', 'waiting_supervisor', 'slow'].includes(s)) statusTimer = setTimeout(() => setAgentStatus('slow'), 150000);
}

let welcomed = false;
function connect() {
  setPresence('connecting');
  state.relay = connectRelay(
    { code: state.code, name: state.name, clientId: state.clientId },
    (m) => {
      if (m.type === 'welcome' || m.type === 'presence') setPresence(m.daemonOnline);
      if (m.type === 'welcome') {
        // after a reconnect (phone asleep, tab in the background) catch up on what arrived meanwhile
        if (welcomed) Promise.all([loadHistory(), loadTickets()]).then(() => setAgentStatus(null)).catch(() => {});
        welcomed = true;
      }
      else if (m.type === 'reply') {
        setAgentStatus(null);
        addMessage(m.system ? 'system' : 'agent', ['queued', 'budget', 'rate'].includes(m.code) ? t(m.code) : m.text);
        loadTickets().catch(() => {});
      } else if (m.type === 'echo') addMessage('tester', m.text, m.shots);
      else if (m.type === 'status') setAgentStatus(m.state);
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
  let text = $('#chat-input').value.trim();
  if (!text && !state.attachments.length) return;
  if (state.ctx) text = `[${state.ctx.id} ${state.ctx.title}] ${text}`;
  $('#send-btn').disabled = true;
  try {
    const shots = [];
    for (const a of state.attachments) {
      const r = await call('/api/shots', { method: 'POST', headers: { 'content-type': a.blob.type }, body: a.blob });
      shots.push(r.key);
    }
    if (!state.relay.send({ type: 'chat', text, shots })) return notify(t('notConnected'));
    addMessage('tester', text, shots);
    $('#chat-input').value = '';
    clearAttachments();
    setAgentStatus('thinking');
  } catch (err) {
    notify(err.message);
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
    if (!f.type.startsWith('image/')) { notify(t('badImage')); continue; }
    if (state.attachments.length >= 5) { notify(t('maxShots')); break; }
    const blob = await normalizeImage(f);
    if (!blob) { notify(t('badImage')); continue; }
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
    .map((a, i) => `<div class="thumb"><img src="${a.url}" alt="" /><button type="button" data-rm="${i}" aria-label="remove">×</button></div>`)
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
  try {
    const me = await call('/api/me');
    if (me.invite && me.name !== state.name) store.set('qa:name', (state.name = me.name));
  } catch (err) {
    if (err.status === 401) {
      store.del('qa:code');
      return location.reload();
    }
  }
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
  showTab(!state.hub?.empty && !store.get(guideKey()) ? 'guide' : 'work');
  connect();
  setInterval(() => loadStatus().catch(() => {}), 30000);
}

if (state.name && state.code) start();
else {
  $('#gate').classList.remove('hidden');
  if (state.name) $('#gate-name').value = state.name;
}
