/* 플레이어 — 올린 음원을 한 재생 목록으로 이어 재생한다(<audio> 하나). 영상 · 유튜브는 받지 않는다(올린 영상은 서버가 음원으로 바꾼다).
   - 주소는 재생할 때마다 서버가 서명해 준다(/api/tracks/:id/play).
   - 안드로이드 앱(mobile/) 안에서는 소리를 앱의 재생 서비스가 낸다 — 이 파일은 조종 · 화면만(NATIVE). 그래야 화면을 닫아도 · 위젯에서도 이어진다.
   - 비로그인: 미리듣기 길이(기본 30초)에서 멈추고 가입을 권한다. 막는 장치가 아니라 안내다(서버 설계 문서 참고). */

import { post, toast, askLogin, ic, html, mount, fmtTime, cover, isMember } from './core.js';

const $ = (id) => document.getElementById(id);
const audioEl = $('audio-el');
const bar = $('player');
const queueEl = $('queue');

const S = {
  queue: [],          // 곡 객체(서버의 trackView)
  order: [],          // 재생 순서(queue 의 인덱스)
  pos: -1,            // order 안의 위치
  track: null,
  playing: false,
  loading: false,
  shuffle: false,
  repeat: 'off',      // off | all | one
  preview: null,      // 초 — 비로그인 미리듣기
  previewEnded: false,
  time: 0,
  duration: 0,
  listened: 0,
  lastT: 0,
  counted: false,
  loadSeq: 0,
  volume: 0.8,
  muted: false,
};
try {
  const v = Number(localStorage.getItem('sm_volume'));
  if (Number.isFinite(v) && v >= 0 && v <= 1 && localStorage.getItem('sm_volume') !== null) S.volume = v;
} catch { /* 저장소 막힘 — 기본값 */ }

const listeners = new Set();
/** 지금 곡이 바뀌거나 재생 상태가 바뀔 때 — 목록 화면이 "재생 중" 줄을 칠한다. */
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const emit = () => listeners.forEach((fn) => { try { fn(S.track, S.playing); } catch { /* 화면이 바뀌었다 */ } });
export const current = () => ({ track: S.track, playing: S.playing });

// ---------- 앱(안드로이드) — 재생은 앱의 재생 서비스(mobile/android … PlaybackService)가 한다 ----------
/* 앱에 넘기는 목록은 "재생 순서대로"(S.order 순서)라서 앱의 곡 번호 = S.pos 다. 셔플을 바꾸면 순서를 다시 넘긴다.
   재생 수 · 미리듣기 멈춤도 앱이 한다(화면이 닫혀 있어도 세지게). */
const CAP = window.Capacitor;
const NATIVE = !!(CAP?.isNativePlatform?.() && CAP.isPluginAvailable?.('StagePlayer'));
const nat = (method, opts = {}) => CAP.nativePromise('StagePlayer', method, opts)
  .catch((err) => { toast(err?.message || '재생을 조절하지 못했습니다.', true); });
const playOrder = () => S.order.map((i) => S.queue[i]);
const natSync = (play = true, positionSec = 0) => nat('setQueue', { tracks: playOrder(), index: S.pos, positionSec, play });
let natPrevTime = 0;

function onNativeState(st) {
  if (!st) return;
  const t = st.count && S.order.length ? S.queue[S.order[st.index]] : null;
  const changed = (t?.id ?? null) !== (S.track?.id ?? null);
  Object.assign(S, {
    pos: t ? st.index : S.pos,
    track: t || (st.count ? S.track : null),
    playing: !!st.playing,
    loading: !!st.loading,
    time: st.positionSec || 0,
    duration: st.durationSec || t?.durationSec || 0,
    preview: st.previewSeconds || null,
    repeat: st.repeat || 'off',
  });
  // 미리듣기 끝 — 앱이 멈추고 처음으로 돌린다
  if (S.preview && !st.playing && natPrevTime >= S.preview - 1.5 && S.time < 1) {
    askLogin(`미리듣기 ${S.preview}초가 끝났습니다.
로그인하면 전체 곡을 들을 수 있어요.`);
  }
  natPrevTime = S.time;
  if (changed) { paintNow(); paintQueue(); emit(); }
  paintState();
  paintTime();
}

