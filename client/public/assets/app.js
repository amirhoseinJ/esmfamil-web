import {
  CATEGORIES,
  COMMON_EMOJIS,
  DEFAULT_SETTINGS,
  LETTER_POOL,
  MAX_PLAYERS_OPTIONS,
  ROUND_DURATION_OPTIONS,
  ROUND_OPTIONS,
  STATUS_LABELS,
  createEmptyAnswers,
  extractRoomCode,
  formatSecondsLabel,
  scoreLabel,
  toFaDigits,
} from '/shared/game.js';

const app = document.getElementById('app');
const toastRoot = document.getElementById('toast-root');
const rawApiOrigin = window.__ESMFAMIL_CONFIG__?.apiOrigin?.replace(/\/$/, '') || '';
const apiOrigin = rawApiOrigin || window.location.origin.replace(/\/$/, '');
const KEYS = { sessions: 'esmfamil:sessions', lastRoom: 'esmfamil:last-room' };
const LETTER_PICKER_ROLL_MS = 100;
const LETTER_PICKER_HOLD_MS = 1000;

const state = {
  routeRoomCode: routeCode(),
  session: null,
  roomMeta: null,
  snapshot: null,
  loading: true,
  createOpen: false,
  chatOpen: false,
  chatEmojiOpen: false,
  joinName: '',
  joinCodeOrUrl: '',
  chatDraft: '',
  selectedReviewPlayerId: null,
  reviewTabsScrollLeft: 0,
  selectedFinishedRoundIndex: null,
  createForm: { name: '', settings: { ...DEFAULT_SETTINGS } },
  localDraft: null,
  localDraftRoundIndex: null,
  eventSource: null,
  draftTimer: null,
  roundSync: null,
  timer: null,
  sound: null,
  countdownEndsAt: 0,
  countdownTimer: null,
  routeReq: 0,
  signature: '',
  composingKey: '',
  pendingRender: false,
};

function routeCode() {
  const part = location.pathname.replace(/^\/+|\/+$/g, '').split('/')[0] || '';
  return ['index.html', 'assets', 'shared', 'app-config.js'].includes(part) ? '' : extractRoomCode(part);
}
function h(v) { return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
function toast(text, type = 'info') { const n = document.createElement('div'); n.className = `toast ${type}`; n.textContent = text; toastRoot.appendChild(n); setTimeout(() => n.remove(), 3200); }
function sessions() { try { return JSON.parse(localStorage.getItem(KEYS.sessions) || '{}'); } catch { return {}; } }
function saveSessions(v) { localStorage.setItem(KEYS.sessions, JSON.stringify(v)); }
function persistSession(roomCode, session) { const all = sessions(); all[roomCode] = session; saveSessions(all); localStorage.setItem(KEYS.lastRoom, roomCode); }
function clearSession(roomCode) { const all = sessions(); delete all[roomCode]; saveSessions(all); if (localStorage.getItem(KEYS.lastRoom) === roomCode) localStorage.removeItem(KEYS.lastRoom); }
function viewer() { return state.snapshot?.players?.find((p) => p.id === state.session?.playerId) || null; }
function isAdmin() { return state.snapshot?.adminPlayerId === state.session?.playerId; }
function ranked(players = []) { return [...players].sort((a, b) => (b.score - a.score) || (a.joinedAt - b.joinedAt)); }
function roomLink(code) { return `${location.origin}/${code}`; }
function playerById(players = [], id) { return players.find((player) => player.id === id) || null; }
function activeLetterPickerId(s) {
  const selection = s?.letterSelection;
  if (!selection) return null;
  if (!selection.revealEndsAt || Date.now() >= selection.revealEndsAt) return selection.selectorPlayerId || null;
  const ids = (s.players || []).map((player) => player.id).filter(Boolean);
  if (!ids.length) return null;
  return ids[Math.floor(Date.now() / LETTER_PICKER_ROLL_MS) % ids.length] || null;
}
function secLeft() {
  if (state.snapshot?.pause?.active) return Math.max(0, Math.ceil((state.snapshot.pausedRemainingMs || 0) / 1000));
  return Math.max(0, Math.ceil(((state.snapshot?.roundEndsAt || 0) - Date.now()) / 1000));
}
function phaseFa(v) { return ({ lobby: 'لابی', letterPick: 'انتخاب حرف', round: 'راند', review: 'بازبینی', finished: 'پایان' }[v] || 'نامشخص'); }
function clock(ts) { try { return new Intl.DateTimeFormat('fa-IR', { hour: '2-digit', minute: '2-digit' }).format(new Date(ts)); } catch { return ''; } }

async function api(path, options = {}) {
  const res = await fetch(`${apiOrigin}${path}`, { ...options, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } });
  let data = {};
  try { data = await res.json(); } catch {}
  if (!res.ok) throw new Error(data.message || 'درخواست ناموفق بود.');
  return data;
}

async function copyText(value) {
  try { await navigator.clipboard.writeText(value); return true; } catch { return false; }
}

function soundOn() {
  if (!('AudioContext' in window || 'webkitAudioContext' in window)) return;
  if (!state.sound) state.sound = new (window.AudioContext || window.webkitAudioContext)();
  if (state.sound.state === 'suspended') state.sound.resume().catch(() => {});
}

function beep(freq, dur = 0.12, options = {}) {
  try {
    if (!state.sound) return;
    const { volume = 0.14, type = 'triangle' } = options;
    const o = state.sound.createOscillator();
    const overtone = state.sound.createOscillator();
    const g = state.sound.createGain();
    o.type = type;
    o.frequency.value = freq;
    overtone.type = 'sine';
    overtone.frequency.value = freq * 2;
    g.gain.value = 0.0001;
    o.connect(g);
    overtone.connect(g);
    g.connect(state.sound.destination);
    const now = state.sound.currentTime;
    g.gain.exponentialRampToValueAtTime(volume, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    o.start(now);
    overtone.start(now);
    o.stop(now + dur + 0.03);
    overtone.stop(now + dur + 0.03);
  } catch {}
}

function playCue(name) {
  if (!state.snapshot?.settings?.soundEnabled) return;
  soundOn();
  if (name === 'round') {
    beep(720, 0.16, { volume: 0.18 });
    setTimeout(() => beep(920, 0.18, { volume: 0.2 }), 120);
    return;
  }
  if (name === 'review') {
    beep(430, 0.16, { volume: 0.16, type: 'sawtooth' });
    setTimeout(() => beep(330, 0.18, { volume: 0.14, type: 'sawtooth' }), 110);
    return;
  }
  if (name === 'finished') {
    beep(620, 0.14, { volume: 0.16 });
    setTimeout(() => beep(880, 0.18, { volume: 0.2 }), 120);
    setTimeout(() => beep(1180, 0.2, { volume: 0.22 }), 260);
  }
}

function clearCountdown() {
  state.countdownEndsAt = 0;
  if (state.countdownTimer) {
    clearTimeout(state.countdownTimer);
    state.countdownTimer = null;
  }
}

function syncLocalDraftFromSnapshot(snapshot) {
  if (snapshot.phase !== 'round') {
    clearTimeout(state.draftTimer);
    state.localDraft = null;
    state.localDraftRoundIndex = null;
    return;
  }
  if (state.localDraftRoundIndex !== snapshot.currentRoundIndex) {
    state.localDraft = { ...(snapshot.myDraft || createEmptyAnswers()) };
    state.localDraftRoundIndex = snapshot.currentRoundIndex;
    snapshot.myDraft = state.localDraft;
    return;
  }
  if (!state.localDraft) {
    state.localDraft = { ...(snapshot.myDraft || createEmptyAnswers()) };
  }
  snapshot.myDraft = state.localDraft;
}

function roundMsLeft() {
  if (state.snapshot?.pause?.active) return Math.max(0, state.snapshot.pausedRemainingMs || 0);
  return Math.max(0, (state.snapshot?.roundEndsAt || 0) - Date.now());
}

function syncRoundState() {
  const sync = state.roundSync;
  if (!sync?.active) return false;
  const now = Date.now();
  const pastMin = now >= (sync.visibleUntil || 0);
  const pastMax = now >= (sync.forceHideAt || 0);
  const movedPastRound = !state.snapshot || state.snapshot.phase !== 'round' || state.snapshot.currentRoundIndex !== sync.roundIndex;
  if (pastMax || (movedPastRound && pastMin)) {
    state.roundSync = null;
    return false;
  }
  return true;
}

function resolveRoundSyncIfReady(snapshot) {
  if (!state.roundSync?.active) return;
  syncRoundState();
}

function roundCountdownLeft() {
  return Math.max(0, Math.ceil((state.countdownEndsAt - Date.now()) / 1000));
}

function startRoundCountdown() {
  clearCountdown();
  state.countdownEndsAt = Date.now() + 3000;
  if (state.snapshot?.settings?.soundEnabled) soundOn();
  [0, 1000, 2000].forEach((delay, index) => {
    setTimeout(() => {
      if (!state.countdownEndsAt) return;
      beep([520, 620, 760][index] || 760, 0.15, { volume: 0.18 });
      liveUpdate();
    }, delay);
  });
  state.countdownTimer = setTimeout(() => {
    clearCountdown();
    render();
  }, 3050);
}

function applySnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') {
    throw new Error('پاسخ وضعیت اتاق ناقص است.');
  }
  const prev = state.snapshot?.phase;
  const prevRoundIndex = state.snapshot?.currentRoundIndex;
  const wasPaused = !!state.snapshot?.pause?.active;
  syncLocalDraftFromSnapshot(snapshot);
  resolveRoundSyncIfReady(snapshot);
  state.snapshot = snapshot;
  if (!snapshot.review) state.selectedReviewPlayerId = null;
  else if (!snapshot.players.some((p) => p.id === state.selectedReviewPlayerId)) state.selectedReviewPlayerId = ranked(snapshot.players)[0]?.id || null;
  const enteredRound = snapshot.phase === 'round' && (prev !== 'round' || prevRoundIndex !== snapshot.currentRoundIndex);
  const resumedRound = wasPaused && snapshot.phase === 'round' && !snapshot.pause?.active;
  if (enteredRound || resumedRound) startRoundCountdown();
  else if (snapshot.phase !== 'round' && state.countdownEndsAt) clearCountdown();
  if (prev !== snapshot.phase) {
    if (snapshot.phase === 'round') playCue('round');
    if (snapshot.phase === 'review') playCue('review');
    if (snapshot.phase === 'finished') playCue('finished');
  }
}

