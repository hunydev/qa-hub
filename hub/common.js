// Shared helpers for the hub pages (tester + developer).
export const CFG = window.QA_CONFIG ?? {};
export const API = CFG.apiBase || location.origin; // empty apiBase = hub served by the Worker itself
export const $ = (s, root = document) => root.querySelector(s);

export const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } },
  del: (k) => { try { localStorage.removeItem(k); } catch { /* storage unavailable */ } },
};

/** Format a UTC ISO timestamp in the hub's time zone (published from config.timezone). kind: 'time' | 'datetime' */
export function fmtTime(iso, tz, kind = 'datetime') {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return '';
  const o = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', ...(kind === 'datetime' ? { month: '2-digit', day: '2-digit' } : {}) };
  try {
    return d.toLocaleString('sv-SE', { ...o, timeZone: tz || undefined });
  } catch {
    return d.toLocaleString('sv-SE', o);
  }
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Inline markdown: code, bold, links */
function inline(s) {
  return esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
}

/** Small, safe markdown renderer for guide/spec/agent replies (headings, lists, tables, code, paragraphs). */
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
    codePh: 'Code shared by the team', nameNote: 'Your name is recorded as the reporter on tickets.',
    badCode: 'Wrong code.', leave: 'Leave', guide: 'Guide', cases: 'Test cases', team: 'Team progress', mine: 'My reports',
    tickets: 'All tickets', spec: 'Spec', target: 'Test here', pass: 'Pass', fail: 'Fail', blocked: 'Blocked', todo: 'Not run',
    steps: 'Steps', expected: 'Expected', note: 'Note (optional)', myProgress: 'my progress', onlineNow: 'online now',
    agent: 'QA agent', online: 'connected', offline: 'offline', connecting: 'connecting…', reconnecting: 'reconnecting…',
    denied: 'access denied', send: 'Send', attach: 'Attach image', dropHere: 'Drop images here',
    chatPh: 'Describe what you did and what you saw (paste or attach screenshots)', maxShots: 'Up to 5 images per message.',
    badImage: 'This file cannot be attached. Use a PNG, JPEG, WebP or GIF image.',
    notConnected: 'Not connected yet. Please try again in a moment.',
    hello: (n, s) => `Hi ${n}! Tell me about anything odd while testing ${s}. A screenshot helps a lot — paste it here or use 📎.`,
    noTickets: 'No tickets yet.', noMine: 'You have not reported anything yet.', reverify: 'Please re-check — the developer fixed this',
    reports: (n) => `+${n} more`, state: { open: 'open', 'fix-ready': 'please re-check', verified: 'verified', closed: 'closed', reopened: 'reopened' },
    status: {
      thinking: 'thinking…', reading_code: 'looking at the code…', searching_tickets: 'checking existing tickets…',
      filing_ticket: 'filing the ticket…', checking_docs: 'checking the docs…', asking_supervisor: 'asking the developer…', waiting_supervisor: 'waiting for the developer — I will follow up here', idle: '',
    },
    notPublished: 'The test content has not been published yet.',
  },
  ko: {
    hub: 'QA 허브', enter: '입장하기', name: '이름', code: '접근 코드', adminCode: '관리자 코드', namePh: '홍길동',
    codePh: '팀에 공유된 코드', nameNote: '이름은 티켓의 제보자로 기록돼요.',
    badCode: '코드가 올바르지 않아요.', leave: '나가기', guide: '안내', cases: '테스트 케이스', team: '팀 현황', mine: '내 제보',
    tickets: '전체 티켓', spec: '명세', target: '테스트 대상', pass: '통과', fail: '실패', blocked: '막힘', todo: '미진행',
    steps: '절차', expected: '기대 결과', note: '메모 (선택)', myProgress: '내 진행', onlineNow: '지금 접속',
    agent: 'QA 에이전트', online: '연결됨', offline: '오프라인', connecting: '연결 중…', reconnecting: '다시 연결 중…',
    denied: '접근 거부', send: '보내기', attach: '이미지 첨부', dropHere: '여기에 이미지를 놓으세요',
    chatPh: '무엇을 했고 무엇이 보였는지 편하게 적어 주세요 (스크린샷 붙여넣기·첨부 가능)', maxShots: '이미지는 한 번에 5장까지 보낼 수 있어요.',
    badImage: '첨부할 수 없는 파일이에요. PNG, JPEG, WebP, GIF 이미지를 사용해 주세요.',
    notConnected: '아직 연결되지 않았어요. 잠시 후 다시 보내 주세요.',
    hello: (n, s) => `안녕하세요 ${n}님! ${s} 테스트하다가 이상한 점이 있으면 편하게 말해 주세요. 스크린샷을 붙여넣거나 📎로 첨부해 주시면 더 빨리 파악할 수 있어요.`,
    noTickets: '아직 등록된 티켓이 없어요.', noMine: '아직 제보한 내용이 없어요.', reverify: '다시 확인해 주세요 — 개발자가 수정했어요',
    reports: (n) => `외 ${n}건`, state: { open: '열림', 'fix-ready': '재확인 요청', verified: '확인 완료', closed: '닫힘', reopened: '다시 열림' },
    status: {
      thinking: '확인하는 중…', reading_code: '코드를 살펴보는 중…', searching_tickets: '기존 티켓을 찾는 중…',
      filing_ticket: '티켓을 등록하는 중…', checking_docs: '자료를 찾아보는 중…', asking_supervisor: '개발 담당 에이전트에게 묻는 중…', waiting_supervisor: '개발 담당 확인을 기다리는 중 — 답이 오면 여기서 알려드릴게요', idle: '',
    },
    notPublished: '아직 테스트 내용이 게시되지 않았어요.',
  },
};
let lang = (navigator.language ?? 'en').startsWith('ko') ? 'ko' : 'en';
export const setLang = (l) => (lang = STR[l] ? l : 'en');
export const t = (k, ...a) => {
  const v = STR[lang][k] ?? STR.en[k];
  return typeof v === 'function' ? v(...a) : v;
};
export const applyI18n = (root = document) => {
  root.querySelectorAll('[data-i18n]').forEach((el) => (el.textContent = t(el.dataset.i18n)));
  root.querySelectorAll('[data-i18n-ph]').forEach((el) => (el.placeholder = t(el.dataset.i18nPh)));
  root.querySelectorAll('[data-i18n-title]').forEach((el) => { el.title = t(el.dataset.i18nTitle); el.setAttribute('aria-label', el.title); });
};