/** 앱 화면을 새로 열었을 때 — 재생 서비스가 틀고 있던 목록으로 아래 플레이어를 다시 그린다. */
async function natRestore() {
  // 로그인이 바뀌었을 수 있다(로그인 뒤 화면을 새로 연다) — 앱이 기억한 재생 주소를 버린다
  await nat('resetSession');
  const st = await nat('getState');
  if (st?.queue?.length && st.queue.every((t) => t && t.id)) {
    S.queue = st.queue;
    S.order = st.queue.map((_, i) => i);
    S.pos = st.index;
  }
  onNativeState(st);
  CAP.addListener('StagePlayer', 'state', onNativeState);
  // 홈 화면 위젯의 목록 버튼 — 크게 보기 화면을 목록 보기로 연다(앱이 꺼져 있었으면 화면이 뜬 뒤에 온다)
  CAP.addListener('StagePlayer', 'openQueue', () => openNowPlaying({ list: true }));
}

// ---------- 음원 ----------
{
  const el = audioEl;
  el.addEventListener('play', () => { if (S.track) { S.playing = true; paintState(); } });
  el.addEventListener('pause', () => { if (S.track) { S.playing = false; paintState(); } });
  el.addEventListener('waiting', () => { if (S.track) { S.loading = true; paintState(); } });
  el.addEventListener('playing', () => { if (S.track) { S.loading = false; paintState(); } });
  el.addEventListener('timeupdate', () => { if (S.track) tick(); });
  el.addEventListener('loadedmetadata', () => { if (S.track) { S.duration = el.duration || S.track?.durationSec || 0; paintTime(); } });
  el.addEventListener('ended', () => { if (S.track) { S.playing = false; onEnded(); } });
  el.addEventListener('error', () => {
    if (!S.track || !el.getAttribute('src')) return;
    // 재생 주소가 만료됐을 수 있다 — 한 번 다시 받아 본다.
    if (!S._retried && S.track) { S._retried = true; const t = S.time; startTrack(S.track, { resumeAt: t, keepRetry: true }); return; }
    failAndSkip('파일을 재생하지 못했습니다. 이 브라우저가 지원하지 않는 형식일 수 있습니다.');
  });
}

// iOS 는 사용자가 누른 그 순간에만 소리를 낼 수 있다 — 서버를 기다리는 동안 그 권한이 사라지지 않게 미리 연다.
let unlocked = false;
function unlock() {
  if (unlocked) return;
  unlocked = true;
  try { audioEl.muted = true; const p = audioEl.play(); if (p) p.catch(() => {}); audioEl.pause(); audioEl.muted = S.muted; } catch { /* 무시 */ }
}

function stopAudio() {
  audioEl.pause();
  audioEl.removeAttribute('src');
  audioEl.load();
}

// ---------- 재생 흐름 ----------
/** 목록을 재생 목록으로 두고 start 번째부터. 재생할 수 없는 곡(가림 · 자리만 남은 곡)은 뺀다. */
export function playList(tracks, start = 0, { shuffle = false } = {}) {
  unlock();
  const list = tracks.filter((t) => t && !t.unavailable && !t.isHidden);
  if (!list.length) { toast('재생할 수 있는 곡이 없습니다.', true); return; }
  const first = tracks[start] && list.includes(tracks[start]) ? list.indexOf(tracks[start]) : 0;
  S.queue = list;
  S.shuffle = shuffle;
  buildOrder(shuffle ? (start ? first : Math.floor(Math.random() * list.length)) : first);
  S.pos = 0;
  if (!shuffle) S.pos = S.order.indexOf(first);
  if (NATIVE) { S.track = S.queue[S.order[S.pos]]; paintNow(); natSync(true); return; }
  go();
}
export const playTrack = (t) => playList([t], 0);