function closeStream() { if (state.eventSource) { state.eventSource.close(); state.eventSource = null; } }

function connectStream() {
  closeStream();
  if (!state.session?.roomCode || !state.session?.token) return;
  const es = new EventSource(`${apiOrigin}/api/events?roomCode=${encodeURIComponent(state.session.roomCode)}&token=${encodeURIComponent(state.session.token)}`);
  es.addEventListener('room-state', (e) => { applySnapshot(JSON.parse(e.data)); render(); });
  ['room-kicked', 'room-closed', 'session-error'].forEach((name) => {
    es.addEventListener(name, (e) => {
      const msg = JSON.parse(e.data).message || 'اتصال به اتاق از دست رفت.';
      const code = state.session?.roomCode;
      if (code) clearSession(code);
      state.session = null; state.snapshot = null; state.roomMeta = { exists: false, reason: msg };
      closeStream(); goHome(true); render(); toast(msg, 'error');
    });
  });
  state.eventSource = es;
}

function goRoom(code, replace = false) { history[replace ? 'replaceState' : 'pushState']({}, '', `/${encodeURIComponent(code)}`); state.routeRoomCode = code; }
function goHome(replace = false) { history[replace ? 'replaceState' : 'pushState']({}, '', '/'); state.routeRoomCode = ''; }
function roomPath(code = state.routeRoomCode) { return code ? `/${encodeURIComponent(code)}` : '/'; }
function shouldBlockNavigation() { return !!(state.session && state.snapshot && state.snapshot.phase !== 'finished'); }
function confirmLeaveGame() { return !shouldBlockNavigation() || window.confirm('اگر خارج شوید، بازی فعلی قطع می‌شود. مطمئن هستید؟'); }

async function boot() {
  const code = state.routeRoomCode, req = ++state.routeReq;
  clearCountdown();
  state.loading = true; state.snapshot = null; state.roomMeta = null; state.session = null; state.chatOpen = false; state.chatEmojiOpen = false; closeStream(); render();
  if (!code) { state.loading = false; render(); return; }
  const saved = sessions()[code];
  if (saved?.token) {
    try {
      const roomState = await api(`/api/rooms/${encodeURIComponent(code)}/state?token=${encodeURIComponent(saved.token)}`, { method: 'GET' });
      if (req !== state.routeReq) return;
      state.session = { roomCode: code, token: saved.token, playerId: roomState.playerId };
      persistSession(code, state.session); applySnapshot(roomState.snapshot); connectStream(); state.loading = false; render(); return;
    } catch { clearSession(code); }
  }
  try { state.roomMeta = await api(`/api/rooms/${encodeURIComponent(code)}`, { method: 'GET' }); }
  catch (e) { state.roomMeta = { exists: false, reason: e instanceof Error ? e.message : 'اتاق پیدا نشد.' }; }
  if (req !== state.routeReq) return;
  state.loading = false; render();
}

async function roomAction(type, payload) {
  if (!state.session) return;
  await api('/api/actions', { method: 'POST', body: JSON.stringify({ roomCode: state.session.roomCode, token: state.session.token, type, payload }) });
}

function queueDraftSync() {
  clearTimeout(state.draftTimer);
  state.draftTimer = setTimeout(() => {
    if (!state.snapshot || state.snapshot.phase !== 'round' || viewer()?.isAI) return;
    const draft = { ...(state.localDraft || state.snapshot.myDraft || createEmptyAnswers()) };
    roomAction('draft', { draft }).catch(() => {});
  }, 300);
}

async function finalizeRoundDraft(options = {}) {
  const { stop = false } = options;
  if (!state.snapshot || state.snapshot.phase !== 'round' || viewer()?.isAI) {
    if (stop) await roomAction('stop', {});
    return;
  }

  const roundIndex = state.snapshot.currentRoundIndex;
  const draft = { ...(state.localDraft || state.snapshot.myDraft || createEmptyAnswers()) };
  if (state.roundSync?.active && state.roundSync.roundIndex === roundIndex && state.roundSync.promise) {
    if (stop) await roomAction('stop', { draft });
    await state.roundSync.promise;
    return;
  }
  const minDelay = new Promise((resolve) => setTimeout(resolve, 1000));

  state.roundSync = {
    active: true,
    roundIndex,
    visibleUntil: Date.now() + 1000,
    forceHideAt: Date.now() + 5000,
    promise: null,
  };
  render();

  const performAction = stop
    ? roomAction('stop', { draft }).catch(() => {})
    : roomAction('draft', { draft }).catch(() => {});

  state.roundSync.promise = Promise.all([minDelay, performAction]).finally(() => {
    if (!syncRoundState()) render();
  });

  await state.roundSync.promise;
}

async function createRoom() {
  const payload = await api('/api/rooms', { method: 'POST', body: JSON.stringify({ name: state.createForm.name, settings: state.createForm.settings }) });
  state.session = { roomCode: payload.roomCode, token: payload.token, playerId: payload.playerId };
  persistSession(payload.roomCode, state.session); state.createOpen = false; state.createForm = { name: '', settings: { ...DEFAULT_SETTINGS } };
  goRoom(payload.roomCode, true); state.loading = true; render();
  const roomState = await api(`/api/rooms/${encodeURIComponent(payload.roomCode)}/state?token=${encodeURIComponent(payload.token)}`, { method: 'GET' });
  if (!roomState?.snapshot) throw new Error('پاسخ وضعیت اتاق ناقص است.');
  applySnapshot(roomState.snapshot); state.loading = false; connectStream(); render(); toast('اتاق ساخته شد.', 'success');
}

