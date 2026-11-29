// Developer page: what needs you first (questions, spec decisions), then tickets with their full report, testers, progress.
import { $, $$, store, esc, md, api, connectRelay, t, setLang, applyI18n, applyTheme, messageEl, fmtTime, notify, keyboardClicks } from './common.js';

const L = {
  en: {
    needsYou: 'Needs your decision', tickets: 'Tickets', testers: 'Testers', progress: 'Case progress', usage: 'Sub-session usage today',
    noUsage: 'No usage yet (qa-hub serve publishes it every minute).', turns: (n) => `${n} turns`, failedN: (n) => `${n} failed`,
    reply: (a, b) => `reply ${a}s median · ${b}s p90`, slots: (r, m, q) => `${r}/${m} running${q ? ` · ${q} waiting` : ''}`, ofBudget: (b) => ` of $${b}`,
    costToday: (c) => ` · today $${c}`, tokens: (n) => `${n} tokens`,
    invites: 'Personal access codes', inviteBtn: 'Create code', invitePh: 'Tester name', revoke: 'Revoke', revoked: 'revoked',
    lastUsed: (t) => `last used ${t}`, neverUsed: 'not used yet', newCode: (n, c) => `Code for ${n}: ${c} — send it now, it is not shown again`,
    noInvites: 'None. Everyone uses the shared code.', confirmRevoke: (n) => `Revoke ${n}'s code? Their open chat closes.`,
    runtimeOn: 'local runtime connected', runtimeOff: 'local runtime offline — answers and state changes wait for it',
    nothing: 'Nothing waiting for you.', question: 'question', needsSpec: 'spec decision',
    summary: (d) => `${d.testers} testers (${d.online} online) · cases ${d.done}/${d.total} · failed ${d.fail} · open tickets ${d.open}`,
    fOpen: 'Open', fRecheck: 'Re-check', fDone: 'Done', fAll: 'All', noTickets: 'No tickets here.',
    pick: 'Pick a question, ticket or tester on the left.', asked: 'asked', context: 'What the sub-session checked',
    decision: 'Decision', bug: 'Bug', intended: 'Intended — not a bug', undecided: 'Undecided — needs a spec decision',
    note: 'Note for the agent (write it as a rule: it is reused for similar reports)', testerMsg: 'Message for the tester (optional)', answer: 'Answer',
    conversation: 'Conversation', showConv: 'Show conversation', fixReady: 'Fixed — ask to re-check', close: 'Close', reopen: 'Reopen',
    comments: 'Comments', reporter: 'reporter', reports: (n) => `${n} reports`, devices: (n) => `${n} devices`, msgs: (n) => `${n} messages`,
    offlineAction: 'The local runtime is offline: the state changes here, but the reporter is not asked to re-check and GitHub is not updated. Change it after the runtime is back.',
  },
  ko: {
    needsYou: '결정이 필요한 것', tickets: '티켓', testers: '테스터', progress: '케이스 진행', usage: '서브 세션 사용량 (오늘)',
    noUsage: '아직 사용량이 없어요 (qa-hub serve가 1분마다 보내요).', turns: (n) => `${n}턴`, failedN: (n) => `실패 ${n}`,
    reply: (a, b) => `응답 중앙 ${a}초 · p90 ${b}초`, slots: (r, m, q) => `처리 중 ${r}/${m}${q ? ` · 대기 ${q}` : ''}`, ofBudget: (b) => ` / 한도 $${b}`,
    costToday: (c) => ` · 오늘 $${c}`, tokens: (n) => `토큰 ${n}`,
    invites: '개인 접속 코드', inviteBtn: '코드 만들기', invitePh: '테스터 이름', revoke: '회수', revoked: '회수됨',
    lastUsed: (t) => `마지막 사용 ${t}`, neverUsed: '아직 안 씀', newCode: (n, c) => `${n}님 코드: ${c} — 지금 전달하세요. 다시 보여 주지 않아요`,
    noInvites: '없어요. 모두 공용 코드를 써요.', confirmRevoke: (n) => `${n}님 코드를 회수할까요? 열려 있는 채팅도 닫혀요.`,
    runtimeOn: '로컬 런타임 연결됨', runtimeOff: '로컬 런타임 꺼짐 — 답과 상태 변경이 대기해요',
    nothing: '지금 기다리는 일이 없어요.', question: '질문', needsSpec: '명세 결정',
    summary: (d) => `테스터 ${d.testers}명 (접속 ${d.online}) · 케이스 ${d.done}/${d.total} · 실패 ${d.fail} · 열린 티켓 ${d.open}`,
    fOpen: '열림', fRecheck: '재확인 대기', fDone: '완료', fAll: '전체', noTickets: '해당하는 티켓이 없어요.',
    pick: '왼쪽에서 질문, 티켓, 테스터를 고르세요.', asked: '질문', context: '서브 세션이 확인한 내용',
    decision: '결정', bug: '버그', intended: '의도된 동작 — 버그 아님', undecided: '미정 — 명세 결정 필요',
    note: '에이전트에게 줄 설명 (규칙처럼 써 주세요: 비슷한 제보에 다시 쓰여요)', testerMsg: '테스터에게 전할 말 (선택)', answer: '답하기',
    conversation: '대화', showConv: '대화 보기', fixReady: '수정 완료 — 재확인 요청', close: '닫기', reopen: '다시 열기',
    comments: '댓글', reporter: '제보자', reports: (n) => `제보 ${n}건`, devices: (n) => `기기 ${n}대`, msgs: (n) => `메시지 ${n}`,
    offlineAction: '로컬 런타임이 꺼져 있어요. 상태는 바뀌지만 재확인 요청과 GitHub 반영은 되지 않으니, 런타임을 켠 뒤에 바꿔 주세요.',
  },
};
let lang = 'en';
const l = (k, ...a) => {
  const v = (L[lang] ?? L.en)[k] ?? L.en[k] ?? k;
  return typeof v === 'function' ? v(...a) : v;
};
const state = { code: store.get('qa:admin'), data: null, hub: null, sel: null, filter: 'open' };
const call = (path, opts = {}) => api(path, { admin: state.code, ...opts });
const tz = () => state.hub?.timezone;
const OPEN = (x) => !['closed', 'verified'].includes(x.state);
const label = (x) => (x.tracker === 'github' ? `#${x.number}` : x.key);
const title = (x) => String(x.title ?? '').replace(/^\[QA\]\s*/, '');
applyI18n();
keyboardClicks();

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
  const [data, hub, invites] = await Promise.all([call('/api/admin/overview'), call('/api/hub'), call('/api/invites').catch(() => null)]);
  state.data = data;
  state.invites = invites;
  state.hub = hub;
  if (hub.language) {
    lang = L[hub.language] ? hub.language : 'en';
    setLang(hub.language);
  }
  applyI18n();
  applyTheme(hub.theme);
  $$('.js-l').forEach((el) => (el.textContent = l(el.dataset.l)));
  if (!hub.empty) {
    $('#title').textContent = hub.service.name;
    $('#version').textContent = hub.service.version ?? '';
    document.title = `${hub.service.name} · developer`;
  }
  render();
}