/** 재생 목록 끝에 더한다. 아무것도 안 듣고 있으면 바로 재생. */
export function enqueue(t) {
  if (!S.track) return playTrack(t);
  if (S.queue.some((q) => q.id === t.id)) { toast('이미 재생 목록에 있습니다.'); return; }
  S.queue.push(t);
  S.order.push(S.queue.length - 1);
  if (NATIVE) nat('add', { track: t });
  toast('재생 목록에 담았습니다.');
  paintQueue();
}

function buildOrder(firstIndex) {
  const idx = S.queue.map((_, i) => i);
  if (S.shuffle) {
    const rest = idx.filter((i) => i !== firstIndex);
    for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
    S.order = [firstIndex, ...rest];
  } else {
    S.order = idx;
  }
}

function go() {
  const t = S.queue[S.order[S.pos]];
  if (!t) return;
  if (NATIVE) { nat('skipTo', { index: S.pos }); return; }
  startTrack(t);
}

async function startTrack(t, { resumeAt = 0, keepRetry = false } = {}) {
  const seq = ++S.loadSeq;
  if (!keepRetry) S._retried = false;
  stopAudio();
  Object.assign(S, { track: t, loading: true, playing: false, time: resumeAt, duration: t.durationSec || 0, listened: 0, lastT: resumeAt, counted: false, previewEnded: false });
  paintNow();
  paintState();
  emit();

  let info;
  try {
    info = await post(`/api/tracks/${t.id}/play`);
  } catch (err) {
    if (seq !== S.loadSeq) return;
    failAndSkip(err.message);
    return;
  }
  if (seq !== S.loadSeq) return; // 그새 다른 곡을 눌렀다
  S.preview = info.previewSeconds || null;
  const el = audioEl;
  el.src = info.url;
  el.volume = S.volume;
  el.muted = S.muted;
  if (resumeAt) el.currentTime = resumeAt;
  try {
    await el.play();
  } catch (err) {
    if (seq !== S.loadSeq) return;
    S.loading = false;
    paintState();
    if (err?.name === 'NotAllowedError') toast('재생 버튼을 눌러 주세요.');
  }
  updateMediaSession();
}

const curTime = () => audioEl.currentTime || 0;

/** 시간이 흐를 때마다 — 진행 막대 · 미리듣기 · 재생 수. */
function tick() {
  const t = curTime();
  const d = t - S.lastT;
  if (S.playing && d > 0 && d < 1.5) S.listened += d;
  S.lastT = t;
  S.time = t;
  if (S.preview && t >= S.preview && !S.previewEnded) {
    S.previewEnded = true;
    pause();
    countPlayed();
    paintTime();
    askLogin(`미리듣기 ${S.preview}초가 끝났습니다.\n로그인하면 전체 곡을 들을 수 있어요.`);
    return;
  }
  const need = Math.min(30, (S.duration || 30) * 0.8);
  if (!S.counted && S.listened >= need) countPlayed();
  paintTime();
}

function countPlayed() {
  if (S.counted || !S.track) return;
  S.counted = true;
  post(`/api/tracks/${S.track.id}/played`).catch(() => { /* 재생 수는 놓쳐도 된다 */ });
}

function onEnded() {
  countPlayed();
  if (S.repeat === 'one') { seek(0); resume(); return; }
  if (S.pos < S.order.length - 1) { S.pos += 1; go(); return; }
  if (S.repeat === 'all' && S.order.length) { S.pos = 0; go(); return; }
  S.playing = false;
  paintState();
}

function failAndSkip(msg) {
  S.loading = false;
  S.playing = false;
  paintState();
  toast(msg, true);
  if (S.pos < S.order.length - 1) setTimeout(() => { S.pos += 1; go(); }, 900);
}

