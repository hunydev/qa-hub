import { formatTimeRange } from '/shared/time.js';

const $ = (sel) => document.querySelector(sel);
const state = { user: localStorage.getItem('huddle:user'), rooms: [] };

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'content-type': 'application/json' },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data.errors ?? ['요청에 실패했습니다.']).join('\n'));
  return data;
}

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.add('hidden'), 2500);
}

function todayKey() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// ---------- 로그인 ----------
function renderAuth() {
  const loggedIn = Boolean(state.user);
  $('#login').classList.toggle('hidden', loggedIn);
  $('#app').classList.toggle('hidden', !loggedIn);
  $('#user-area').innerHTML = loggedIn
    ? `<span>${state.user} 님</span> <button id="logout" class="link">로그아웃</button>`
    : '';
  if (loggedIn) $('#logout').onclick = () => {
    localStorage.removeItem('huddle:user');
    state.user = null;
    renderAuth();
  };
}

$('#login-form').addEventListener('submit', (e) => {
  e.preventDefault();
  state.user = $('#login-name').value.trim();
  localStorage.setItem('huddle:user', state.user);
  renderAuth();
  loadAll();
});

// ---------- 회의실 ----------
async function loadRooms() {
  state.rooms = await api('/api/rooms');
  $('#room-list').innerHTML = state.rooms
    .map(
      (r) => `<li class="room">
        <strong>${r.name}</strong>
        <span>${r.floor}층 · 최대 ${r.capacity}명</span>
        <span class="muted">${r.equipment.join(', ') || '장비 없음'}</span>
      </li>`,
    )
    .join('');
  $('#f-room').innerHTML = state.rooms
    .map((r) => `<option value="${r.id}">${r.name} (${r.capacity}명)</option>`)
    .join('');
}

// ---------- 오늘 예약 현황 ----------
async function loadTimeline() {
  const date = todayKey();
  $('#today-label').textContent = date;
  const list = await api(`/api/bookings?date=${date}`);
  $('#timeline').innerHTML = state.rooms
    .map((room) => {
      const items = list.filter((b) => b.roomId === room.id);
      const body = items.length
        ? items
            .map(
              (b) => `<div class="slot">
                <span class="time">${formatTimeRange(b.start, b.end)}</span>
                <span class="booking-title">${b.title}</span>
                <span class="muted">${b.owner} · ${b.attendees}명</span>
              </div>`,
            )
            .join('')
        : '<div class="muted">예약 없음</div>';
      return `<div class="lane"><h3>${room.name}</h3>${body}</div>`;
    })
    .join('');
}

// ---------- 내 예약 ----------
async function loadMine() {
  const list = await api(`/api/bookings?owner=${encodeURIComponent(state.user)}`);
  const roomName = (id) => state.rooms.find((r) => r.id === id)?.name ?? id;
  $('#my-bookings').innerHTML = list.length
    ? list
        .map(
          (b) => `<li class="booking">
            <div>
              <div class="booking-title">${b.title}</div>
              <div class="muted">${roomName(b.roomId)} · ${formatTimeRange(b.start, b.end)} · ${b.attendees}명</div>
            </div>
            <button class="danger" data-cancel="${b.id}">취소</button>
          </li>`,
        )
        .join('')
    : '<li class="muted">예약이 없습니다.</li>';
}

$('#my-bookings').addEventListener('click', async (e) => {
  const id = e.target.dataset?.cancel;
  if (!id) return;
  if (!confirm('이 예약을 취소할까요?')) return;
  try {
    await api(`/api/bookings/${id}?owner=${encodeURIComponent(state.user)}`, { method: 'DELETE' });
    toast('예약이 취소되었습니다.');
    loadTimeline();
  } catch (err) {
    toast(err.message);
  }
});

// ---------- 예약 생성 ----------
$('#booking-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#form-error').textContent = '';
  const date = $('#f-date').value;
  const payload = {
    roomId: $('#f-room').value,
    title: $('#f-title').value,
    attendees: Number($('#f-attendees').value),
    owner: state.user,
    start: new Date(`${date}T${$('#f-start').value}`).toISOString(),
    end: new Date(`${date}T${$('#f-end').value}`).toISOString(),
  };
  try {
    await api('/api/bookings', { method: 'POST', body: JSON.stringify(payload) });
    toast('예약되었습니다.');
    $('#f-title').value = '';
    await Promise.all([loadTimeline(), loadMine()]);
  } catch (err) {
    $('#form-error').textContent = err.message;
  }
});

async function loadAll() {
  if (!state.user) return;
  $('#f-date').value = todayKey();
  await loadRooms();
  await Promise.all([loadTimeline(), loadMine()]);
}

renderAuth();
loadAll();