/** Testers grouped by name (one person may use several browsers). */
function people() {
  const d = state.data;
  const online = new Set(d.testersOnline.map((x) => x.clientId));
  const by = new Map();
  for (const x of d.testers) {
    const p = by.get(x.name) ?? { name: x.name, clients: [], messages: 0, lastSeen: '', online: false };
    p.clients.push(x.clientId);
    p.messages += x.messages;
    if (x.lastSeen > p.lastSeen) p.lastSeen = x.lastSeen;
    p.online ||= online.has(x.clientId);
    by.set(x.name, p);
  }
  return [...by.values()].sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));
}

function render() {
  const d = state.data;
  const cases = state.hub.cases ?? [];
  const ppl = people();
  const marks = (s) => d.progress.filter((p) => s.includes(p.status)).length;
  const m = d.metrics;
  $('#summary').textContent = l('summary', {
    testers: ppl.length, online: ppl.filter((p) => p.online).length, done: marks(['pass', 'fail', 'blocked']),
    total: cases.length * Math.max(1, ppl.length), fail: marks(['fail']), open: d.tickets.filter(OPEN).length,
  }) + (m?.costUsd ? l('costToday', m.costUsd) : '');

  // sub-session usage (published by qa-hub serve)
  const sec = (ms) => Math.round((ms ?? 0) / 100) / 10;
  const amount = (x) => (x.costUsd ? `$${x.costUsd}` : x.tokens ? l('tokens', x.tokens.toLocaleString()) : '');
  const parts = (...xs) => xs.filter(Boolean).join(' · ');
  $('#usage-count').textContent = m?.turns || '';
  $('#usage').innerHTML = !m
    ? `<li class="empty">${l('noUsage')}</li>`
    : [
      `<li class="row"><span class="dot ${m.failed ? 'fail' : 'on'}"></span><span class="grow">${parts(l('turns', m.turns), amount(m) && amount(m) + (m.budget?.dailyUsd ? l('ofBudget', m.budget.dailyUsd) : ''), l('reply', sec(m.msMedian), sec(m.msP90)))}</span>
        <span class="meta">${l('slots', m.running ?? 0, m.maxConcurrent ?? '?', m.queued ?? 0)}</span></li>`,
      m.failed ? `<li class="row"><span class="dot fail"></span><span class="grow">${l('failedN', m.failed)}: ${esc(m.lastError ?? '')}</span></li>` : '',
      ...(m.testers ?? []).map((x) => `<li class="row"><span class="dot off"></span><span class="grow">${esc(x.name)}</span>
        <span class="meta">${parts(l('turns', x.turns), amount(x), `${sec(x.msMedian)}s`, x.failed && l('failedN', x.failed))}</span></li>`),
    ].join('');
  $('#runtime').textContent = d.daemonOnline ? l('runtimeOn') : l('runtimeOff');
  $('#runtime-dot').className = `dot ${d.daemonOnline ? 'on' : 'off'}`;
  const sel = (kind, id) => (state.sel?.kind === kind && state.sel.id === id ? 'sel' : '');

  // needs you: open questions, then open tickets that need a spec decision
  const openQ = d.questions.filter((q) => q.status === 'open');
  const specT = d.tickets.filter((x) => OPEN(x) && x.needsSpec);
  $('#needs-count').textContent = openQ.length + specT.length || '';
  $('#needs').innerHTML =
    [
      ...openQ.map((q) => `<li role="button" tabindex="0" class="row click ${sel('q', q.id)}" data-sel="q:${esc(q.id)}"><span class="dot blocked"></span>
        <span class="key">${l('question')}</span><span class="grow">${esc(q.question)}</span><span class="meta">${esc(q.tester)} · ${esc(fmtTime(q.createdAt, tz(), 'time'))}</span></li>`),
      ...specT.map((x) => `<li role="button" tabindex="0" class="row click ${sel('t', x.key)}" data-sel="t:${esc(x.key)}"><span class="dot spec"></span>
        <span class="key">${esc(label(x))}</span><span class="grow">${esc(title(x))}</span><span class="meta">${l('needsSpec')}</span></li>`),
    ].join('') || `<li class="empty">${l('nothing')}</li>`;

  // tickets
  const F = { open: (x) => OPEN(x) && x.state !== 'fix-ready', recheck: (x) => x.state === 'fix-ready', done: (x) => !OPEN(x), all: () => true };
  const counts = Object.fromEntries(Object.entries(F).map(([k, f]) => [k, d.tickets.filter(f).length]));
  $('#filters').innerHTML = [['open', 'fOpen'], ['recheck', 'fRecheck'], ['done', 'fDone'], ['all', 'fAll']]
    .map(([k, s]) => `<button data-filter="${k}" class="${state.filter === k ? 'on' : ''}">${l(s)} ${counts[k]}</button>`).join('');
  $('#ticket-count').textContent = d.tickets.length || '';
  const st = t('state');
  const list = d.tickets.filter(F[state.filter]);
  $('#tickets').innerHTML =
    list.map((x) => `<li role="button" tabindex="0" class="row click ${sel('t', x.key)} ${OPEN(x) ? '' : 'done'}" data-sel="t:${esc(x.key)}">
      <span class="dot ${x.needsSpec && OPEN(x) ? 'spec' : x.state}" title="${esc(st[x.state] ?? x.state)}"></span>
      <span class="key">${esc(label(x))}</span><span class="grow">${esc(title(x))}</span>
      <span class="meta">${esc((x.severity ?? '').replace('severity:', ''))}</span>
      <span class="meta">${x.caseId ? esc(x.caseId) + ' · ' : ''}${esc(x.reporter)}${x.reports > 1 ? ` +${x.reports - 1}` : ''}</span></li>`).join('') ||
    `<li class="empty">${l('noTickets')}</li>`;

  // testers
  $('#tester-count').textContent = ppl.length || '';
  $('#testers').innerHTML = ppl
    .map((p) => `<li role="button" tabindex="0" class="row click ${sel('p', p.name)}" data-sel="p:${esc(p.name)}"><span class="dot ${p.online ? 'on' : 'off'}"></span>
      <span class="grow">${esc(p.name)}</span><span class="meta">${l('msgs', p.messages)}${p.clients.length > 1 ? ` · ${l('devices', p.clients.length)}` : ''} · ${esc(fmtTime(p.lastSeen, tz()))}</span></li>`)
    .join('');

  // personal access codes
  $('#invite-name').placeholder = l('invitePh');
  const inv = state.invites;
  $('#invite-count').textContent = inv ? inv.filter((x) => !x.revokedAt).length || '' : '';
  $('#invites').innerHTML = !inv ? '' : inv.length
    ? inv.map((x) => `<li class="row ${x.revokedAt ? 'done' : ''}"><span class="dot ${x.revokedAt ? 'off' : 'on'}"></span><span class="key">${esc(x.id)}</span>
        <span class="grow">${esc(x.name)}</span><span class="meta">${x.revokedAt ? l('revoked') : x.lastUsed ? l('lastUsed', fmtTime(x.lastUsed, tz())) : l('neverUsed')}</span>
        ${x.revokedAt ? '' : `<button class="plain" data-revoke="${esc(x.id)}" data-name="${esc(x.name)}">${l('revoke')}</button>`}</li>`).join('')
    : `<li class="empty">${l('noInvites')}</li>`;

  // progress matrix
  const names = [...new Set(d.progress.map((p) => p.tester))];
  const cell = (w, id) => {
    const p = d.progress.find((x) => x.tester === w && x.caseId === id);
    const s = p?.status ?? 'todo';
    return `<td class="cell ${s}" title="${esc(p?.note ?? '')}">${s === 'todo' ? '' : t(s)}</td>`;
  };
  $('#progress').innerHTML = `<thead><tr><th></th>${cases.map((c) => `<th class="case" title="${esc(c.title)}">${esc(c.id)}</th>`).join('')}</tr></thead>
    <tbody>${names.map((w) => `<tr><th>${esc(w)}</th>${cases.map((c) => cell(w, c.id)).join('')}</tr>`).join('')}</tbody>`;

  if (!state.sel) $('#detail').innerHTML = `<p class="faint">${l('pick')}</p>`;
}