export function pause() {
  if (NATIVE) { nat('pause'); return; }
  audioEl.pause();
}
export function resume() {
  if (!S.track) return;
  if (NATIVE) { nat('play'); return; }
  if (S.previewEnded) { S.previewEnded = false; seek(0); }
  audioEl.play().catch(() => toast('재생하지 못했습니다. 다시 눌러 주세요.', true));
}
export function toggle() { if (S.playing) pause(); else resume(); }
export function next() {
  if (NATIVE) { nat('next'); return; }
  if (S.pos < S.order.length - 1) { S.pos += 1; go(); }
  else if (S.repeat === 'all' && S.order.length) { S.pos = 0; go(); }
}
export function prev() {
  if (NATIVE) { nat('prev'); return; }
  if (curTime() > 3 || S.pos <= 0) { seek(0); return; }
  S.pos -= 1;
  go();
}
export function seek(sec) {
  if (S.preview) sec = Math.min(sec, S.preview - 0.5);
  sec = Math.max(0, sec);
  if (NATIVE) { S.time = sec; paintTime(); nat('seek', { sec }); return; }
  if (S.track) audioEl.currentTime = sec;
  S.lastT = sec;
  S.time = sec;
  paintTime();
}
function setVolume(v) {
  S.volume = Math.min(1, Math.max(0, v));
  S.muted = S.volume === 0;
  audioEl.volume = S.volume;
  audioEl.muted = S.muted;
  try { localStorage.setItem('sm_volume', String(S.volume)); } catch { /* 저장 안 됨 */ }
  paintVolume();
}
function toggleShuffle() {
  S.shuffle = !S.shuffle;
  const cur = S.order[S.pos];
  if (cur !== undefined) { buildOrder(cur); S.pos = S.shuffle ? 0 : S.order.indexOf(cur); }
  if (NATIVE && S.track) natSync(S.playing, S.time);
  paintState();
  paintQueue();
}
function cycleRepeat() {
  S.repeat = { off: 'all', all: 'one', one: 'off' }[S.repeat];
  if (NATIVE) nat('setRepeat', { mode: S.repeat });
  paintState();
}

/** 곡이 지워지거나 비공개로 바뀌면 화면이 부른다 — 재생 목록에서 뺀다. */
export function forget(trackId) {
  const qi = S.queue.findIndex((t) => t.id === trackId);
  if (qi === -1) return;
  const playingIt = S.track?.id === trackId;
  const curQ = S.order[S.pos];
  if (NATIVE) nat('remove', { index: S.order.indexOf(qi) });
  S.queue.splice(qi, 1);
  S.order = S.order.filter((i) => i !== qi).map((i) => (i > qi ? i - 1 : i));
  if (playingIt) {
    if (S.order.length) { S.pos = Math.min(S.pos, S.order.length - 1); go(); } else stop();
  } else {
    S.pos = S.order.indexOf(curQ > qi ? curQ - 1 : curQ);
  }
  paintQueue();
}

export function stop() {
  S.loadSeq += 1;
  if (NATIVE) nat('stop');
  stopAudio();
  Object.assign(S, { track: null, playing: false, loading: false, queue: [], order: [], pos: -1, time: 0, duration: 0 });
  paintNow();
  paintState();
  paintQueue();
  emit();
}