async function joinRoom(codeOrUrl, name) {
  const roomCode = extractRoomCode(codeOrUrl || state.routeRoomCode || ''); if (!roomCode) throw new Error('کد اتاق معتبر نیست.');
  const payload = await api('/api/rooms/join', { method: 'POST', body: JSON.stringify({ roomCodeOrUrl: roomCode, name }) });
  state.session = { roomCode: payload.roomCode, token: payload.token, playerId: payload.playerId };
  persistSession(payload.roomCode, state.session); goRoom(payload.roomCode, true); state.loading = true; render();
  const roomState = await api(`/api/rooms/${encodeURIComponent(payload.roomCode)}/state?token=${encodeURIComponent(payload.token)}`, { method: 'GET' });
  if (!roomState?.snapshot) throw new Error('پاسخ وضعیت اتاق ناقص است.');
  applySnapshot(roomState.snapshot); state.loading = false; connectStream(); render(); toast('به اتاق پیوستید.', 'success');
}

async function sendChat() { const text = state.chatDraft.trim(); if (!text) return; await roomAction('chat', { text }); state.chatDraft = ''; render(); }
async function sendEmoji(emoji) { if (!emoji) return; await roomAction('chat', { text: emoji }); state.chatEmojiOpen = false; render(); }

function homeView() {
  const recent = localStorage.getItem(KEYS.lastRoom) || '';
  return `<main class="shell shell-home">
    <section class="hero panel">
      <div><span class="eyebrow">Persian Party Game</span><h1>اسم فامیل آنلاین</h1><p>تجربه‌ ای روان و بهینه برای بازی گروهی با پشتیبانی کامل از موبایل و دسکتاپ.</p></div>
      <div class="metrics">
        <article><strong>چندحالته</strong><span>چندنفره خصوصی و تک‌نفره با AI</span></article>
        <article><strong>بازبینی مدیر</strong><span>اعتبارسنجی شفاف هر خانه</span></article>
        <article><strong>نشست پایدار</strong><span>بازگشت به اتاق با ذخیره محلی</span></article>
      </div>
    </section>
    <section class="home-grid">
      <article class="panel card"><div class="head"><h2>پیوستن به اتاق</h2><p>کد یا لینک اتاق را وارد کنید.</p></div>
        <form class="stack" data-form="join-home">
          <input class="input" name="roomCodeOrUrl" value="${h(state.joinCodeOrUrl)}" placeholder="کد یا لینک اتاق" autocomplete="off" />
          <input class="input" name="name" value="${h(state.joinName)}" placeholder="نام شما" autocomplete="off" />
          <button class="btn" type="submit">ورود به اتاق</button>
        </form>
      </article>
      <article class="panel card warm"><div class="head"><h2>ساخت اتاق جدید</h2><p>یک لابی خصوصی با تنظیمات دلخواه بسازید.</p></div>
        <button class="btn alt" type="button" data-action="open-create">ساخت لابی</button>
        ${recent ? `<button class="ghost" type="button" data-action="resume-room" data-room-code="${h(recent)}">بازگشت به اتاق اخیر</button>` : ''}
      </article>
    </section></main>`;
}

function joinView() {
  if (state.loading) return `<main class="shell solo"><section class="panel empty"><h2>در حال بارگذاری اتاق</h2><p>کمی صبر کنید.</p></section></main>`;
  const m = state.roomMeta;
  return `<main class="shell solo"><section class="panel join-card">
    <div class="head"><span class="eyebrow">Room Preview</span><h2>${m?.exists ? `اتاق ${h(state.routeRoomCode)}` : 'اتاق در دسترس نیست'}</h2><p>${h(m?.reason || '')}</p></div>
    ${m?.exists ? `<div class="meta"><div><span>فاز</span><strong>${phaseFa(m.phase)}</strong></div><div><span>ظرفیت</span><strong>${toFaDigits(m.playerCount || 0)} / ${toFaDigits(m.maxPlayers || 0)}</strong></div></div>` : ''}
    ${m?.joinable ? `<form class="stack" data-form="join-room"><input class="input" name="name" value="${h(state.joinName)}" placeholder="نام شما" autocomplete="off" /><button class="btn" type="submit">پیوستن</button></form>` : `<button class="ghost" type="button" data-action="go-home">بازگشت</button>`}
  </section></main>`;
}

function playersView(s) {
  const lead = ranked(s.players)[0]?.id;
  return `<section class="players">${s.players.map((p, i) => `<article class="panel player ${p.id === state.session?.playerId ? 'me' : ''}">
    <div class="avatar tone-${(p.colorIndex || i) % 6}">${h(p.avatarLetter || '?')}</div>
    <div><div class="row"><strong>${h(p.name)}</strong>${lead === p.id ? '<span class="pill gold">صدر</span>' : ''}</div>
    <div class="row muted">${p.isAdmin ? '<span class="pill">مدیر</span>' : ''}<span class="pill">${p.isAI ? 'AI' : p.connected ? (p.submitted ? 'ثبت شد' : 'فعال') : 'آفلاین'}</span><span class="pill">${scoreLabel(p.score || 0)}</span></div></div>
  </article>`).join('')}</section>`;
}

function sideView(s) {
  return `<aside class="sidebar">
    <section class="panel side"><h3>وضعیت</h3><div class="meta"><div><span>فاز</span><strong>${phaseFa(s.phase)}</strong></div><div><span>حرف</span><strong>${h(s.currentLetter || '—')}</strong></div><div><span>بازیکن</span><strong>${toFaDigits(s.players.length)}</strong></div><div><span>چت</span><strong>${s.settings.chatEnabled ? 'فعال' : 'خاموش'}</strong></div></div></section>
    <section class="panel side"><h3>جدول امتیاز</h3><div class="list">${ranked(s.players).map((p, i) => `<div class="list-row"><span>${toFaDigits(i + 1)}. ${h(p.name)}</span><strong>${toFaDigits(p.score || 0)}</strong></div>`).join('')}</div></section>
    <section class="panel side"><h3>تنظیمات</h3><div class="list">
      <div class="list-row"><span>راندها</span><strong>${toFaDigits(s.settings.roundsCount)}</strong></div>
      <div class="list-row"><span>زمان راند</span><strong>${toFaDigits(s.settings.roundDurationSec)} ثانیه</strong></div>
      <div class="list-row"><span>بازیکن</span><strong>${toFaDigits(s.settings.maxPlayers)}</strong></div>
      <div class="list-row"><span>انتخاب حرف</span><strong>${s.settings.manualLetterChoice ? 'دستی' : 'تصادفی'}</strong></div>
      <div class="list-row"><span>AI</span><strong>${s.settings.aiMode ? 'روشن' : 'خاموش'}</strong></div>
    </div></section>
  </aside>`;
}

function lobbyView(s) {
  return `<section class="stage two">
    <article class="panel card"><div class="head"><span class="eyebrow">Lobby</span><h2>اتاق آماده است</h2><p>بازیکنان را جمع کنید و وقتی همه آماده بودند بازی را شروع کنید.</p></div>
      <div class="row wrap">${isAdmin() ? `<button class="btn alt" type="button" data-action="start-game" ${s.canStart ? '' : 'disabled'}>شروع بازی</button>` : '<div class="notice">در انتظار شروع بازی توسط مدیر</div>'}<button class="ghost" type="button" data-action="copy-link">کپی لینک دعوت</button></div>
    </article>
    <article class="panel card"><div class="head"><h2>بازیکنان</h2><p>فهرست فعلی اتاق</p></div>
      <div class="list">${s.players.map((p) => `<div class="lobby-row"><div><strong>${h(p.name)}</strong><div class="muted">${p.isAdmin ? 'مدیر اتاق' : p.isAI ? 'بازیکن هوشمند' : 'بازیکن انسانی'}</div></div><div class="row wrap"><span class="pill">${p.connected ? 'آنلاین' : 'آفلاین'}</span>${isAdmin() && !p.isAdmin && !p.isAI ? `<button class="ghost small" type="button" data-action="kick-player" data-player-id="${p.id}">حذف</button>` : ''}</div></div>`).join('')}</div>
    </article></section>`;
}