$('#invite-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('#invite-name').value.trim();
  if (!name) return;
  try {
    const r = await call('/api/invites', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
    $('#invite-name').value = '';
    $('#invite-new').textContent = l('newCode', r.name, r.code);
    $('#invite-new').classList.remove('hidden');
    await load();
  } catch (err) {
    notify(err.message);
  }
});
$('#invites').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-revoke]');
  if (!b || !confirm(l('confirmRevoke', b.dataset.name))) return;
  try {
    await call(`/api/invites/${encodeURIComponent(b.dataset.revoke)}`, { method: 'DELETE' });
    await load();
  } catch (err) {
    notify(err.message);
  }
});

$('#filters').addEventListener('click', (e) => {
  const f = e.target.closest('[data-filter]')?.dataset.filter;
  if (!f) return;
  state.filter = f;
  render();
});
$('.admin-list').addEventListener('click', (e) => {
  const v = e.target.closest('[data-sel]')?.dataset.sel;
  if (!v) return;
  const [kind, ...rest] = v.split(':');
  select(kind, rest.join(':'));
});

// ---------------- detail pane ----------------
async function select(kind, id) {
  state.sel = { kind, id };
  render();
  const el = $('#detail');
  if (kind === 'q') return showQuestion(state.data.questions.find((q) => q.id === id));
  if (kind === 't') return showTicket(id);
  if (kind === 'p') {
    const p = people().find((x) => x.name === id);
    el.innerHTML = `<h2>${esc(p.name)}</h2><div class="meta-line"><span>${l('msgs', p.messages)}</span><span>${esc(fmtTime(p.lastSeen, tz()))}</span></div><div id="conv"></div>`;
    for (const c of p.clients) await showConversation(c, $('#conv'), p.clients.length > 1);
  }
  if (window.matchMedia('(max-width: 760px)').matches) el.scrollIntoView({ behavior: 'smooth' });
}

