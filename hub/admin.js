import { $, store, esc, md, api, connectRelay, t, setLang, applyI18n, API, fmtTime } from './common.js';

const L = {
  en: {
    questions: 'Questions from sub-sessions', questionsHelp: 'Your agent answers these with "qa-hub answer". You can also answer here.',
    tickets: 'Tickets', testers: 'Testers', progress: 'Case progress', conversation: 'Conversation',
    runtimeOn: 'local runtime connected', runtimeOff: 'local runtime offline', noQuestions: 'No open questions.',
    decision: 'Decision', note: 'Note for the agent', testerMsg: 'Message for the tester (optional)', answer: 'Answer',
    intended: 'intended — not a bug', bug: 'bug', undecided: 'undecided — needs a spec decision',
    tTesters: 'testers', tOnline: 'online', tPass: 'pass', tFail: 'fail / blocked', tOpenQ: 'open questions', tTickets: 'open tickets',
    tFix: 'waiting re-check', tSpec: 'needs spec', answered: 'Recently answered', pick: 'Pick a tester to see the conversation.',
  },
  ko: {
    questions: '서브 세션 질문함', questionsHelp: '보통은 에이전트가 "qa-hub answer"로 답해요. 여기서 직접 답해도 돼요.',
    tickets: '티켓', testers: '테스터', progress: '케이스 진행', conversation: '대화',
    runtimeOn: '로컬 런타임 연결됨', runtimeOff: '로컬 런타임 오프라인', noQuestions: '대기 중인 질문이 없어요.',
    decision: '결정', note: '에이전트에게 줄 설명', testerMsg: '테스터에게 전할 말 (선택)', answer: '답하기',
    intended: '의도된 동작 — 버그 아님', bug: '버그', undecided: '미정 — 명세 결정 필요',
    tTesters: '테스터', tOnline: '접속 중', tPass: '통과', tFail: '실패·막힘', tOpenQ: '대기 질문', tTickets: '열린 티켓',
    tFix: '재확인 대기', tSpec: '명세 결정 필요', answered: '최근 답한 질문', pick: '테스터를 고르면 대화를 볼 수 있어요.',
  },
};
let lang = 'en';
const l = (k) => (L[lang] ?? L.en)[k] ?? k;
const state = { code: store.get('qa:admin'), data: null, conv: null };
const call = (path, opts = {}) => api(path, { admin: state.code, ...opts });
applyI18n();

$('#gate-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  state.code = $('#gate-code').value.trim();
  try {
    await call('/api/admin/overview');
    store.set('qa:admin', state.code);
    start();
  } catch (err) {
    $('#gate-error').textContent = err.status === 401 || err.status === 403 ? t('badCode') : err.message;
  }
});
$('#leave').addEventListener('click', () => {
  store.del('qa:admin');
  location.reload();
});

async function load() {
  const [data, hub] = await Promise.all([call('/api/admin/overview'), call('/api/hub')]);
  state.data = data;
  state.hub = hub;
  if (hub.language) {
    lang = L[hub.language] ? hub.language : 'en';
    setLang(hub.language);
  }
  applyI18n();
  document.querySelectorAll('.js-l').forEach((el) => (el.textContent = l(el.dataset.l)));
  if (!hub.empty) $('#title').textContent = `${hub.service.name} ${hub.service.version ?? ''}`;
  render();
}