function roundView(s) {
  const d = state.localDraftRoundIndex === s.currentRoundIndex ? (state.localDraft || s.myDraft || createEmptyAnswers()) : (s.myDraft || createEmptyAnswers()), disabled = !!viewer()?.isAI || syncRoundState();
  return `<section class="round-head panel"><div class="letter">${h(s.currentLetter || '?')}</div><div><span class="eyebrow">Round ${toFaDigits(s.currentRoundIndex)}</span><h2>همه پاسخ‌ها باید با «${h(s.currentLetter || '')}» شروع شوند</h2><p data-live-timer>${formatSecondsLabel(secLeft())}</p></div><div class="tools"><div class="progress" data-live-progress style="--progress:0%;"></div>${s.stopRequestedBy ? `<div class="notice">استپ ثبت شده است.</div>` : ''}<button class="btn" type="button" data-action="stop-round" ${disabled ? 'disabled' : ''}>استپ</button></div></section>
    <section class="answers">${CATEGORIES.map((c) => `<label class="panel answer"><div class="row space"><strong>${c.label}</strong><span class="pill">حرف ${h(s.currentLetter || '')}</span></div><input class="input large" data-field-input="${c.key}" value="${h(d[c.key] || '')}" placeholder="${c.label} با ${h(s.currentLetter || '')}" autocomplete="off" ${disabled ? 'disabled' : ''} /></label>`).join('')}</section>`;
}

function letterPickView(s) {
  const selection = s.letterSelection || { availableLetters: [], selectorPlayerId: null, selectedLetter: null, revealEndsAt: 0, upcomingPickerIds: [] };
  const viewerId = state.session?.playerId;
  const revealPending = !!selection.revealEndsAt && Date.now() < selection.revealEndsAt;
  const activePickerId = activeLetterPickerId(s);
  const selector = playerById(s.players, selection.selectorPlayerId);
  const canChoose = !revealPending && viewerId === selection.selectorPlayerId && !selection.selectedLetter;
  const availableLetters = new Set(selection.availableLetters || []);
  const upcomingPickers = (selection.upcomingPickerIds || [])
    .map((id, index) => ({ player: playerById(s.players, id), index }))
    .filter((item) => item.player);
  return `<section class="stage two">
    <article class="panel card">
      <div class="head"><span class="eyebrow">Next Round</span><h2 data-picker-heading>${revealPending ? 'در حال انتخاب تصادفی بازیکن شروع‌کننده' : `نوبت ${h(selector?.name || 'بازیکن')} است`}</h2><p data-picker-note>${revealPending ? 'بازیکن انتخاب‌کننده حرف راند اول به‌صورت تصادفی تعیین می‌شود.' : selection.selectedLetter ? `حرف انتخاب‌شده «${h(selection.selectedLetter)}» است.` : canChoose ? 'حرف راند را انتخاب کنید.' : `${h(selector?.name || 'بازیکن')} در حال انتخاب حرف این راند است.`}</p></div>
      <div class="seg">${LETTER_POOL.map((letter) => {
        const isAvailable = availableLetters.has(letter);
        const isSelected = selection.selectedLetter === letter;
        const disabled = !canChoose || !isAvailable;
        const stateClass = isSelected ? 'active' : !isAvailable ? 'spent' : '';
        return `<button class="seg-btn ${stateClass}" type="button" data-action="choose-letter" data-letter="${h(letter)}" ${disabled ? 'disabled' : ''}>${h(letter)}</button>`;
      }).join('')}</div>
      <div class="notice" data-picker-status>${canChoose ? 'فقط همین راند را شما انتخاب می‌کنید. راند بعدی نوبت بازیکن بعدی است.' : revealPending ? 'پس از پایان انیمیشن، انتخاب‌کننده مشخص می‌شود.' : selection.selectedLetter ? `حرف این راند: ${h(selection.selectedLetter)}` : `منتظر انتخاب ${h(selector?.name || 'بازیکن')} بمانید.`}</div>
      <div class="queue">${upcomingPickers.map(({ player, index }) => `<span class="pill ${index === 0 ? 'gold' : ''}">${index === 0 ? 'این راند' : `بعدی ${toFaDigits(index)}`} · ${h(player.name)}</span>`).join('')}</div>
    </article>
    <article class="panel card"><div class="head"><h2>وضعیت بازیکنان</h2><p>ترتیب انتخاب حرف بین بازیکنان می‌چرخد و فقط نوبت فعلی فعال است.</p></div>
      <div class="list">${s.players.map((p) => {
        const isMe = p.id === viewerId;
        const isSelector = p.id === selection.selectorPlayerId;
        const isAnimated = p.id === activePickerId;
        return `<div class="lobby-row ${isAnimated ? 'picker-active picker-roulette' : ''}" data-picker-card="${p.id}"><div><strong>${h(p.name)}${isMe ? ' (شما)' : ''}</strong><div class="muted">${p.isAI ? 'بازیکن هوشمند' : 'بازیکن انسانی'}</div></div><div class="row wrap"><span class="pill">${selection.selectedLetter && isSelector ? `حرف ${h(selection.selectedLetter)}` : isSelector ? (revealPending ? 'در قرعه‌کشی' : 'نوبت انتخاب') : 'منتظر نوبت'}</span></div></div>`;
      }).join('')}</div>
    </article></section>`;
}

function reviewView(s) {
  const selectedId = s.players.some((p) => p.id === state.selectedReviewPlayerId) ? state.selectedReviewPlayerId : ranked(s.players)[0]?.id;
  const review = s.review?.byPlayer?.[selectedId];
  const reviewTabsClass = s.players.length > 2 ? 'tabs-wrap crowded' : 'tabs-wrap';
  return `<section class="review-head panel"><div class="head"><span class="eyebrow">Review</span><h2>بازبینی راند ${toFaDigits(s.review.roundIndex)}</h2><p>حرف این راند «${h(s.review.letter)}» بود. انتخاب‌کننده: ${h(s.review.pickerPlayerName || 'نامشخص')}</p></div><div class="row wrap"><span class="score">${scoreLabel(review?.roundScore || 0)}</span>${isAdmin() ? '<button class="btn alt" type="button" data-action="confirm-review">تأیید و ادامه</button>' : '<div class="notice">در انتظار تأیید مدیر</div>'}</div></section>
    <section class="${reviewTabsClass}"><div class="tabs" data-review-tabs>${ranked(s.players).map((p) => `<button class="tab ${p.id === selectedId ? 'active' : ''}" type="button" data-action="select-review-player" data-player-id="${p.id}"><strong class="tab-name">${h(p.name)}</strong><span class="tab-score">${scoreLabel(s.review.byPlayer[p.id]?.roundScore || 0)}</span></button>`).join('')}</div></section>
    <section class="answers">${CATEGORIES.map((c) => { const f = review.fields[c.key], mode = f.overrideMode || 'auto'; return `<article class="panel answer"><div class="row space"><strong>${c.label}</strong><span class="pill state-${f.status}">${STATUS_LABELS[f.status]} · ${toFaDigits(f.points)}</span></div><div class="value">${f.rawValue ? h(f.rawValue) : '—'}</div><div class="facts">${f.validationSource === 'dictionary' ? 'فرهنگ واژگان' : f.validationSource === 'override' ? 'تصمیم مدیر' : f.validationSource === 'empty' ? 'بدون پاسخ' : 'بدون تطبیق'} · ${f.letterMatch ? 'حرف درست' : 'حرف نادرست'}</div>${isAdmin() ? `<div class="row wrap"><button class="ghost small review-mode review-mode-auto ${mode === 'auto' ? 'active' : ''}" type="button" data-action="override-field" data-player-id="${review.playerId}" data-category="${c.key}" data-mode="auto">خودکار</button><button class="ghost small review-mode review-mode-valid ${mode === 'forceValid' ? 'active' : ''}" type="button" data-action="override-field" data-player-id="${review.playerId}" data-category="${c.key}" data-mode="forceValid">تأیید</button><button class="ghost small review-mode review-mode-invalid ${mode === 'forceInvalid' ? 'active' : ''}" type="button" data-action="override-field" data-player-id="${review.playerId}" data-category="${c.key}" data-mode="forceInvalid">رد</button></div>` : ''}</article>`; }).join('')}</section>`;
}