// ---------- 화면 ----------
function renderBar() {
  mount(bar, html`
    <div class="p-now">
      <span id="p-cover"></span>
      <div class="txt"><div class="t" id="p-title">재생 중인 곡이 없습니다</div><div class="s" id="p-sub"></div></div>
      <button class="icon-btn" id="p-like" aria-label="좋아요">${ic('heart')}</button>
    </div>
    <div class="p-ctrl">
      <div class="p-btns">
        <button class="icon-btn opt" id="p-shuffle" aria-label="셔플">${ic('shuffle')}</button>
        <button class="icon-btn opt" id="p-prev" aria-label="이전 곡">${ic('prev')}</button>
        <button class="main-btn" id="p-play" aria-label="재생">${ic('play')}</button>
        <button class="icon-btn" id="p-next" aria-label="다음 곡">${ic('next')}</button>
        <button class="icon-btn opt" id="p-repeat" aria-label="반복">${ic('repeat')}</button>
      </div>
      <div class="p-seek"><span id="p-time">0:00</span><input class="range" id="p-range" type="range" min="0" max="100" step="0.1" value="0" aria-label="재생 위치"><span id="p-dur">0:00</span></div>
    </div>
    <div class="p-side">
      <button class="icon-btn" id="p-queue" aria-label="재생 목록">${ic('queue')}</button>
      <button class="icon-btn" id="p-mute" aria-label="음소거"></button>
      <input class="range" id="p-vol" type="range" min="0" max="1" step="0.01" aria-label="음량">
    </div>`);
  $('p-play').onclick = () => { unlock(); toggle(); };
  $('p-next').onclick = next;
  $('p-prev').onclick = prev;
  $('p-shuffle').onclick = toggleShuffle;
  $('p-repeat').onclick = cycleRepeat;
  $('p-queue').onclick = () => { queueEl.classList.toggle('hidden'); paintQueue(); };
  $('p-mute').onclick = () => setVolume(S.muted ? (S.volume || 0.8) : 0);
  $('p-vol').oninput = (e) => setVolume(Number(e.target.value));
  const range = $('p-range');
  range.oninput = () => { S.seeking = true; $('p-time').textContent = fmtTime(Number(range.value)); };
  range.onchange = () => { S.seeking = false; seek(Number(range.value)); };
  $('p-like').onclick = () => window.dispatchEvent(new CustomEvent('sm:like', { detail: S.track }));
  // 커버 · 제목(휴대폰은 줄 빈 곳까지) → 크게 보기. 좋아요 · 재생 버튼은 제 일을 한다.
  bar.querySelector('.p-now').addEventListener('click', (e) => { if (!e.target.closest('button')) openNowPlaying(); });
  bar.addEventListener('click', (e) => {
    if (window.matchMedia('(max-width: 860px)').matches && !e.target.closest('button, input, .p-now')) openNowPlaying();
  });
  paintVolume();
}

function paintNow() {
  const t = S.track;
  bar.classList.toggle('idle', !t);
  mount($('p-cover'), cover(t?.coverUrl, null, '', t?.id, t?.title));
  $('p-title').textContent = t ? t.title : '재생 중인 곡이 없습니다';
  bar.querySelector('.p-now').style.cursor = t ? 'pointer' : 'default';
  mount($('p-sub'), t ? html`${t.owner?.nickname || ''}${t.originalArtist ? ` · 원곡 ${t.originalArtist}` : ''}${!isMember() ? html`<span class="preview-tag">미리듣기</span>` : ''}` : '');
  paintLike();
  updateMediaSession();
  npPaintNow();
}
export function paintLike() {
  const t = S.track;
  const b = $('p-like');
  if (!b) return;
  b.classList.toggle('liked', !!t?.liked);
  mount(b, ic(t?.liked ? 'heartFill' : 'heart'));
  npPaintLike();
}
function paintState() {
  if (!$('p-play')) return;
  mount($('p-play'), ic(S.playing ? 'pause' : 'play'));
  $('p-play').setAttribute('aria-label', S.playing ? '일시정지' : '재생');
  $('p-shuffle').classList.toggle('on', S.shuffle);
  $('p-repeat').classList.toggle('on', S.repeat !== 'off');
  mount($('p-repeat'), ic(S.repeat === 'one' ? 'repeat1' : 'repeat'));
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = S.track ? (S.playing ? 'playing' : 'paused') : 'none';
  npPaintState();
  emit();
}
function paintTime() {
  if (!$('p-range') || S.seeking) return;
  const max = S.preview ? Math.min(S.preview, S.duration || S.preview) : S.duration;
  const r = $('p-range');
  r.max = String(max || 100);
  r.value = String(Math.min(S.time, max || 0));
  const pct = max ? (Math.min(S.time, max) / max) * 100 : 0;
  r.style.background = `linear-gradient(90deg, var(--mint) ${pct}%, var(--surface-3) ${pct}%)`;
  $('p-time').textContent = fmtTime(S.time);
  $('p-dur').textContent = fmtTime(max || S.track?.durationSec || 0);
  npPaintTime();
}
function paintVolume() {
  const v = $('p-vol');
  if (!v) return;
  v.value = String(S.muted ? 0 : S.volume);
  mount($('p-mute'), ic(S.muted ? 'mute' : 'volume'));
}
function paintQueue() {
  npPaintList();
  if (queueEl.classList.contains('hidden')) return;
  const rows = S.order.map((qi, i) => ({ t: S.queue[qi], i }));
  mount(queueEl, html`
    <header><span>재생 목록 · ${rows.length}곡</span><button class="icon-btn" id="q-close" aria-label="닫기">${ic('close')}</button></header>
    <div class="list tracks">${rows.length ? rows.map(({ t, i }) => html`
      <div class="track ${i === S.pos ? 'now' : ''}" data-i="${i}">
        <span class="no">${i + 1}</span>${cover(t.coverUrl, 48, '', t.id, t.title)}
        <div class="meta"><div class="t">${t.title}</div><div class="s">${t.owner?.nickname || ''}</div></div>
        <div class="right"><span class="dur">${fmtTime(t.durationSec)}</span></div>
      </div>`) : html`<div class="empty">재생 목록이 비어 있습니다.</div>`}</div>`);
  $('q-close').onclick = () => queueEl.classList.add('hidden');
  queueEl.querySelectorAll('.track').forEach((row) => row.addEventListener('click', () => { S.pos = Number(row.dataset.i); go(); paintQueue(); }));
}

