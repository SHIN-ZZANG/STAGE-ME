/* 플레이어 하나가 유튜브 · 올린 음원 · 올린 영상을 한 재생 목록으로 이어 재생한다.
   - 유튜브: 공식 IFrame 플레이어(보이는 창 — 약관). 음원만 뽑지 않는다.
   - 파일: <audio> / <video>. 주소는 재생할 때마다 서버가 서명해 준다(/api/tracks/:id/play).
   - 비로그인: 미리듣기 길이(기본 30초)에서 멈추고 가입을 권한다. 막는 장치가 아니라 안내다(서버 설계 문서 참고). */

import { post, toast, askLogin, ic, html, mount, fmtTime, cover, isMember } from './core.js';

const $ = (id) => document.getElementById(id);
const audioEl = $('audio-el');
const videoEl = $('video-el');
const box = $('mediabox');
const bar = $('player');
const queueEl = $('queue');

const S = {
  queue: [],          // 곡 객체(서버의 trackView)
  order: [],          // 재생 순서(queue 의 인덱스)
  pos: -1,            // order 안의 위치
  track: null,
  engine: null,       // 'audio' | 'video' | 'yt'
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
  small: false,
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

// ---------- 유튜브 ----------
let ytReady = null;
let yt = null;
let ytTimer = null;
function loadYT() {
  if (ytReady) return ytReady;
  ytReady = new Promise((resolve, reject) => {
    window.onYouTubeIframeAPIReady = () => resolve();
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { ytReady = null; reject(new Error('유튜브 플레이어를 불러오지 못했습니다.')); };
    document.head.appendChild(s);
  });
  return ytReady;
}
async function ytPlayer() {
  await loadYT();
  if (yt) return yt;
  await new Promise((resolve) => {
    yt = new window.YT.Player('yt-player', {
      width: '100%', height: '100%',
      playerVars: { playsinline: 1, rel: 0, modestbranding: 1, origin: location.origin },
      events: {
        onReady: () => resolve(),
        onStateChange: (e) => {
          if (S.engine !== 'yt') return;
          const YS = window.YT.PlayerState;
          if (e.data === YS.PLAYING) { S.playing = true; S.loading = false; }
          else if (e.data === YS.PAUSED) S.playing = false;
          else if (e.data === YS.BUFFERING) S.loading = true;
          else if (e.data === YS.ENDED) { S.playing = false; onEnded(); }
          paintState();
        },
        onError: (e) => {
          if (S.engine !== 'yt') return;
          const why = [101, 150].includes(e.data) ? '이 영상은 다른 사이트에서 재생할 수 없도록 설정되어 있습니다.' : '유튜브 영상을 재생하지 못했습니다.';
          failAndSkip(why);
        },
      },
    });
  });
  yt.setVolume(Math.round(S.volume * 100));
  if (S.muted) yt.mute();
  return yt;
}

// ---------- 파일 ----------
for (const el of [audioEl, videoEl]) {
  el.addEventListener('play', () => { if (engineEl() === el) { S.playing = true; paintState(); } });
  el.addEventListener('pause', () => { if (engineEl() === el) { S.playing = false; paintState(); } });
  el.addEventListener('waiting', () => { if (engineEl() === el) { S.loading = true; paintState(); } });
  el.addEventListener('playing', () => { if (engineEl() === el) { S.loading = false; paintState(); } });
  el.addEventListener('timeupdate', () => { if (engineEl() === el) tick(); });
  el.addEventListener('loadedmetadata', () => { if (engineEl() === el) { S.duration = el.duration || S.track?.durationSec || 0; paintTime(); } });
  el.addEventListener('ended', () => { if (engineEl() === el) { S.playing = false; onEnded(); } });
  el.addEventListener('error', () => {
    if (engineEl() !== el || !el.getAttribute('src')) return;
    // 재생 주소가 만료됐을 수 있다 — 한 번 다시 받아 본다.
    if (!S._retried && S.track) { S._retried = true; const t = S.time; startTrack(S.track, { resumeAt: t, keepRetry: true }); return; }
    failAndSkip('파일을 재생하지 못했습니다. 이 브라우저가 지원하지 않는 형식일 수 있습니다.');
  });
}
const engineEl = () => (S.engine === 'audio' ? audioEl : S.engine === 'video' ? videoEl : null);

// iOS 는 사용자가 누른 그 순간에만 소리를 낼 수 있다 — 서버를 기다리는 동안 그 권한이 사라지지 않게 미리 연다.
let unlocked = false;
function unlock() {
  if (unlocked) return;
  unlocked = true;
  for (const el of [audioEl, videoEl]) {
    try { el.muted = true; const p = el.play(); if (p) p.catch(() => {}); el.pause(); el.muted = S.muted; } catch { /* 무시 */ }
  }
}

function stopEngines() {
  clearInterval(ytTimer);
  ytTimer = null;
  if (yt && yt.stopVideo) try { yt.stopVideo(); } catch { /* 준비 전 */ }
  for (const el of [audioEl, videoEl]) {
    el.pause();
    el.removeAttribute('src');
    el.load();
  }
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
  go();
}
export const playTrack = (t) => playList([t], 0);

/** 재생 목록 끝에 더한다. 아무것도 안 듣고 있으면 바로 재생. */
export function enqueue(t) {
  if (!S.track) return playTrack(t);
  if (S.queue.some((q) => q.id === t.id)) { toast('이미 재생 목록에 있습니다.'); return; }
  S.queue.push(t);
  S.order.push(S.queue.length - 1);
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
  if (t) startTrack(t);
}

async function startTrack(t, { resumeAt = 0, keepRetry = false } = {}) {
  const seq = ++S.loadSeq;
  if (!keepRetry) S._retried = false;
  stopEngines();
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
  S.engine = info.source === 'YOUTUBE' ? 'yt' : info.source === 'VIDEO' ? 'video' : 'audio';
  showBox();

  if (S.engine === 'yt') {
    let p;
    try { p = await ytPlayer(); } catch (err) { if (seq === S.loadSeq) failAndSkip(err.message); return; }
    if (seq !== S.loadSeq) return;
    p.loadVideoById({ videoId: info.youtubeId, startSeconds: resumeAt || 0 });
    clearInterval(ytTimer);
    ytTimer = setInterval(() => {
      if (S.engine !== 'yt' || !yt?.getCurrentTime) return;
      const d = yt.getDuration?.() || 0;
      if (d && Math.abs(d - S.duration) > 1) { S.duration = d; reportDuration(d); }
      tick();
    }, 250);
  } else {
    const el = engineEl();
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
  }
  updateMediaSession();
}

function curTime() {
  if (S.engine === 'yt') return yt?.getCurrentTime?.() || 0;
  const el = engineEl();
  return el ? el.currentTime || 0 : 0;
}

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

// 유튜브 곡은 올릴 때 길이를 모른다 — 주인이 처음 들을 때 알려 준다.
function reportDuration(d) {
  const t = S.track;
  if (!t || t.durationSec || !t.isMine || !isMember()) return;
  t.durationSec = Math.round(d);
  post(`/api/tracks/${t.id}/duration`, { sec: Math.round(d) }).catch(() => {});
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
  if (S.engine === 'yt') yt?.pauseVideo?.();
  else engineEl()?.pause();
}
export function resume() {
  if (!S.track) return;
  if (S.previewEnded) { S.previewEnded = false; seek(0); }
  if (S.engine === 'yt') yt?.playVideo?.();
  else {
    const el = engineEl();
    if (el) el.play().catch(() => toast('재생하지 못했습니다. 다시 눌러 주세요.', true));
  }
}
export function toggle() { if (S.playing) pause(); else resume(); }
export function next() {
  if (S.pos < S.order.length - 1) { S.pos += 1; go(); }
  else if (S.repeat === 'all' && S.order.length) { S.pos = 0; go(); }
}
export function prev() {
  if (curTime() > 3 || S.pos <= 0) { seek(0); return; }
  S.pos -= 1;
  go();
}
export function seek(sec) {
  if (S.preview) sec = Math.min(sec, S.preview - 0.5);
  sec = Math.max(0, sec);
  if (S.engine === 'yt') yt?.seekTo?.(sec, true);
  else { const el = engineEl(); if (el) el.currentTime = sec; }
  S.lastT = sec;
  S.time = sec;
  paintTime();
}
function setVolume(v) {
  S.volume = Math.min(1, Math.max(0, v));
  S.muted = S.volume === 0;
  audioEl.volume = videoEl.volume = S.volume;
  audioEl.muted = videoEl.muted = S.muted;
  if (yt?.setVolume) { yt.setVolume(Math.round(S.volume * 100)); if (S.muted) yt.mute(); else yt.unMute(); }
  try { localStorage.setItem('sm_volume', String(S.volume)); } catch { /* 저장 안 됨 */ }
  paintVolume();
}
function toggleShuffle() {
  S.shuffle = !S.shuffle;
  const cur = S.order[S.pos];
  if (cur !== undefined) { buildOrder(cur); S.pos = S.shuffle ? 0 : S.order.indexOf(cur); }
  paintState();
  paintQueue();
}
function cycleRepeat() {
  S.repeat = { off: 'all', all: 'one', one: 'off' }[S.repeat];
  paintState();
}

/** 곡이 지워지거나 비공개로 바뀌면 화면이 부른다 — 재생 목록에서 뺀다. */
export function forget(trackId) {
  const qi = S.queue.findIndex((t) => t.id === trackId);
  if (qi === -1) return;
  const playingIt = S.track?.id === trackId;
  const curQ = S.order[S.pos];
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
  stopEngines();
  Object.assign(S, { track: null, engine: null, playing: false, loading: false, queue: [], order: [], pos: -1, time: 0, duration: 0 });
  box.classList.add('hidden');
  paintNow();
  paintState();
  paintQueue();
  emit();
}

// ---------- 영상 창 ----------
function showBox() {
  const visual = S.engine === 'yt' || S.engine === 'video';
  box.classList.toggle('hidden', !visual);
  box.classList.toggle('small', S.small);
  $('yt-holder').classList.toggle('hidden', S.engine !== 'yt');
  videoEl.classList.toggle('hidden', S.engine !== 'video');
  mount($('mb-size'), ic(S.small ? 'expand' : 'shrink'));
  mount($('mb-hide'), ic('close'));
  $('mb-hide').setAttribute('aria-label', S.engine === 'yt' ? '재생 멈추고 닫기' : '영상 닫기(소리는 계속)');
  // 곡 종류가 바뀌면(음원 ↔ 영상) 크게 보기의 커버 자리도 다시 그린다
  npPaintNow();
  placeBox();
}
$('mb-size').addEventListener('click', () => { S.small = !S.small; showBox(); });
$('mb-hide').addEventListener('click', () => {
  // 유튜브는 보이는 플레이어여야 해서 숨기지 않고 멈춘다. 올린 영상은 창만 닫고 소리는 이어진다.
  if (S.engine === 'yt') stop();
  else box.classList.add('hidden');
});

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
  mount($('p-cover'), cover(t?.coverUrl, null));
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
        <span class="no">${i + 1}</span>${cover(t.coverUrl, 48)}
        <div class="meta"><div class="t">${t.title}</div><div class="s">${t.owner?.nickname || ''}</div></div>
        <div class="right"><span class="dur">${fmtTime(t.durationSec)}</span></div>
      </div>`) : html`<div class="empty">재생 목록이 비어 있습니다.</div>`}</div>`);
  $('q-close').onclick = () => queueEl.classList.add('hidden');
  queueEl.querySelectorAll('.track').forEach((row) => row.addEventListener('click', () => { S.pos = Number(row.dataset.i); go(); paintQueue(); }));
}