function doneView(s) {
  return `<section class="stage two"><article class="panel card"><div class="head"><span class="eyebrow">Final Table</span><h2>بازی به پایان رسید</h2><p>جدول نهایی و خلاصه راندها در اینجا دیده می‌شود.</p></div><div class="list">${ranked(s.players).map((p, i) => `<div class="lobby-row"><div><strong>${toFaDigits(i + 1)}. ${h(p.name)}</strong><div class="muted">${p.isAI ? 'بازیکن هوشمند' : 'بازیکن انسانی'}</div></div><span class="score">${scoreLabel(p.score || 0)}</span></div>`).join('')}</div></article>
  <article class="panel card"><div class="head"><h2>خلاصه راندها</h2><p>برای دیدن جزئیات هر راند، آن را باز کنید.</p></div><div class="list">${s.roundHistory.map((r) => `<div class="history"><div class="row space"><strong>راند ${toFaDigits(r.roundIndex)}</strong><span class="pill">حرف ${h(r.letter)}</span></div><div class="row wrap"><span class="pill">انتخاب‌کننده ${h(r.pickerPlayerName || 'نامشخص')}</span>${Object.entries(r.scores).map(([id, score]) => `<span class="pill">${h(s.players.find((p) => p.id === id)?.name || 'بازیکن')} · ${toFaDigits(score)}</span>`).join('')}</div><div class="row end"><button class="ghost small" type="button" data-action="open-finished-round" data-round-index="${r.roundIndex}">جزئیات راند</button></div></div>`).join('')}</div></article></section>`;
}

function finishedRoundOverlayView(s) {
  if (s.phase !== 'finished' || !state.selectedFinishedRoundIndex) return '';
  const round = s.roundHistory.find((item) => item.roundIndex === state.selectedFinishedRoundIndex);
  if (!round) return '';
  const reviews = round.details
    ? Object.values(round.details).sort((a, b) => (b.roundScore - a.roundScore) || String(a.playerId).localeCompare(String(b.playerId)))
    : [];
  return `<div class="overlay" data-overlay="finished-round"><section class="panel modal round-details-modal">
    <div class="head row space"><div><span class="eyebrow">Round Details</span><h2>جزئیات راند ${toFaDigits(round.roundIndex)}</h2><p>حرف این راند «${h(round.letter)}» بود. انتخاب‌کننده: ${h(round.pickerPlayerName || 'نامشخص')}</p></div><button class="ghost" type="button" data-action="close-finished-round">بستن</button></div>
    <div class="round-details-list">${reviews.length ? reviews.map((review) => {
      const player = s.players.find((item) => item.id === review.playerId);
      return `<article class="panel round-detail-card"><div class="row space"><strong>${h(player?.name || 'بازیکن')}</strong><span class="score">${scoreLabel(review.roundScore || 0)}</span></div>
        <div class="round-field-list">${CATEGORIES.map((category) => {
          const field = review.fields?.[category.key];
          return `<div class="round-field-row"><div class="row space"><strong>${category.label}</strong><span class="pill state-${field?.status || 'empty'}">${STATUS_LABELS[field?.status || 'empty']} · ${toFaDigits(field?.points || 0)}</span></div><div class="value small">${field?.rawValue ? h(field.rawValue) : '—'}</div><div class="facts">${field?.validationSource === 'dictionary' ? 'فرهنگ واژگان' : field?.validationSource === 'override' ? 'تصمیم مدیر' : field?.validationSource === 'empty' ? 'بدون پاسخ' : 'بدون تطبیق'} · ${field?.letterMatch ? 'حرف درست' : 'حرف نادرست'}</div></div>`;
        }).join('')}</div></article>`;
    }).join('') : `<article class="panel round-detail-card"><div class="head"><h2>جزئیات کامل در دسترس نیست</h2><p>برای این راند فقط امتیازهای ثبت‌شده موجود است.</p></div><div class="row wrap">${Object.entries(round.scores || {}).map(([id, score]) => `<span class="pill">${h(s.players.find((p) => p.id === id)?.name || 'بازیکن')} · ${toFaDigits(score)}</span>`).join('')}</div></article>`}</div>
  </section></div>`;
}

function stageView(s) { return s.phase === 'lobby' ? lobbyView(s) : s.phase === 'letterPick' ? letterPickView(s) : s.phase === 'round' ? roundView(s) : s.phase === 'review' ? reviewView(s) : doneView(s); }

function chatFab(s) {
  if (!s.settings.chatEnabled) return '';
  const last = [...(s.chatMessages || [])].reverse().find((m) => !m.isSystem) || s.chatMessages?.at(-1);
  const quick = COMMON_EMOJIS.slice(0, 8);
  return `<div class="chat-fab-wrap">
    ${state.chatEmojiOpen ? `<div class="emoji-fab-panel panel">${quick.map((e) => `<button class="emoji quick" type="button" data-action="send-emoji" data-emoji="${h(e)}" aria-label="Send ${h(e)}">${e}</button>`).join('')}</div>` : ''}
    <div class="chat-fab">
      <button class="chat-fab-btn secondary ${state.chatEmojiOpen ? 'active' : ''}" type="button" data-action="toggle-chat-emojis" aria-label="Emoji options">☺</button>
      <button class="chat-fab-btn primary" type="button" data-action="open-chat" aria-label="Open chat">
        <span class="chat-fab-icon">💬</span>
        <span class="chat-fab-text"><span>چت</span><strong>${h(last ? last.text : 'پیامی نیست')}</strong></span>
      </button>
    </div>
  </div>`;
}

function stopFab(s) {
  if (s.phase !== 'round') return '';
  const disabled = !!viewer()?.isAI || !!s.pause?.active;
  return `<div class="stop-fab-wrap">
    <button class="stop-fab-btn" type="button" data-action="stop-round" ${disabled ? 'disabled' : ''} aria-label="Stop round">استپ!</button>
  </div>`;
}

function pauseFab(s) {
  if (s.phase !== 'round') return '';
  const disabled = !!viewer()?.isAI || !!s.pause?.active;
  return `<div class="pause-fab-wrap">
    <button class="pause-fab-btn" type="button" data-action="pause-round" ${disabled ? 'disabled' : ''} aria-label="Pause game">وقفه</button>
  </div>`;
}

function bottomControls(s) {
  if (s.phase !== 'round' && !s.settings.chatEnabled) return '';
  const controlsClass = s.phase === 'round' ? 'bottom-controls round-controls' : 'bottom-controls chat-only';
  return `<div class="${controlsClass}">
    <div class="bottom-controls-left">${chatFab(s)}</div>
    ${s.phase === 'round' ? `<div class="bottom-controls-center">${pauseFab(s)}</div>
    <div class="bottom-controls-right">${stopFab(s)}</div>` : ''}
  </div>`;
}

function countdownView() {
  if (!state.countdownEndsAt || !state.snapshot || state.snapshot.phase !== 'round') return '';
  const left = roundCountdownLeft();
  if (!left) return '';
  return `<div class="countdown-overlay" aria-live="assertive" aria-label="Round countdown">
    <div class="countdown-card">
      <div class="countdown-letter">حرف ${h(state.snapshot.currentLetter || '?')}</div>
      <div class="countdown-num" data-round-countdown>${toFaDigits(left)}</div>
      <div class="countdown-text">آماده شو</div>
    </div>
  </div>`;
}