// ---------- 크게 보기(멜론의 재생 화면) ----------
/* 아래 플레이어를 누르면 전체 화면으로 — 큰 커버 · 진행 막대 · 이전/재생/다음 · 셔플/반복 · 좋아요/담기 · 재생 목록.
   .sheet-backdrop 를 쓰므로 휴대폰 뒤로가기(back.js)가 이 화면도 닫는다. */
let np = null;          // 열린 크게 보기 화면(.np-backdrop)
let npList = false;     // 휴대폰에서 목록 보기로 바꿨는지

const npEl = (id) => np?.querySelector(`#${id}`);

export function openNowPlaying({ list = false } = {}) {
  if (np && list && !npList) npEl('np-listbtn')?.click();
  if (np || !S.track) return;
  queueEl.classList.add('hidden');
  npList = list;
  np = document.createElement('div');
  np.className = 'sheet-backdrop np-backdrop';
  np.innerHTML = '<div class="np" role="dialog" aria-modal="true" aria-label="지금 재생 중"></div>';
  document.body.appendChild(np);
  document.body.classList.add('np-open');
  // back.js 가 뒤로가기 때 이 요소를 직접 누른다(바깥 누름 = 닫기와 같은 길)
  np.addEventListener('click', (e) => { if (e.target === np) closeNowPlaying(); });
  npRender();
}

export function closeNowPlaying() {
  if (!np) return;
  np.remove();
  np = null;
  document.body.classList.remove('np-open');
}