// ---------- 크게 보기(멜론의 재생 화면) ----------
/* 아래 플레이어를 누르면 전체 화면으로 — 큰 커버 · 진행 막대 · 이전/재생/다음 · 셔플/반복 · 좋아요/담기 · 재생 목록.
   유튜브 · 올린 영상은 커버 자리에 영상 창(mediabox)을 그대로 겹쳐 놓는다 — iframe 을 옮기면 다시 불러와 끊긴다.
   .sheet-backdrop 를 쓰므로 휴대폰 뒤로가기(back.js)가 이 화면도 닫는다. */
let np = null;          // 열린 크게 보기 화면(.np-backdrop)
let npList = false;     // 휴대폰에서 목록 보기로 바꿨는지
let npRO = null;

const npEl = (id) => np?.querySelector(`#${id}`);
const visualEngine = () => S.engine === 'yt' || S.engine === 'video';

export function openNowPlaying() {
  if (np || !S.track) return;
  queueEl.classList.add('hidden');
  npList = false;
  np = document.createElement('div');
  np.className = 'sheet-backdrop np-backdrop';
  np.innerHTML = '<div class="np" role="dialog" aria-modal="true" aria-label="지금 재생 중"></div>';
  document.body.appendChild(np);
  document.body.classList.add('np-open');
  // back.js 가 뒤로가기 때 이 요소를 직접 누른다(바깥 누름 = 닫기와 같은 길)
  np.addEventListener('click', (e) => { if (e.target === np) closeNowPlaying(); });
  npRender();
  npRO = new ResizeObserver(placeBox);
  npRO.observe(np);
  window.addEventListener('resize', placeBox);
}