function firstRoundPickerOverlayView(s) {
  const selection = s.letterSelection;
  if (s.phase !== 'letterPick' || !selection) return '';
  const revealPending = !!selection.revealEndsAt && Date.now() < selection.revealEndsAt;
  if (!revealPending || selection.roundIndex !== 1) return '';
  const activePickerId = activeLetterPickerId(s);
  const crowdedClass = s.players.length > 2 ? ' crowded' : '';
  return `<div class="picker-overlay" aria-live="assertive" aria-label="Random player selection">
    <div class="picker-overlay-card${crowdedClass}">
      <div class="picker-overlay-eyebrow">First Round</div>
      <h2 class="picker-overlay-title">در حال انتخاب تصادفی بازیکن شروع‌کننده</h2>
      <p class="picker-overlay-text">تا چند لحظه دیگر بازیکنی که حرف راند اول را انتخاب می‌کند مشخص می‌شود.</p>
      <div class="picker-overlay-list">
        ${s.players.map((player) => `<article class="picker-overlay-player ${player.id === activePickerId ? 'active' : ''}" data-player-id="${player.id}">
          <div class="picker-overlay-avatar tone-${player.colorIndex % 6}">${h(player.avatarLetter || '?')}</div>
          <strong>${h(player.name)}</strong>
          <span>${player.isAI ? 'بازیکن هوشمند' : 'بازیکن انسانی'}</span>
        </article>`).join('')}
      </div>
    </div>
  </div>`;
}

function pauseOverlayView(s) {
  if (!s.pause?.active) return '';
  return `<div class="pause-overlay" aria-live="assertive" aria-label="Game paused">
    <div class="pause-card">
      <div class="pause-title">بازی در وقفه است</div>
      <div class="pause-text">توسط ${h(s.pause.byPlayerName || 'بازیکن')} متوقف شده است.</div>
      ${s.pause.canResume ? '<button class="btn alt pause-resume-btn" type="button" data-action="resume-round">ادامه بازی</button>' : '<div class="notice pause-wait">فقط بازیکنی که بازی را متوقف کرده می‌تواند ادامه دهد.</div>'}
    </div>
  </div>`;
}

function roundSyncOverlayView() {
  if (!syncRoundState()) return '';
  return `<div class="round-sync-overlay" aria-live="assertive" aria-label="Syncing answers">
    <div class="round-sync-card">
      <div class="round-sync-title">صبر کنید...</div>
      <div class="round-sync-text">در حال ثبت پاسخ‌های نهایی و هماهنگ‌سازی با بقیه بازیکن‌ها.</div>
    </div>
  </div>`;
}

function chatView(s) {
  if (!state.chatOpen || !s.settings.chatEnabled) return '';
  return `<div class="overlay" data-overlay="chat"><section class="panel modal chat">
    <div class="head row space"><div><h2>چت اتاق</h2><p>پیام‌ها در همه مراحل بازی در دسترس هستند.</p></div><button class="ghost" type="button" data-action="close-chat">بستن</button></div>
    <div class="chat-list">${(s.chatMessages || []).map((m) => `<article class="bubble ${m.playerId === state.session?.playerId ? 'me' : ''} ${m.isSystem ? 'sys' : ''}"><strong>${h(m.playerName)}</strong><p>${h(m.text)}</p><span>${clock(m.createdAt)}</span></article>`).join('') || '<div class="muted">پیامی ثبت نشده است.</div>'}</div>
    <div class="row"><input class="input" name="chatText" value="${h(state.chatDraft)}" placeholder="پیام..." autocomplete="off" /><button class="btn" type="button" data-action="send-chat">ارسال</button></div>
    <div class="row wrap emojis">${COMMON_EMOJIS.map((e) => `<button class="emoji" type="button" data-action="append-emoji" data-emoji="${h(e)}">${e}</button>`).join('')}</div>
  </section></div>`;
}

function createView() {
  if (!state.createOpen) return '';
  const s = state.createForm.settings;
  const seg = (values, current, action) => `<div class="seg">${values.map((v) => `<button class="seg-btn ${current === v ? 'active' : ''}" type="button" data-action="${action}" data-value="${v}">${toFaDigits(v)}</button>`).join('')}</div>`;
  return `<div class="overlay" data-overlay="create"><section class="panel modal">
    <div class="head row space"><div><span class="eyebrow">Create Room</span><h2>طراحی اتاق جدید</h2><p>تنظیمات بازی را انتخاب کنید.</p></div><button class="ghost" type="button" data-action="close-create">بستن</button></div>
    <div class="modal-grid">
      <div class="field"><label>نام میزبان</label><input class="input" name="createName" value="${h(state.createForm.name)}" placeholder="نام شما" autocomplete="off" /></div>
      <div class="opt"><label>تعداد راند</label>${seg(ROUND_OPTIONS, s.roundsCount, 'set-rounds')}</div>
      <div class="opt"><label>زمان هر راند</label>${seg(ROUND_DURATION_OPTIONS, s.roundDurationSec, 'set-duration')}</div>
      <div class="opt"><label>حداکثر بازیکن</label>${seg(MAX_PLAYERS_OPTIONS, s.maxPlayers, 'set-players')}</div>
      <div class="opt"><label>قابلیت‌ها</label><div class="toggles">${[['manualLetterChoice', 'انتخاب دستی حرف'], ['chatEnabled', 'چت زنده'], ['aiMode', 'AI محلی'], ['soundEnabled', 'صدای رابط']].map(([k, label]) => `<button class="toggle ${s[k] ? 'active' : ''}" type="button" data-action="toggle-setting" data-key="${k}"><span>${label}</span><strong>${s[k] ? 'روشن' : 'خاموش'}</strong></button>`).join('')}</div></div>
    </div>
    <div class="row end"><button class="ghost" type="button" data-action="close-create">انصراف</button><button class="btn alt" type="button" data-action="create-room">ساخت اتاق</button></div>
  </section></div>`;
}

function roomView(s) {
  return `<main class="shell room-shell">
    <header class="panel top"><div><span class="eyebrow">Room ${h(s.roomCode)}</span><p>${phaseFa(s.phase)} · راند ${toFaDigits(Math.max(s.currentRoundIndex || 1, 1))} از ${toFaDigits(s.totalRounds || 0)} ${s.currentLetter ? `· حرف ${h(s.currentLetter)}` : ''}</p></div>
      <div class="row wrap"><span class="pill">بازیکن: ${h(viewer()?.name || 'مهمان')}</span><span class="pill">${scoreLabel(viewer()?.score || 0)}</span><button class="ghost" type="button" data-action="copy-link">کپی لینک</button><button class="ghost" type="button" data-action="go-home">خانه</button></div></header>
    ${playersView(s)}<section class="layout"><div class="main">${stageView(s)}</div>${sideView(s)}</section>${bottomControls(s)}</main>${firstRoundPickerOverlayView(s)}${countdownView()}${pauseOverlayView(s)}${roundSyncOverlayView()}${chatView(s)}${finishedRoundOverlayView(s)}`;
}