function npRender() {
  const box2 = np.querySelector('.np');
  box2.classList.toggle('show-list', npList);
  mount(box2, html`
    <div class="np-bg" id="np-bg"></div>
    <header class="np-head">
      <button class="icon-btn" id="np-close" aria-label="닫기">${ic('down')}</button>
      <span class="np-label">지금 재생 중</span>
      <span class="np-head-gap" aria-hidden="true"></span>
    </header>
    <div class="np-body">
      <section class="np-main">
        <div class="np-art" id="np-art"></div>
        <div class="np-info">
          <div class="txt"><div class="np-title" id="np-title"></div><div class="np-sub" id="np-sub"></div></div>
          <button class="icon-btn" id="np-like" aria-label="좋아요"></button>
          <button class="icon-btn" id="np-add" aria-label="플레이리스트에 담기">${ic('plus')}</button>
          <button class="icon-btn" id="np-info" aria-label="곡 정보">${ic('more')}</button>
        </div>
        <div class="np-seek"><input class="range" id="np-range" type="range" min="0" max="100" step="0.1" value="0" aria-label="재생 위치">
          <div class="np-times"><span id="np-time">0:00</span><span id="np-dur">0:00</span></div></div>
        <div class="np-ctrl">
          <button class="icon-btn" id="np-shuffle" aria-label="셔플">${ic('shuffle')}</button>
          <button class="icon-btn np-skip" id="np-prev" aria-label="이전 곡">${ic('prev')}</button>
          <button class="np-play" id="np-play" aria-label="재생"></button>
          <button class="icon-btn np-skip" id="np-next" aria-label="다음 곡">${ic('next')}</button>
          <button class="icon-btn" id="np-repeat" aria-label="반복">${ic('repeat')}</button>
          <button class="icon-btn np-list-btn ${npList ? 'on' : ''}" id="np-listbtn" aria-label="재생 목록">${ic('queue')}</button>
        </div>
      </section>
      <section class="np-list" aria-label="재생 목록"><div class="np-list-head" id="np-list-head"></div><div class="tracks" id="np-tracks"></div></section>
    </div>`);
  npEl('np-close').onclick = closeNowPlaying;
  npEl('np-listbtn').onclick = () => { npList = !npList; np.querySelector('.np').classList.toggle('show-list', npList); npEl('np-listbtn').classList.toggle('on', npList); };
  npEl('np-play').onclick = () => { unlock(); toggle(); };
  npEl('np-prev').onclick = prev;
  npEl('np-next').onclick = next;
  npEl('np-shuffle').onclick = toggleShuffle;
  npEl('np-repeat').onclick = cycleRepeat;
  npEl('np-like').onclick = () => window.dispatchEvent(new CustomEvent('sm:like', { detail: S.track }));
  npEl('np-add').onclick = () => window.dispatchEvent(new CustomEvent('sm:addpl', { detail: S.track }));
  npEl('np-info').onclick = () => { const t = S.track; closeNowPlaying(); if (t) window.dispatchEvent(new CustomEvent('sm:go', { detail: `/track/${t.id}` })); };
  const r = npEl('np-range');
  r.oninput = () => { S.seeking = true; npEl('np-time').textContent = fmtTime(Number(r.value)); };
  r.onchange = () => { S.seeking = false; seek(Number(r.value)); };
  // 화면 안 링크(뮤지션 이름)로 이동하면 크게 보기를 닫는다
  np.addEventListener('click', (e) => { if (e.target.closest('a[href]')) closeNowPlaying(); });
  npPaintNow();
  npPaintState();
  npPaintTime();
}