function render() {
  const d = state.data;
  const open = d.tickets.filter((x) => !['closed', 'verified'].includes(x.state));
  const marks = (s) => d.progress.filter((p) => s.includes(p.status)).length;
  const openQ = d.questions.filter((q) => q.status === 'open');
  const rt = $('#runtime');
  rt.textContent = d.daemonOnline ? l('runtimeOn') : l('runtimeOff');
  rt.className = `presence ${d.daemonOnline ? 'on' : 'off'}`;
  const tile = (n, label, cls = '') => `<div class="tile ${cls}"><b>${n}</b><span>${label}</span></div>`;
  $('#tiles').innerHTML = [
    tile(d.testers.length, l('tTesters')),
    tile(d.testersOnline.length, l('tOnline')),
    tile(marks(['pass']), l('tPass'), 'ok'),
    tile(marks(['fail', 'blocked']), l('tFail'), 'bad'),
    tile(openQ.length, l('tOpenQ'), openQ.length ? 'warn' : ''),
    tile(open.length, l('tTickets')),
    tile(d.tickets.filter((x) => x.state === 'fix-ready').length, l('tFix')),
    tile(open.filter((x) => x.needsSpec).length, l('tSpec')),
  ].join('');

  // questions
  const answered = d.questions.filter((q) => q.status !== 'open').slice(0, 8);
  $('#question-list').innerHTML =
    (openQ.length
      ? openQ.map((q) => `<form class="question" data-id="${esc(q.id)}">
          <div class="q-head"><b>${esc(q.id)}</b> · ${esc(q.tester)} · <span class="muted">${esc(fmtTime(q.createdAt, state.hub?.timezone, 'time'))}</span></div>
          <p class="q-text">${esc(q.question)}</p>
          <p class="muted">${esc(q.context)}</p>
          <div class="q-form">
            <select name="decision"><option value="bug">${l('bug')}</option><option value="intended">${l('intended')}</option><option value="undecided">${l('undecided')}</option></select>
            <input name="note" required placeholder="${esc(l('note'))}" />
            <input name="testerMessage" placeholder="${esc(l('testerMsg'))}" />
            <button type="submit">${l('answer')}</button>
          </div>
        </form>`).join('')
      : `<p class="muted">${l('noQuestions')}</p>`) +
    (answered.length
      ? `<h3>${l('answered')}</h3><ul class="answered">${answered.map((q) => `<li><b>${esc(q.decision ?? q.status)}</b> (${esc(q.decidedBy ?? '')}) — ${esc(q.question)}${q.note ? ` → <span class="muted">${esc(q.note)}</span>` : ''}</li>`).join('')}</ul>`
      : '');

  // tickets
  const st = t('state');
  $('#ticket-table').innerHTML = `<thead><tr><th>ID</th><th></th><th></th><th>Title</th><th>Reporter</th><th>Case</th><th>#</th></tr></thead><tbody>${d.tickets
    .map((x) => `<tr class="st-${x.state}">
      <td>${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.tracker === 'github' ? `#${x.number}` : x.key)}</a>` : esc(x.key)}</td>
      <td><span class="pill state">${esc(st[x.state] ?? x.state)}</span>${x.needsSpec ? ' <span class="pill">needs-spec</span>' : ''}</td>
      <td>${esc((x.severity ?? '').replace('severity:', ''))}</td>
      <td class="left">${esc(x.title)}</td><td>${esc(x.reporter)}</td><td>${esc(x.caseId ?? '')}</td><td>${x.reports}</td></tr>`)
    .join('')}</tbody>`;

  // testers
  const online = new Set(d.testersOnline.map((x) => x.clientId));
  $('#tester-list').innerHTML = d.testers
    .map((x) => `<li data-client="${esc(x.clientId)}" class="${state.conv === x.clientId ? 'active' : ''}">
      <span class="presence ${online.has(x.clientId) ? 'on' : 'off'}"></span><b>${esc(x.name)}</b>
      <span class="muted">${x.messages} msg · ${esc(fmtTime(x.lastSeen, state.hub?.timezone))}</span></li>`)
    .join('');
  if (!state.conv) $('#conversation').innerHTML = `<p class="muted">${l('pick')}</p>`;

  // progress
  const cases = state.hub.cases ?? [];
  const testers = [...new Set(d.progress.map((p) => p.tester))];
  const cell = (w, id) => {
    const p = d.progress.find((x) => x.tester === w && x.caseId === id);
    const s = p?.status ?? 'todo';
    return `<td class="cell st-${s}" title="${esc(p?.note ?? '')}">${s === 'todo' ? '' : t(s)}</td>`;
  };
  $('#progress-table').innerHTML = `<thead><tr><th></th>${cases.map((c) => `<th title="${esc(c.title)}">${esc(c.id)}</th>`).join('')}</tr></thead>
    <tbody>${testers.map((w) => `<tr><th>${esc(w)}</th>${cases.map((c) => cell(w, c.id)).join('')}</tr>`).join('')}</tbody>`;
}

$('#question-list').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const data = Object.fromEntries(new FormData(f));
  f.querySelector('button').disabled = true;
  try {
    await call(`/api/questions/${encodeURIComponent(f.dataset.id)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ decision: data.decision, note: data.note, testerMessage: data.testerMessage || null }),
    });
    await load();
  } catch (err) {
    alert(err.message);
    f.querySelector('button').disabled = false;
  }
});

$('#tester-list').addEventListener('click', async (e) => {
  const li = e.target.closest('[data-client]');
  if (!li) return;
  state.conv = li.dataset.client;
  const tester = state.data.testers.find((x) => x.clientId === state.conv);
  $('#conv-name').textContent = tester?.name ?? '';
  const list = await call(`/api/messages?clientId=${state.conv}`);
  $('#conversation').innerHTML = '';
  list.forEach((m) => addConv(m.role, m.text, m.shots));
  render();
});

function addConv(role, text, shots = []) {
  const el = document.createElement('div');
  el.className = `msg ${role}`;
  const imgs = shots.map((k) => `<a href="${API}/shots/${k}" target="_blank" rel="noopener"><img src="${API}/shots/${k}" alt="" /></a>`).join('');
  el.innerHTML = `${role === 'tester' ? esc(text).replace(/\n/g, '<br>') : md(text)}${imgs ? `<div class="shots">${imgs}</div>` : ''}`;
  $('#conversation').appendChild(el);
  $('#conversation').scrollTop = $('#conversation').scrollHeight;
}

let reloadTimer;
const reloadSoon = () => {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(() => load().catch(() => {}), 400);
};

async function start() {
  $('#gate').classList.add('hidden');
  $('#app').classList.remove('hidden');
  await load();
  connectRelay({ role: 'admin', code: state.code }, (m) => {
    if (m.type === 'live' && m.clientId === state.conv) addConv(m.role, m.text, m.shots);
    if (m.type === 'changed' || m.type === 'presence' || m.type === 'welcome') reloadSoon();
  });
  setInterval(reloadSoon, 30000);
}

if (state.code) start().catch(() => { store.del('qa:admin'); location.reload(); });
else $('#gate').classList.remove('hidden');