function liveUpdate() {
  const hadRoundSync = !!state.roundSync?.active;
  const roundSyncActive = syncRoundState();
  if (hadRoundSync && !roundSyncActive) return render();
  const t = document.querySelector('[data-live-timer]'); if (t) t.textContent = formatSecondsLabel(secLeft());
  if (state.snapshot?.phase === 'round' && !state.snapshot?.pause?.active && !viewer()?.isAI && !roundSyncActive && roundMsLeft() <= 250) {
    finalizeRoundDraft().catch(() => {});
  }
  if (state.snapshot?.phase === 'letterPick' && state.snapshot.letterSelection) {
    const selection = state.snapshot.letterSelection;
    const now = Date.now();
    const revealEndsAt = selection.revealEndsAt || 0;
    const revealPending = revealEndsAt && now < revealEndsAt;
    const revealHoldActive = revealEndsAt && now >= revealEndsAt && now < revealEndsAt + LETTER_PICKER_HOLD_MS;
    const showOverlay = revealPending || revealHoldActive;
    const activePickerId = showOverlay && !revealPending ? selection.selectorPlayerId : activeLetterPickerId(state.snapshot);
    const selector = state.snapshot.players.find((player) => player.id === selection.selectorPlayerId);
    document.querySelectorAll('[data-picker-card]').forEach((node) => {
      node.classList.toggle('picker-active', node.getAttribute('data-picker-card') === activePickerId);
      node.classList.toggle('picker-roulette', revealPending);
    });
    document.querySelectorAll('.picker-overlay-player').forEach((node) => {
      const playerId = node.getAttribute('data-player-id');
      node.classList.toggle('active', playerId === activePickerId);
    });
    const overlay = document.querySelector('.picker-overlay');
    if (overlay && !showOverlay) overlay.remove();
    const heading = document.querySelector('[data-picker-heading]');
    if (heading) heading.textContent = revealPending ? 'در حال انتخاب تصادفی بازیکن شروع‌کننده' : `نوبت ${selector?.name || 'بازیکن'} است`;
    const note = document.querySelector('[data-picker-note]');
    if (note) note.textContent = revealPending
      ? 'بازیکن انتخاب‌کننده حرف راند اول به‌صورت تصادفی تعیین می‌شود.'
      : selection.selectedLetter
        ? `حرف انتخاب‌شده «${selection.selectedLetter}» است.`
        : (state.session?.playerId === selection.selectorPlayerId ? 'حرف راند را انتخاب کنید.' : `${selector?.name || 'بازیکن'} در حال انتخاب حرف این راند است.`);
    const canChoose = !revealPending && state.session?.playerId === selection.selectorPlayerId && !selection.selectedLetter;
    const status = document.querySelector('[data-picker-status]');
    if (status) status.textContent = canChoose
      ? 'فقط همین راند را شما انتخاب می‌کنید. راند بعدی نوبت بازیکن بعدی است.'
      : revealPending
        ? 'پس از پایان انیمیشن، انتخاب‌کننده مشخص می‌شود.'
        : selection.selectedLetter
          ? `حرف این راند: ${selection.selectedLetter}`
          : `منتظر انتخاب ${selector?.name || 'بازیکن'} بمانید.`;
    const queue = document.querySelector('.queue');
    if (queue) {
      queue.innerHTML = (selection.upcomingPickerIds || [])
        .map((id, index) => {
          const player = playerById(state.snapshot.players, id);
          if (!player) return '';
          return `<span class="pill ${index === 0 ? 'gold' : ''}">${index === 0 ? 'این راند' : `بعدی ${toFaDigits(index)}`} · ${h(player.name)}</span>`;
        })
        .join('');
    }
    document.querySelectorAll('[data-action="choose-letter"]').forEach((node) => {
      node.toggleAttribute('disabled', !canChoose);
    });
  }
  const p = document.querySelector('[data-live-progress]');
  if (p) { const total = Math.max(1, state.snapshot?.settings?.roundDurationSec || 1); const used = total - secLeft(); p.style.setProperty('--progress', `${Math.max(0, Math.min(100, used / total * 100))}%`); }
  const c = document.querySelector('[data-round-countdown]');
  if (c) {
    const left = roundCountdownLeft();
    if (!left) return render();
    c.textContent = toFaDigits(left);
  }
  const countdownText = document.querySelector('.countdown-text');
  if (countdownText) countdownText.textContent = 'آماده شو';
  const countdownLetter = document.querySelector('.countdown-letter');
  if (countdownLetter && state.snapshot?.currentLetter) countdownLetter.textContent = `حرف ${state.snapshot.currentLetter}`;
  const pauseButton = document.querySelector('.pause-fab-btn');
  if (pauseButton) pauseButton.textContent = 'وقفه';
  const stopButton = document.querySelector('.stop-fab-btn');
  if (stopButton) stopButton.textContent = 'استپ!';
  const pauseTitle = document.querySelector('.pause-title');
  if (pauseTitle) pauseTitle.textContent = 'بازی در وقفه است';
  const pauseText = document.querySelector('.pause-text');
  if (pauseText && state.snapshot?.pause?.byPlayerName) pauseText.textContent = `توسط ${state.snapshot.pause.byPlayerName} متوقف شده است.`;
  const pauseResume = document.querySelector('.pause-resume-btn');
  if (pauseResume) pauseResume.textContent = 'ادامه بازی';
  const pauseWait = document.querySelector('.pause-wait');
  if (pauseWait) pauseWait.textContent = 'فقط بازیکنی که بازی را متوقف کرده می‌تواند ادامه دهد.';
}

function captureActiveInput() {
  const active = document.activeElement;
  if (!(active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)) return null;
  const key = active.dataset.fieldInput ? `field:${active.dataset.fieldInput}` : active.name ? `name:${active.name}` : '';
  if (!key) return null;
  return {
    key,
    start: active.selectionStart,
    end: active.selectionEnd,
  };
}

function inputKey(el) {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return '';
  if (el.dataset.fieldInput) return `field:${el.dataset.fieldInput}`;
  if (el.name) return `name:${el.name}`;
  return '';
}

function restoreActiveInput(saved) {
  if (!saved) return;
  let next = null;
  if (saved.key.startsWith('field:')) next = document.querySelector(`[data-field-input="${saved.key.slice(6)}"]`);
  if (!next && saved.key.startsWith('name:')) next = document.querySelector(`[name="${saved.key.slice(5)}"]`);
  if (!(next instanceof HTMLInputElement || next instanceof HTMLTextAreaElement) || next.disabled) return;
  next.focus({ preventScroll: true });
  if (typeof saved.start === 'number' && typeof saved.end === 'number') next.setSelectionRange(saved.start, saved.end);
}

function scrollChatToLatest(list) {
  if (!(list instanceof HTMLElement)) return;
  list.scrollTop = list.scrollHeight;
}

function isEditingRoundField(saved = captureActiveInput()) {
  return !!(saved?.key?.startsWith('field:') && state.snapshot?.phase === 'round');
}

function render() {
  const roundSyncActive = syncRoundState();
  const createModal = document.querySelector('.overlay[data-overlay="create"] .modal');
  const chatModal = document.querySelector('.overlay[data-overlay="chat"] .modal');
  const chatList = document.querySelector('.chat-list');
  const reviewTabs = document.querySelector('[data-review-tabs]');
  const activeInput = captureActiveInput();
  const preservedScroll = {
    create: createModal instanceof HTMLElement ? createModal.scrollTop : 0,
    chat: chatModal instanceof HTMLElement ? chatModal.scrollTop : 0,
  };
  if (reviewTabs instanceof HTMLElement) state.reviewTabsScrollLeft = reviewTabs.scrollLeft;
  const preservedChatList = {
    exists: chatList instanceof HTMLElement,
    top: chatList instanceof HTMLElement ? chatList.scrollTop : 0,
    pinnedToBottom: chatList instanceof HTMLElement
      ? chatList.scrollTop + chatList.clientHeight >= chatList.scrollHeight - 24
      : false,
  };
  const sig = JSON.stringify({
    route: state.routeRoomCode,
    loading: state.loading,
    countdownActive: state.countdownEndsAt > Date.now(),
    createOpen: state.createOpen,
    createForm: state.createForm,
    chatOpen: state.chatOpen,
    chatEmojiOpen: state.chatEmojiOpen,
    joinName: state.joinName,
    joinCodeOrUrl: state.joinCodeOrUrl,
    chatDraft: state.chatDraft,
    roundSyncActive,
    roundSyncRoundIndex: state.roundSync?.roundIndex || null,
    localDraft: state.localDraft,
    localDraftRoundIndex: state.localDraftRoundIndex,
    selectedReviewPlayerId: state.selectedReviewPlayerId,
    selectedFinishedRoundIndex: state.selectedFinishedRoundIndex,
    snapshot: state.snapshot,
    roomMeta: state.roomMeta,
  });
  if (state.composingKey || isEditingRoundField(activeInput)) {
    state.pendingRender = true;
    return liveUpdate();
  }
  if (sig === state.signature) return liveUpdate();
  app.innerHTML = `${state.snapshot ? roomView(state.snapshot) : state.routeRoomCode ? joinView() : homeView()}${createView()}`;
  const nextCreateModal = document.querySelector('.overlay[data-overlay="create"] .modal');
  const nextChatModal = document.querySelector('.overlay[data-overlay="chat"] .modal');
  const nextChatList = document.querySelector('.chat-list');
  const nextReviewTabs = document.querySelector('[data-review-tabs]');
  if (nextCreateModal instanceof HTMLElement) nextCreateModal.scrollTop = preservedScroll.create;
  if (nextChatModal instanceof HTMLElement) nextChatModal.scrollTop = preservedScroll.chat;
  if (nextChatList instanceof HTMLElement) {
    if (!preservedChatList.exists) scrollChatToLatest(nextChatList);
    else if (preservedChatList.pinnedToBottom) scrollChatToLatest(nextChatList);
    else nextChatList.scrollTop = preservedChatList.top;
  }
  if (nextReviewTabs instanceof HTMLElement) nextReviewTabs.scrollLeft = state.reviewTabsScrollLeft;
  restoreActiveInput(activeInput);
  state.signature = sig;
  state.pendingRender = false;
  liveUpdate();
}