function npPaintNow() {
  if (!np) return;
  const t = S.track;
  if (!t) { closeNowPlaying(); return; }
  const art = npEl('np-art');
  mount(art, cover(t.coverUrl, null, '', t.id, t.title));
  npEl('np-bg').style.backgroundImage = t.coverUrl ? `url("${t.coverUrl.replace(/"/g, '%22')}")` : '';
  npEl('np-title').textContent = t.title;
  mount(npEl('np-sub'), html`<a href="/@${t.owner?.handle}">${t.owner?.nickname || ''}</a>${t.originalArtist ? ` · 원곡 ${t.originalArtist}` : ''}${!isMember() ? html`<span class="preview-tag">미리듣기</span>` : ''}`);
  npPaintLike();
  npPaintList();
}
function npPaintLike() {
  const b = npEl('np-like');
  if (!b) return;
  b.classList.toggle('liked', !!S.track?.liked);
  mount(b, ic(S.track?.liked ? 'heartFill' : 'heart'));
}
function npPaintState() {
  if (!np) return;
  mount(npEl('np-play'), ic(S.playing ? 'pause' : 'play'));
  np.querySelector('.np')?.classList.toggle('playing', !!S.playing); // 레코드판이 돈다
  npEl('np-play').setAttribute('aria-label', S.playing ? '일시정지' : '재생');
  npEl('np-shuffle').classList.toggle('on', S.shuffle);
  npEl('np-repeat').classList.toggle('on', S.repeat !== 'off');
  mount(npEl('np-repeat'), ic(S.repeat === 'one' ? 'repeat1' : 'repeat'));
}
function npPaintTime() {
  if (!np || S.seeking) return;
  const max = S.preview ? Math.min(S.preview, S.duration || S.preview) : S.duration;
  const r = npEl('np-range');
  r.max = String(max || 100);
  r.value = String(Math.min(S.time, max || 0));
  const pct = max ? (Math.min(S.time, max) / max) * 100 : 0;
  r.style.background = `linear-gradient(90deg, var(--mint) ${pct}%, var(--surface-3) ${pct}%)`;
  npEl('np-time').textContent = fmtTime(S.time);
  npEl('np-dur').textContent = fmtTime(max || S.track?.durationSec || 0);
}
function npPaintList() {
  if (!np) return;
  const rows = S.order.map((qi, i) => ({ t: S.queue[qi], i }));
  npEl('np-list-head').textContent = `재생 목록 · ${rows.length}곡`;
  mount(npEl('np-tracks'), html`${rows.map(({ t, i }) => html`
    <div class="track ${i === S.pos ? 'now' : ''}" data-i="${i}">
      <span class="no">${i + 1}</span>${cover(t.coverUrl, 44, '', t.id, t.title)}
      <div class="meta"><div class="t">${t.title}</div><div class="s">${t.owner?.nickname || ''}</div></div>
      <div class="right"><span class="dur">${fmtTime(t.durationSec)}</span></div>
    </div>`)}`);
  np.querySelectorAll('#np-tracks .track').forEach((row) => row.addEventListener('click', () => { S.pos = Number(row.dataset.i); go(); }));
  np.querySelector('#np-tracks .track.now')?.scrollIntoView({ block: 'nearest' });
}

// Esc = 닫기(위에 메뉴 · 알림창이 떠 있으면 그쪽 몫)
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !np) return;
  if (document.querySelector('.sheet-backdrop:not(.np-backdrop), .dlg-backdrop')) return;
  e.preventDefault();
  closeNowPlaying();
}, true);

function updateMediaSession() {
  // 앱에서는 재생 서비스가 알림창 · 잠금 화면을 맡는다
  if (NATIVE || !('mediaSession' in navigator)) return;
  const t = S.track;
  if (!t) { navigator.mediaSession.metadata = null; return; }
  const art = t.coverUrl ? [{ src: new URL(t.coverUrl, location.origin).href, sizes: '512x512' }] : [{ src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' }];
  try {
    navigator.mediaSession.metadata = new window.MediaMetadata({ title: t.title, artist: t.owner?.nickname || '', album: t.originalArtist ? `원곡 ${t.originalArtist}` : 'STAGE-ME', artwork: art });
    navigator.mediaSession.setActionHandler('play', resume);
    navigator.mediaSession.setActionHandler('pause', pause);
    navigator.mediaSession.setActionHandler('previoustrack', prev);
    navigator.mediaSession.setActionHandler('nexttrack', next);
    navigator.mediaSession.setActionHandler('seekto', (d) => seek(d.seekTime));
  } catch { /* 지원하지 않는 동작 */ }
}

// 스페이스 = 재생/일시정지 (글 입력 중에는 아님)
document.addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || !S.track) return;
  const tag = (e.target.tagName || '').toLowerCase();
  if (['input', 'textarea', 'select', 'button'].includes(tag) || e.target.isContentEditable || document.querySelector('.dlg-backdrop, .sheet-backdrop:not(.np-backdrop)')) return;
  e.preventDefault();
  toggle();
});

export function init() {
  renderBar();
  paintNow();
  paintState();
  paintTime();
  if (NATIVE) natRestore();
}

