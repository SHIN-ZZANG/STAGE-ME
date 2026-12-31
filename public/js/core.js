/* 화면 공용 — 안전한 HTML 조각 · API 호출 · 알림 띠 · 아이콘 · 이미지 줄이기 · 상태.
   사용자 값은 html`` 태그가 언제나 이스케이프한다(XSS). 이스케이프하지 않을 조각만 raw() 로 감싼다. */

// ---------- 안전한 HTML ----------
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(String(s ?? ''));
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function part(v) {
  if (v === null || v === undefined || v === false) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(part).join('');
  return esc(v);
}
/** html`<p>${사용자값}</p>` → Raw. 배열은 이어 붙이고, Raw 는 그대로. */
export function html(strings, ...vals) {
  let out = strings[0];
  for (let i = 0; i < vals.length; i++) out += part(vals[i]) + strings[i + 1];
  return new Raw(out);
}
export function mount(el, content) {
  el.innerHTML = content instanceof Raw ? content.s : esc(content);
}

// ---------- 상태 ----------
export const state = {
  me: null,            // 내 정보(로그인 안 했으면 null)
  kakao: { enabled: false, easy: false },
  previewSeconds: 30,
  limits: {},
  genres: [],          // [{id, name}]
  myPlaylists: null,   // 사이드 메뉴 · 담기 창용 캐시
};
export const isMember = () => state.me?.status === 'ACTIVE';

// ---------- API ----------
export class ApiError extends Error {
  constructor(message, status, data) { super(message); this.status = status; this.data = data; }
}
/** JSON API. 쓰기 요청에는 X-SM 머리글을 붙인다(서버의 CSRF 방어). 실패하면 ApiError(서버 문구). */
export async function api(method, url, body) {
  const opts = { method, headers: { 'X-SM': '1', Accept: 'application/json' }, credentials: 'same-origin' };
  if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  let res;
  try {
    res = await fetch(url, opts);
  } catch {
    throw new ApiError('네트워크에 연결할 수 없습니다. 연결을 확인해 주세요.', 0);
  }
  let j = null;
  try { j = await res.json(); } catch { /* 본문 없음 */ }
  if (!res.ok || !j || j.success === false) {
    const reqId = res.headers.get('X-Request-Id');
    throw new ApiError((j && j.error) || `요청을 처리하지 못했습니다. (${res.status}${reqId ? ` · ${reqId}` : ''})`, res.status, j?.data);
  }
  return j.data;
}
export const get = (url) => api('GET', url);
export const post = (url, body) => api('POST', url, body ?? {});
export const patch = (url, body) => api('PATCH', url, body ?? {});
export const del = (url, body) => api('DELETE', url, body);
export const put = (url, body) => api('PUT', url, body ?? {});

/** 파일 바이트를 그대로 올린다(XHR — 진행률을 보이려고). onProgress(0~1). */
export function upload(url, blob, onProgress, { signal } = {}) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    // 다른 파일로 바꾸면 올리던 것을 멈춘다
    if (signal) {
      if (signal.aborted) { reject(new ApiError('업로드를 취소했습니다.', 0, { aborted: true })); return; }
      signal.addEventListener('abort', () => x.abort(), { once: true });
    }
    x.onabort = () => reject(new ApiError('업로드를 취소했습니다.', 0, { aborted: true }));
    x.open('POST', url);
    x.setRequestHeader('X-SM', '1');
    x.setRequestHeader('Content-Type', blob.type || 'application/octet-stream');
    x.upload.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
    x.onload = () => {
      let j = null;
      try { j = JSON.parse(x.responseText); } catch { /* 본문 없음 */ }
      if (x.status >= 200 && x.status < 300 && j?.success) resolve(j.data);
      else reject(new ApiError(j?.error || (x.status === 413 ? '파일이 너무 큽니다.' : `업로드에 실패했습니다. (${x.status})`), x.status));
    };
    x.onerror = () => reject(new ApiError('업로드 중 연결이 끊겼습니다.', 0));
    x.send(blob);
  });
}