function onInput(e) {
  const t = e.target;
  if (!(t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement)) return;
  if (t.name === 'roomCodeOrUrl') state.joinCodeOrUrl = t.value;
  if (t.name === 'name') state.joinName = t.value;
  if (t.name === 'createName') state.createForm.name = t.value;
  if (t.name === 'chatText') state.chatDraft = t.value;
  if (t.dataset.fieldInput && state.snapshot?.phase === 'round') {
    state.localDraftRoundIndex = state.snapshot.currentRoundIndex;
    state.localDraft = { ...(state.localDraft || state.snapshot.myDraft || createEmptyAnswers()), [t.dataset.fieldInput]: t.value };
    state.snapshot.myDraft = state.localDraft;
    queueDraftSync();
  }
}

function onCompositionStart(e) {
  const key = inputKey(e.target);
  if (key) state.composingKey = key;
}

function onCompositionEnd(e) {
  const key = inputKey(e.target);
  if (key && state.composingKey === key) state.composingKey = '';
  if (e.target instanceof HTMLInputElement && e.target.dataset.fieldInput && state.snapshot?.phase === 'round') queueDraftSync();
  if (state.pendingRender && !isEditingRoundField()) render();
}

function onFocusOut() {
  setTimeout(() => {
    if (state.pendingRender && !isEditingRoundField()) render();
  }, 0);
}

function onScroll(e) {
  const target = e.target;
  if (target instanceof HTMLElement && target.matches('[data-review-tabs]')) state.reviewTabsScrollLeft = target.scrollLeft;
}

async function onSubmit(e) {
  const form = e.target; if (!(form instanceof HTMLFormElement)) return; e.preventDefault(); soundOn();
  try {
    if (form.dataset.form === 'join-home') await joinRoom(state.joinCodeOrUrl, state.joinName);
    if (form.dataset.form === 'join-room') await joinRoom(state.routeRoomCode, state.joinName);
  } catch (err) { toast(err instanceof Error ? err.message : 'عملیات ناموفق بود.', 'error'); }
}

async function onClick(e) {
  const overlay = e.target instanceof Element ? e.target.closest('.overlay[data-overlay]') : null;
  if (overlay && e.target === overlay) {
    if (overlay.dataset.overlay === 'create') { state.createOpen = false; render(); }
    if (overlay.dataset.overlay === 'chat') { state.chatOpen = false; render(); }
    if (overlay.dataset.overlay === 'finished-round') { state.selectedFinishedRoundIndex = null; render(); }
    return;
  }

  const el = e.target instanceof Element ? e.target.closest('[data-action]') : null; if (!el) return; soundOn();
  const a = el.dataset.action;
  try {
    if (a === 'open-create') { state.createOpen = true; return render(); }
    if (a === 'close-create') { state.createOpen = false; return render(); }
    if (a === 'go-home') { if (!confirmLeaveGame()) return; closeStream(); goHome(); return boot(); }
    if (a === 'resume-room') { const code = el.dataset.roomCode || localStorage.getItem(KEYS.lastRoom) || ''; if (code) { goRoom(code); boot(); } return; }
    if (a === 'set-rounds') { state.createForm.settings.roundsCount = Number(el.dataset.value); return render(); }
    if (a === 'set-duration') { state.createForm.settings.roundDurationSec = Number(el.dataset.value); return render(); }
    if (a === 'set-players') { state.createForm.settings.maxPlayers = Number(el.dataset.value); return render(); }
    if (a === 'toggle-setting') { const k = el.dataset.key; state.createForm.settings[k] = !state.createForm.settings[k]; return render(); }
    if (a === 'create-room') return await createRoom();
    if (a === 'copy-link') { const ok = await copyText(roomLink(state.snapshot?.roomCode || state.routeRoomCode)); toast(ok ? 'لینک اتاق کپی شد.' : 'کپی لینک ممکن نبود.', ok ? 'success' : 'error'); return; }
    if (a === 'start-game') return await roomAction('start', {});
    if (a === 'choose-letter') return await roomAction('choose-letter', { letter: el.dataset.letter || '' });
    if (a === 'pause-round') return await roomAction('pause', {});
    if (a === 'resume-round') return await roomAction('resume', {});
    if (a === 'stop-round') return await finalizeRoundDraft({ stop: true });
    if (a === 'kick-player') return await roomAction('kick', { targetPlayerId: el.dataset.playerId });
    if (a === 'select-review-player') { state.selectedReviewPlayerId = el.dataset.playerId; return render(); }
    if (a === 'override-field') return await roomAction('override', { targetPlayerId: el.dataset.playerId, category: el.dataset.category, overrideMode: el.dataset.mode === 'auto' ? null : el.dataset.mode });
    if (a === 'confirm-review') return await roomAction('confirm', {});
    if (a === 'open-finished-round') { state.selectedFinishedRoundIndex = Number(el.dataset.roundIndex) || null; return render(); }
    if (a === 'close-finished-round') { state.selectedFinishedRoundIndex = null; return render(); }
    if (a === 'open-chat') { state.chatOpen = true; state.chatEmojiOpen = false; return render(); }
    if (a === 'close-chat') { state.chatOpen = false; return render(); }
    if (a === 'toggle-chat-emojis') { state.chatEmojiOpen = !state.chatEmojiOpen; return render(); }
    if (a === 'append-emoji') { state.chatDraft += el.dataset.emoji || ''; return render(); }
    if (a === 'send-emoji') return await sendEmoji(el.dataset.emoji || '');
    if (a === 'send-chat') return await sendChat();
  } catch (err) { toast(err instanceof Error ? err.message : 'عملیات ناموفق بود.', 'error'); }
}

function onKey(e) {
  if (e.key === 'Escape') {
    if (state.chatOpen) { state.chatOpen = false; render(); }
    else if (state.chatEmojiOpen) { state.chatEmojiOpen = false; render(); }
    else if (state.createOpen) { state.createOpen = false; render(); }
  }
  if (e.key === 'Enter' && !e.shiftKey && e.target instanceof HTMLInputElement && e.target.name === 'chatText') { e.preventDefault(); sendChat().catch(() => {}); }
}

window.addEventListener('beforeunload', (e) => {
  if (!shouldBlockNavigation()) return;
  e.preventDefault();
  e.returnValue = '';
});
window.addEventListener('popstate', () => {
  const nextCode = routeCode();
  if (!confirmLeaveGame()) {
    history.pushState({}, '', roomPath());
    return;
  }
  state.routeRoomCode = nextCode;
  boot();
});
document.addEventListener('input', onInput);
document.addEventListener('compositionstart', onCompositionStart);
document.addEventListener('compositionend', onCompositionEnd);
document.addEventListener('focusout', onFocusOut);
document.addEventListener('scroll', onScroll, true);
document.addEventListener('submit', onSubmit);
document.addEventListener('click', onClick);
document.addEventListener('keydown', onKey);
state.timer = setInterval(liveUpdate, LETTER_PICKER_ROLL_MS);
boot().catch((err) => {
  app.innerHTML = `<main class="shell solo"><section class="panel empty"></section></main>`;
});