async function showConversation(clientId, into, separate = false) {
  const list = await call(`/api/messages?clientId=${encodeURIComponent(clientId)}`);
  const box = document.createElement('div');
  box.className = 'conv';
  box.dataset.client = clientId;
  if (separate) box.style.marginBottom = '10px';
  list.forEach((m) => box.appendChild(messageEl(m.role, m.text, m.shots)));
  into.appendChild(box);
}

function showQuestion(q) {
  if (!q) return;
  $('#detail').innerHTML = `
    <div class="meta-line" style="margin-top:0"><span class="key">${esc(q.id)}</span><span>${esc(q.tester)}</span><span>${esc(fmtTime(q.createdAt, tz()))}</span></div>
    <h2>${esc(q.question)}</h2>
    <div class="block-label">${l('context')}</div><div class="context-box">${esc(q.context)}</div>
    ${q.status === 'open' ? `<form class="answer-form" id="answer-form">
      <div class="block-label">${l('decision')}</div>
      <div class="choices">${['bug', 'intended', 'undecided'].map((k, i) => `<label><input type="radio" name="decision" value="${k}" ${i === 0 ? 'checked' : ''} />${l(k)}</label>`).join('')}</div>
      <textarea name="note" rows="2" required placeholder="${esc(l('note'))}"></textarea>
      <input name="testerMessage" placeholder="${esc(l('testerMsg'))}" />
      <div><button type="submit" class="primary">${l('answer')}</button></div>
    </form>` : `<p class="muted"><b>${esc(q.decision)}</b> (${esc(q.decidedBy ?? '')}) — ${esc(q.note ?? '')}</p>`}
    <div class="block-label">${l('conversation')}</div><div id="conv"></div>`;
  showConversation(q.clientId, $('#conv'));
  $('#answer-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const data = Object.fromEntries(new FormData(f));
    f.querySelector('button').disabled = true;
    try {
      await call(`/api/questions/${encodeURIComponent(q.id)}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ decision: data.decision, note: data.note, testerMessage: data.testerMessage || null }),
      });
      state.sel = null;
      await load();
    } catch (err) {
      notify(err.message);
      f.querySelector('button').disabled = false;
    }
  });
}

async function showTicket(key) {
  const x = await call(`/api/tickets/${encodeURIComponent(key)}`);
  const st = t('state');
  const area = state.hub.areas?.find((a) => a.label === x.area)?.name ?? x.area;
  const actions = [
    OPEN(x) && x.state !== 'fix-ready' ? `<button data-state="fix-ready" class="primary">${l('fixReady')}</button>` : '',
    OPEN(x) ? `<button data-state="closed">${l('close')}</button>` : `<button data-state="reopened">${l('reopen')}</button>`,
    x.clientId ? `<button data-conv="${esc(x.clientId)}">${l('showConv')}</button>` : '',
    x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener" style="align-self:center">GitHub ↗</a>` : '',
  ].join('');
  $('#detail').innerHTML = `
    <div class="meta-line" style="margin-top:0"><span class="key">${esc(label(x))}</span><span><span class="dot ${x.needsSpec && OPEN(x) ? 'spec' : x.state}"></span> ${esc(st[x.state] ?? x.state)}${x.needsSpec ? ` · ${l('needsSpec')}` : ''}</span></div>
    <h2>${esc(title(x))}</h2>
    <div class="meta-line">
      ${x.severity ? `<span>${esc(x.severity.replace('severity:', ''))}</span>` : ''}${area ? `<span>${esc(area)}</span>` : ''}${x.caseId ? `<span class="key">${esc(x.caseId)}</span>` : ''}
      <span>${l('reporter')} ${esc(x.reporter)}</span><span>${l('reports', x.reports)}</span><span>${esc(fmtTime(x.createdAt, tz()))}</span>
    </div>
    <div class="actions">${actions}</div>
    ${!state.data.daemonOnline && OPEN(x) ? `<p class="faint" style="font-size:12px">${l('offlineAction')}</p>` : ''}
    <div class="prose">${md(x.body ?? '')}</div>
    ${x.comments?.length ? `<div class="block-label">${l('comments')}</div>${x.comments.map((c) => `<div class="comment"><div class="who">${esc(c.author)} · ${esc(fmtTime(c.createdAt, tz()))}</div><div class="prose">${md(c.body)}</div></div>`).join('')}` : ''}
    <div id="conv"></div>`;
  $('#detail .actions').addEventListener('click', async (e) => {
    const conv = e.target.closest('[data-conv]')?.dataset.conv;
    if (conv) {
      $('#conv').innerHTML = `<div class="block-label">${l('conversation')}</div>`;
      return showConversation(conv, $('#conv'));
    }
    const s = e.target.closest('[data-state]')?.dataset.state;
    if (!s) return;
    e.target.disabled = true;
    try {
      await call(`/api/tickets/${encodeURIComponent(x.key)}`, {
        method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ state: s }),
      });
      await load();
      await showTicket(x.key);
    } catch (err) {
      notify(err.message);
      e.target.disabled = false;
    }
  });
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
    if (m.type === 'live') {
      const box = $(`#detail .conv[data-client="${CSS.escape(m.clientId)}"]`);
      if (box) box.appendChild(messageEl(m.role, m.text, m.shots));
    }
    if (m.type === 'changed' || m.type === 'presence' || m.type === 'welcome') reloadSoon();
  });
  setInterval(reloadSoon, 30000);
}

if (state.code) start().catch(() => { store.del('qa:admin'); location.reload(); });
else $('#gate').classList.remove('hidden');