// ---------- 알림 띠 ----------
export function toast(msg, bad = false) {
  const wrap = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = 'toast' + (bad ? ' bad' : '');
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => el.remove(), 2600);
}
/** 오류를 사용자에게 — 401 이면 로그인 안내. */
export async function showError(err) {
  if (err?.status === 401) return askLogin('로그인이 필요합니다.');
  if (err?.data?.onboarding) { location.href = '/onboarding'; return; }
  await window.dlg.alert(err?.message || String(err), '알림');
}
export async function askLogin(message = '로그인하면 이용할 수 있습니다.') {
  if (await window.dlg.confirm(`${message}\n카카오로 3초 만에 시작할 수 있어요.`, '로그인', { okLabel: '로그인' })) {
    location.href = `/login?r=${encodeURIComponent(location.pathname + location.search)}`;
  }
}

// ---------- 형식 ----------
export function fmtTime(sec) {
  if (sec == null || !Number.isFinite(sec)) return '-:--';
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
export function fmtNum(n) {
  n = Number(n) || 0;
  if (n >= 1e8) return `${(n / 1e8).toFixed(1).replace(/\.0$/, '')}억`;
  if (n >= 1e4) return `${(n / 1e4).toFixed(1).replace(/\.0$/, '')}만`;
  return n.toLocaleString('ko-KR');
}
export function fmtBytes(b) {
  b = Number(b) || 0;
  if (b >= 1073741824) return `${(b / 1073741824).toFixed(1)}GB`;
  return `${Math.round(b / 1048576)}MB`;
}
export function fmtTotal(sec) {
  if (!sec) return '';
  const m = Math.round(sec / 60);
  return m >= 60 ? `${Math.floor(m / 60)}시간 ${m % 60}분` : `${m}분`;
}
export const fmtDate = (s) => (s ? String(s).slice(0, 10).replace(/-/g, '.') : '');

// ---------- 아이콘 ----------
const P = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  library: '<path d="M4 4v16M9 4v16M14 4l6 16"/>',
  upload: '<path d="M12 16V4m0 0-5 5m5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  play: '<path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor" stroke="none"/>',
  prev: '<path d="M18 5 9 12l9 7z" fill="currentColor" stroke="none"/><path d="M6 5v14"/>',
  next: '<path d="m6 5 9 7-9 7z" fill="currentColor" stroke="none"/><path d="M18 5v14"/>',
  shuffle: '<path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>',
  repeat: '<path d="M17 2l4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
  repeat1: '<path d="M17 2l4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/><path d="M11 10h1v4"/>',
  heart: '<path d="M12 20s-7-4.4-9.3-9A5 5 0 0 1 12 6a5 5 0 0 1 9.3 5c-2.3 4.6-9.3 9-9.3 9z"/>',
  heartFill: '<path d="M12 20s-7-4.4-9.3-9A5 5 0 0 1 12 6a5 5 0 0 1 9.3 5c-2.3 4.6-9.3 9-9.3 9z" fill="currentColor"/>',
  more: '<circle cx="5" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  share: '<path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7M16 6l-4-4-4 4M12 2v13"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m14 6 4 4"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  video: '<rect x="3" y="5" width="13" height="14" rx="2"/><path d="m16 10 5-3v10l-5-3"/>',
  youtube: '<rect x="2" y="5" width="20" height="14" rx="4"/><path d="m10 9 5 3-5 3z" fill="currentColor"/>',
  queue: '<path d="M4 6h12M4 12h12M4 18h8M18 14v6l4-3z"/>',
  volume: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>',
  mute: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="m17 9 5 6M22 9l-5 6"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  shrink: '<path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/>',
  expand: '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  logout: '<path d="M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4M10 17l-5-5 5-5M5 12h11"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  kakao: '<path fill="currentColor" stroke="none" d="M12 3C6.480 3 2 6.540 2 10.900c0 2.820 1.880 5.300 4.700 6.690l-.96 3.560c-.09.32.27.57.55.39l4.200-2.800c.49.05 1 .07 1.510.07 5.520 0 10-3.540 10-7.910S17.520 3 12 3z"/>',
  download: '<path d="M12 4v12m0 0-5-5m5 5 5-5"/><path d="M4 18v1a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-1"/>',
};
export function ic(name, cls = '') {
  return raw(`<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`);
}