export function closeNowPlaying() {
  if (!np) return;
  npRO?.disconnect();
  window.removeEventListener('resize', placeBox);
  np.remove();
  np = null;
  document.body.classList.remove('np-open');
  placeBox();
}

function npRender() {
  const box2 = np.querySelector('.np');
  box2.classList.toggle('show-list', npList);
  mount(box2, html`
    <div class="np-bg" id="np-bg"></div>
    <header class="np-head">
      <button class="icon-btn" id="np-close" aria-label="닫기">${ic('down')}</button>
      <span class="np-label">지금 재생 중</span>
      <button class="icon-btn np-list-btn ${npList ? 'on' : ''}" id="np-listbtn" aria-label="재생 목록">${ic('queue')}</button>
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
        </div>
      </section>
      <section class="np-list" aria-label="재생 목록"><div class="np-list-head" id="np-list-head"></div><div class="tracks" id="np-tracks"></div></section>
    </div>`);
  npEl('np-close').onclick = closeNowPlaying;
  npEl('np-listbtn').onclick = () => { npList = !npList; np.querySelector('.np').classList.toggle('show-list', npList); npEl('np-listbtn').classList.toggle('on', npList); placeBox(); };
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
  art.classList.toggle('video', visualEngine());
  mount(art, visualEngine() ? '' : cover(t.coverUrl, null));
  npEl('np-bg').style.backgroundImage = t.coverUrl ? `url("${t.coverUrl.replace(/"/g, '%22')}")` : '';
  npEl('np-title').textContent = t.title;
  mount(npEl('np-sub'), html`<a href="/@${t.owner?.handle}">${t.owner?.nickname || ''}</a>${t.originalArtist ? ` · 원곡 ${t.originalArtist}` : ''}${!isMember() ? html`<span class="preview-tag">미리듣기</span>` : ''}`);
  npPaintLike();
  npPaintList();
  placeBox();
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
      <span class="no">${i + 1}</span>${cover(t.coverUrl, 44)}
      <div class="meta"><div class="t">${t.title}</div><div class="s">${t.owner?.nickname || ''}</div></div>
      <div class="right"><span class="dur">${fmtTime(t.durationSec)}</span></div>
    </div>`)}`);
  np.querySelectorAll('#np-tracks .track').forEach((row) => row.addEventListener('click', () => { S.pos = Number(row.dataset.i); go(); }));
  np.querySelector('#np-tracks .track.now')?.scrollIntoView({ block: 'nearest' });
}

/** 영상 창을 크게 보기의 커버 자리에 겹친다. 커버 자리가 안 보이면(휴대폰 목록 보기) 오른쪽 아래에 작게 띄운다. */
function placeBox() {
  const reset = () => { box.classList.remove('np', 'np-float'); box.style.left = box.style.top = box.style.width = box.style.right = box.style.bottom = ''; };
  if (!np || !visualEngine()) { reset(); return; }
  const art = npEl('np-art');
  const r = art?.getBoundingClientRect();
  if (!r || !r.width) { reset(); box.classList.add('np-float'); return; }
  box.classList.remove('np-float');
  box.classList.add('np');
  Object.assign(box.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, right: 'auto', bottom: 'auto' });
}

// Esc = 닫기(위에 메뉴 · 알림창이 떠 있으면 그쪽 몫)
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !np) return;
  if (document.querySelector('.sheet-backdrop:not(.np-backdrop), .dlg-backdrop')) return;
  e.preventDefault();
  closeNowPlaying();
}, true);

function updateMediaSession() {
  if (!('mediaSession' in navigator)) return;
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
}

