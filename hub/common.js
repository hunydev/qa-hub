// Shared helpers for the hub pages (tester + developer).
export const CFG = window.QA_CONFIG ?? {};
export const API = CFG.apiBase || location.origin; // empty apiBase = hub served by the Worker itself
export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];

export const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } },
  del: (k) => { try { localStorage.removeItem(k); } catch { /* storage unavailable */ } },
};

/** Format a UTC ISO timestamp in the hub's time zone (published from config.timezone). kind: 'time' | 'datetime' */
export function fmtTime(iso, tz, kind = 'datetime') {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return '';
  const o = { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  let parts;
  try {
    parts = new Intl.DateTimeFormat('en-US', { ...o, timeZone: tz || undefined }).formatToParts(d);
  } catch {
    parts = new Intl.DateTimeFormat('en-US', o).formatToParts(d);
  }
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return kind === 'time' ? `${p.hour}:${p.minute}` : `${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

/** Project accent color from config hub.theme.accent (any CSS color). */
export function applyTheme(theme) {
  const accent = theme?.accent;
  if (accent && CSS.supports('color', accent)) document.documentElement.style.setProperty('--accent', accent);
}

/** A short message in a live region instead of alert(): screen readers announce it and nothing blocks the page. */
export function notify(msg) {
  let box = document.getElementById('toast');
  if (!box) {
    box = document.createElement('div');
    box.id = 'toast';
    box.className = 'toast';
    box.setAttribute('role', 'alert');
    document.body.append(box);
  }
  box.textContent = msg;
  box.classList.add('on');
  clearTimeout(notify.timer);
  notify.timer = setTimeout(() => box.classList.toggle('on', false), 6000);
}

/**
 * Keyboard for the clickable rows and steps (role=button / checkbox on a non-button element): Enter or Space clicks,
 * and focus comes back to the same item after the list re-renders.
 */
export function keyboardClicks() {
  const KEYS = ['data-case', 'data-step', 'data-sel', 'data-tab'];
  document.addEventListener('keydown', (e) => {
    const el = e.target;
    if (!(e.key === 'Enter' || e.key === ' ') || !el.matches?.('[role="button"], [role="checkbox"]') || /^(BUTTON|A|INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
    e.preventDefault();
    const attr = KEYS.find((k) => el.hasAttribute(k));
    const val = attr && el.getAttribute(attr);
    el.click();
    if (!attr) return;
    const back = () => !el.isConnected && document.querySelector(`[${attr}="${CSS.escape(val)}"]`)?.focus();
    setTimeout(back, 0);
    setTimeout(back, 400); // lists that re-render after a request
  });
}

/** ARIA tabs: arrow keys, Home and End move between them. */
export function tabKeys(root, select) {
  root.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const tabs = [...root.querySelectorAll('[role="tab"]')];
    const i = tabs.indexOf(document.activeElement);
    if (i < 0) return;
    const j = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    tabs[j].focus();
    select(tabs[j]);
    e.preventDefault();
  });
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Inline markdown: images (only this hub's own /shots/), code, bold, italic, links */
function inline(s) {
  return esc(s)
    .replace(/!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g, (m, alt, url) => {
      const key = url.match(/\/shots\/([\w-]{10,80})$/)?.[1];
      return key ? `<a href="${API}/shots/${key}" target="_blank" rel="noopener"><img src="${API}/shots/${key}" alt="${alt}" loading="lazy" /></a>` : m;
    })
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|\s)_([^_\s][^_]*)_(?=\s|$|[.,)])/g, '$1<i>$2</i>')
    .replace(/(^|[^!])\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1<a href="$3" target="_blank" rel="noopener">$2</a>');
}

/** Small, safe markdown renderer for guide/spec/agent replies/ticket bodies (headings, lists, tables, code, paragraphs). */
export function md(src) {
  const lines = String(src ?? '').replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/);
  const out = [];
  let list = null;
  let para = [];
  const flushPara = () => { if (para.length) { out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; } };
  const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^```/.test(l)) {
      flushPara(); closeList();
      const code = [];
      while (++i < lines.length && !/^```/.test(lines[i])) code.push(lines[i]);
      out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
      continue;
    }
    const h = l.match(/^(#{1,4})\s+(.*)$/);
    if (h) { flushPara(); closeList(); out.push(`<h${h[1].length + 1}>${inline(h[2])}</h${h[1].length + 1}>`); continue; }
    if (/^\s*\|.*\|\s*$/.test(l) && /^\s*\|[\s:|-]+\|\s*$/.test(lines[i + 1] ?? '')) {
      flushPara(); closeList();
      const cells = (r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = cells(l);
      i++;
      const rows = [];
      while (i + 1 < lines.length && /^\s*\|.*\|\s*$/.test(lines[i + 1])) rows.push(cells(lines[++i]));
      out.push(`<div class="table-wrap"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    const li = l.match(/^\s*(?:([-*])|(\d+)\.)\s+(.*)$/);
    if (li) {
      flushPara();
      const type = li[1] ? 'ul' : 'ol';
      if (list !== type) { closeList(); out.push(`<${type}>`); list = type; }
      out.push(`<li>${inline(li[3])}</li>`);
      continue;
    }
    if (list && /^\s{2,}\S/.test(l)) {
      // indented continuation of the previous list item
      out[out.length - 1] = out[out.length - 1].replace(/<\/li>$/, `<br>${inline(l.trim())}</li>`);
      continue;
    }
    if (!l.trim()) {
      flushPara();
      // a blank line between list items keeps the list open
      if (list && /^\s*(?:[-*]|\d+\.)\s+/.test(lines[i + 1] ?? '')) continue;
      closeList();
      continue;
    }
    if (/^---+$/.test(l.trim())) { flushPara(); closeList(); out.push('<hr>'); continue; }
    closeList();
    para.push(l);
  }
  flushPara(); closeList();
  return out.join('\n');
}

/**
 * Chat messages can start with a context tag the hub adds: "[TC-05 Overlapping bookings] text" or "[QA-1 title] text".
 * The sub-session reads it as plain text; the hub shows it as a chip.
 */
export function splitContext(text) {
  const m = String(text ?? '').match(/^\[((?:[A-Za-z]+-[\w.-]+|#\d+))(?: [^\]\n]*)?\]\s*/);
  return m ? { ctx: m[1], rest: String(text).slice(m[0].length) } : { ctx: null, rest: String(text ?? '') };
}

/** One chat message element (tester bubble, agent reply, system note). */
export function messageEl(role, text, shots = []) {
  const el = document.createElement('div');
  el.className = `msg ${role}`;
  const imgs = shots.map((k) => `<a href="${API}/shots/${k}" target="_blank" rel="noopener"><img src="${API}/shots/${k}" alt="" /></a>`).join('');
  if (role === 'tester') {
    const { ctx, rest } = splitContext(text);
    el.innerHTML = `${ctx ? `<span class="ctx">${esc(ctx)}</span>` : ''}${esc(rest).replace(/\n/g, '<br>')}`;
  } else el.innerHTML = md(text);
  if (imgs) el.insertAdjacentHTML('beforeend', `<div class="shots">${imgs}</div>`);
  return el;
}

export async function api(path, { code, admin, ...opts } = {}) {
  const headers = { ...(opts.headers ?? {}) };
  if (admin) headers['x-admin-code'] = admin;
  else if (code) headers['x-access-code'] = code;
  const res = await fetch(API + path, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? `request failed (${res.status})`), { status: res.status });
  return data;
}

/** Reconnecting WebSocket to the relay. onMessage gets parsed JSON. */
export function connectRelay(hello, onMessage, onState) {
  let retry = 0;
  let ping;
  let ws;
  const open = () => {
    ws = new WebSocket(API.replace(/^http/, 'ws') + '/ws');
    ws.onopen = () => {
      retry = 0;
      ws.send(JSON.stringify({ type: 'hello', ...hello }));
      clearInterval(ping);
      ping = setInterval(() => ws.readyState === 1 && ws.send('ping'), 25000);
    };
    ws.onmessage = (ev) => ev.data !== 'pong' && onMessage(JSON.parse(ev.data));
    ws.onclose = (ev) => {
      clearInterval(ping);
      onState?.(ev.code === 4003 ? 'denied' : 'reconnecting');
      if (ev.code !== 4003) setTimeout(open, Math.min(30000, 1000 * 2 ** retry++));
    };
  };
  open();
  return { send: (m) => ws?.readyState === 1 && (ws.send(JSON.stringify(m)), true) };
}

// ---------------- i18n ----------------
const STR = {
  en: {
    hub: 'QA hub', enter: 'Enter', name: 'Your name', code: 'Access code', adminCode: 'Admin code', namePh: 'Jane Doe',
    codePh: 'Code shared by the team, or your personal code', nameNote: 'Your name is recorded as the reporter on tickets. With a personal code you can leave it empty.',
    nameNeeded: 'Enter your name (a personal code fills it in for you).',
    badCode: 'Wrong code.', leave: 'Leave', guide: 'Guide', cases: 'Test cases', team: 'Team', mine: 'My reports',
    tickets: 'Tickets', spec: 'Spec', target: 'Test at', pass: 'Pass', fail: 'Fail', blocked: 'Blocked', todo: 'Not run',
    tabWork: 'Current case', startTesting: 'Start testing', backToCases: 'Back to cases', steps: 'Steps', expected: 'Expected', note: 'Note (optional)',
    next: 'Next', prev: 'Previous', reportThis: 'Report about this case', allDone: 'All cases have a result. Keep exploring — anything odd goes to the chat.',
    onlineNow: 'Online now', agent: 'QA agent', online: 'connected', offline: 'offline', connecting: 'connecting…', reconnecting: 'reconnecting…',
    denied: 'access denied', send: 'Send', attach: 'Attach image', pasteHint: 'Paste or drop screenshots', dropHere: 'Drop images here',
    about: 'About', chatPh: 'What did you do, and what did you see?', maxShots: 'Up to 5 images per message.',
    badImage: 'This file cannot be attached. Use a PNG, JPEG, WebP or GIF image.',
    notConnected: 'Not connected yet. Try again in a moment.',
    queued: 'The QA agent is offline right now — your message is saved and will be answered when it is back.',
    budget: 'The QA agent reached today\'s usage limit. The developer has been told — your message is saved.',
    rate: 'That is a lot of messages at once. Please wait a minute before sending more.',
    hello: (n, s) => `Hi ${n}. Tell me about anything odd while testing ${s} — a screenshot helps a lot (paste it here or attach it).`,
    noTickets: 'No tickets yet.', noMine: 'Nothing reported yet.', reverifyAsk: 'Fixed — please re-check', recheck: 'Re-check',
    reports: (n) => `+${n}`, state: { open: 'open', 'fix-ready': 're-check', verified: 'verified', closed: 'closed', reopened: 'reopened' },
    status: {
      thinking: 'Thinking…', reading_code: 'Looking at the code…', searching_tickets: 'Checking existing tickets…',
      filing_ticket: 'Filing the ticket…', checking_docs: 'Checking the docs…', asking_supervisor: 'Asking the developer…', waiting_supervisor: 'Waiting for the developer — the answer will come here',
      waiting_turn: 'Other testers are being answered — you are next in line…', idle: '',
      slow: 'Still working on it — this is taking longer than usual. The answer will appear here.',
    },
    notPublished: 'The test content has not been published yet.',
  },
  ko: {
    hub: 'QA 허브', enter: '입장하기', name: '이름', code: '접근 코드', adminCode: '관리자 코드', namePh: '홍길동',
    codePh: '팀에 공유된 코드 또는 개인 코드', nameNote: '이름은 티켓의 제보자로 기록돼요. 개인 코드로 들어오면 비워 둬도 돼요.',
    nameNeeded: '이름을 입력해 주세요 (개인 코드면 자동으로 채워져요).',
    badCode: '코드가 올바르지 않아요.', leave: '나가기', guide: '안내', cases: '테스트 케이스', team: '팀 현황', mine: '내 제보',
    tickets: '티켓', spec: '명세', target: '테스트 대상', pass: '통과', fail: '실패', blocked: '막힘', todo: '미진행',
    tabWork: '지금 할 케이스', startTesting: '테스트 시작', backToCases: '케이스로 돌아가기', steps: '절차', expected: '기대 결과', note: '메모 (선택)',
    next: '다음', prev: '이전', reportThis: '이 케이스로 제보', allDone: '모든 케이스에 결과를 남겼어요. 자유롭게 더 써 보고 이상한 점은 채팅으로 알려 주세요.',
    onlineNow: '지금 접속', agent: 'QA 에이전트', online: '연결됨', offline: '오프라인', connecting: '연결 중…', reconnecting: '다시 연결 중…',
    denied: '접근 거부', send: '보내기', attach: '이미지 첨부', pasteHint: '스크린샷 붙여넣기·끌어다 놓기 가능', dropHere: '여기에 이미지를 놓으세요',
    about: '관련', chatPh: '무엇을 했고 무엇이 보였나요?', maxShots: '이미지는 한 번에 5장까지 보낼 수 있어요.',
    badImage: '첨부할 수 없는 파일이에요. PNG, JPEG, WebP, GIF 이미지를 사용해 주세요.',
    notConnected: '아직 연결되지 않았어요. 잠시 후 다시 보내 주세요.',
    queued: '지금 QA 에이전트가 꺼져 있어요. 메시지는 저장됐고, 다시 켜지면 답해 드려요.',
    budget: '오늘 QA 에이전트 사용 한도에 도달했어요. 개발 담당에게 알렸고, 메시지는 저장됐어요.',
    rate: '짧은 시간에 메시지가 많았어요. 1분쯤 뒤에 다시 보내 주세요.',
    hello: (n, s) => `안녕하세요 ${n}님. ${s} 테스트하다가 이상한 점이 있으면 편하게 말해 주세요. 스크린샷을 붙여넣거나 첨부해 주시면 더 빨리 파악할 수 있어요.`,
    noTickets: '아직 등록된 티켓이 없어요.', noMine: '아직 제보한 내용이 없어요.', reverifyAsk: '수정됐어요 — 다시 확인해 주세요', recheck: '재확인',
    reports: (n) => `+${n}`, state: { open: '열림', 'fix-ready': '재확인 요청', verified: '확인 완료', closed: '닫힘', reopened: '다시 열림' },
    status: {
      thinking: '확인하는 중…', reading_code: '코드를 살펴보는 중…', searching_tickets: '기존 티켓을 찾는 중…',
      filing_ticket: '티켓을 등록하는 중…', checking_docs: '자료를 찾아보는 중…', asking_supervisor: '개발 담당에게 묻는 중…', waiting_supervisor: '개발 담당 확인을 기다리는 중 — 답이 오면 여기서 알려드릴게요',
      waiting_turn: '다른 테스터에게 답하는 중이에요 — 곧 차례가 와요…', idle: '',
      slow: '아직 확인하는 중이에요 — 평소보다 오래 걸리고 있어요. 답이 오면 여기에 보여요.',
    },
    notPublished: '아직 테스트 내용이 게시되지 않았어요.',
  },
};
let lang = (navigator.language ?? 'en').startsWith('ko') ? 'ko' : 'en';
export const setLang = (l) => (lang = STR[l] ? l : 'en');
export const getLang = () => lang;
export const t = (k, ...a) => {
  const v = STR[lang][k] ?? STR.en[k];
  return typeof v === 'function' ? v(...a) : v;
};
export const applyI18n = (root = document) => {
  root.querySelectorAll('[data-i18n]').forEach((el) => (el.textContent = t(el.dataset.i18n)));
  root.querySelectorAll('[data-i18n-ph]').forEach((el) => (el.placeholder = t(el.dataset.i18nPh)));
  root.querySelectorAll('[data-i18n-title]').forEach((el) => { el.title = t(el.dataset.i18nTitle); el.setAttribute('aria-label', el.title); });
  document.documentElement.lang = lang;
};