/** 프로필 사진 — 없으면 이름 첫 글자. */
export function avatar(u, size = 40, cls = '') {
  const s = `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.42)}px`;
  if (u?.avatarUrl) return html`<img class="avatar ${cls}" src="${u.avatarUrl}" alt="" style="${s}" loading="lazy">`;
  const ch = [...(u?.nickname || u?.handle || '?')][0].toUpperCase();
  // 계정명으로 바탕색을 고른다 — 같은 사람은 어디서나 같은 색
  const c = [...(u?.handle || ch)].reduce((n, x) => n + x.codePointAt(0), 0) % COVER_COLORS;
  return html`<span class="avatar ph c${c} ${cls}" style="${s}" aria-hidden="true">${ch}</span>`;
}
/** 표지 — 없으면 단색 바탕에 제목(작은 칸은 첫 글자, app.css 의 .ph 가 크기로 고른다).
    seed(곡 · 플레이리스트 id)마다 색이 정해져 어디서나 같은 색이다. */
const COVER_COLORS = 8;
export function cover(url, size, cls = '', seed = 0, title = '') {
  const s = size ? `width:${size}px;height:${size}px` : '';
  if (url) return html`<img class="thumb ${cls}" src="${url}" alt="" style="${s}" loading="lazy">`;
  return html`<span class="thumb ph c${(Number(seed) || 0) % COVER_COLORS} ${cls}" style="${s}" aria-hidden="true">${title ? html`<b>${title}</b><i>${[...title][0].toUpperCase()}</i>` : ic('music')}</span>`;
}

// ---------- 이미지 줄이기 ----------
/** 고른 이미지 파일을 가운데 정사각형으로 잘라 size 픽셀 JPEG Blob 으로. 서버는 3MB 까지 받는다. */
export async function squareJpeg(file, size = 640) {
  if (!/^image\//.test(file.type)) throw new ApiError('이미지 파일을 골라 주세요.', 400);
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new ApiError('이미지를 읽지 못했습니다. 다른 파일을 골라 주세요.', 400)); i.src = url; });
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    const out = Math.min(size, side);
    const c = document.createElement('canvas');
    c.width = out; c.height = out;
    const g = c.getContext('2d');
    g.fillStyle = '#111'; g.fillRect(0, 0, out, out);
    g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, out, out);
    return await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.88));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** 파일 고르기 창을 열어 파일 하나를 돌려준다(취소하면 null). */
export function pickFile(accept) {
  return new Promise((resolve) => {
    const i = document.createElement('input');
    i.type = 'file';
    i.accept = accept;
    i.onchange = () => resolve(i.files?.[0] || null);
    i.click();
  });
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const t = document.createElement('textarea');
    t.value = text; document.body.appendChild(t); t.select();
    const ok = document.execCommand('copy');
    t.remove();
    return ok;
  }
}

/** 공유 — 휴대폰은 시스템 공유 창, 아니면 주소 복사. */
export async function share(path, title) {
  const url = location.origin + path;
  if (navigator.share && /Mobi|Android|iPhone/i.test(navigator.userAgent)) {
    try { await navigator.share({ title, url }); return; } catch { /* 취소 */ return; }
  }
  if (await copyText(url)) toast('주소를 복사했습니다.');
  else window.dlg.alert(url, '주소');
}

/** 뮤지션 초대 — 듣고 싶은 커버를 부른 사람에게 보낼 문구 + 초대 주소(/invite). 휴대폰은 공유 창, 아니면 복사. */
export const INVITE_TEXT = '올려 주신 커버 잘 듣고 있어요. 화면을 끄고도 듣고 싶은데, 직접 부른 노래를 올리는 음악앱 STAGE-ME에도 올려 주실 수 있을까요?';
export async function inviteMusician() {
  const url = `${location.origin}/invite`;
  if (navigator.share && /Mobi|Android|iPhone/i.test(navigator.userAgent)) {
    try { await navigator.share({ text: INVITE_TEXT, url }); return; } catch (err) {
      if (err.name === 'AbortError') return; // 사용자가 공유 창을 닫음. 그 밖의 실패는 복사로 넘어간다.
    }
  }
  const text = `${INVITE_TEXT}\n${url}`;
  if (await copyText(text)) toast('초대 문구를 복사했습니다. DM이나 메일에 붙여 넣으세요.');
  else window.dlg.alert(text, '초대 문구');
}

export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
