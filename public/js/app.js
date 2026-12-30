/* 화면 시작점 — 내 정보 · 장르를 받고, 주소에 맞는 화면을 그린다(SPA).
   페이지를 옮겨도 아래 플레이어가 끊기지 않게 링크는 history API 로 바꾼다. */

import { html, mount, ic, avatar, cover, state, get, toast } from './core.js';
import * as player from './player.js';
import * as views from './views.js';
import * as forms from './forms.js';
import * as pwa from './install.js';
import * as back from './back.js';

const view = document.getElementById('view');

const ROUTES = [
  [/^\/$/, () => views.home(view)],
  [/^\/search\/?$/, () => views.search(view)],
  [/^\/library\/?$/, () => views.library(view)],
  [/^\/likes\/?$/, () => views.library(view, 'likes')],
  [/^\/following\/?$/, () => views.library(view, 'following')],
  [/^\/upload\/?$/, () => forms.uploadView(view)],
  [/^\/settings\/?$/, () => forms.settings(view)],
  [/^\/onboarding\/?$/, () => forms.onboarding(view)],
  [/^\/login\/?$/, () => forms.login(view)],
  [/^\/@([^/]+)\/?$/, (m) => views.profile(view, decodeURIComponent(m[1]))],
  [/^\/playlist\/(\d+)\/?$/, (m) => views.playlist(view, m[1])],
  [/^\/track\/(\d+)\/?$/, (m) => views.track(view, m[1])],
];

// 추가 정보를 넣기 전에는 이 화면들만 연다.
const ONBOARDING_OK = /^\/(onboarding|login)\/?$/;

async function route() {
  const path = location.pathname;
  if (state.me?.status === 'ONBOARDING' && !ONBOARDING_OK.test(path)) {
    history.replaceState(null, '', `/onboarding?r=${encodeURIComponent(path + location.search)}`);
    return route();
  }
  paintNav();
  document.getElementById('queue').classList.add('hidden');
  for (const [re, fn] of ROUTES) {
    const m = re.exec(path);
    if (m) {
      try { await fn(m); } catch (err) {
        mount(view, html`<div class="empty">화면을 그리지 못했습니다. ${err.message}</div>`);
        throw err;
      }
      return;
    }
  }
  views.notFound(view);
}

export function navigate(to, { replace = false } = {}) {
  if (to === location.pathname + location.search) { route(); return; }
  if (replace) history.replaceState(null, '', to);
  else back.pushPath(to);
  window.scrollTo(0, 0);
  route();
}

// 같은 사이트 안 링크는 새로 고치지 않고 화면만 바꾼다(재생이 이어지게).
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href]');
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (a.target && a.target !== '_self') return;
  const url = new URL(a.href, location.href);
  if (url.origin !== location.origin) return;
  // 서버가 그리는 화면(로그인 왕복 · 관리자 · 약관)은 그대로 이동
  if (/^\/(auth|admin|terms|privacy|copyright|api|media|img|icons)(\/|$)/.test(url.pathname)) return;
  if (url.hash && url.pathname === location.pathname) return;
  e.preventDefault();
  navigate(url.pathname + url.search);
});
// 창이 떠 있으면 뒤로가기는 창만 닫는다.
window.addEventListener('popstate', () => { if (!back.popLayer()) route(); });
window.addEventListener('sm:go', (e) => navigate(e.detail));

// ---------- 메뉴 ----------
const NAV = [
  ['/', 'home', '홈'],
  ['/search', 'search', '검색'],
  ['/library', 'library', '보관함'],
  ['/upload', 'upload', '곡 올리기'],
];
function isOn(href) {
  const p = location.pathname;
  return href === '/' ? p === '/' : p.startsWith(href);
}
function paintNav() {
  mount(document.getElementById('side-nav'), html`${NAV.map(([href, icon, label]) => html`<a href="${href}" class="${isOn(href) ? 'on' : ''}">${ic(icon)}<span>${label}</span></a>`)}
    ${pwa.canInstall() ? html`<a href="#install" id="side-install">${ic('download')}<span>앱 설치</span></a>` : ''}`);
  document.getElementById('side-install')?.addEventListener('click', (e) => { e.preventDefault(); pwa.install(); });
  const meHref = state.me?.status === 'ACTIVE' ? `/@${state.me.handle}` : '/login';
  const tabs = [['/', 'home', '홈'], ['/search', 'search', '검색'], ['/library', 'library', '보관함'], [meHref, 'user', state.me ? '내 프로필' : '로그인']];
  mount(document.getElementById('tabs-m'), html`${tabs.map(([href, icon, label]) => html`<a href="${href}" class="${(href === meHref ? location.pathname === href : isOn(href)) ? 'on' : ''}">${ic(icon)}<span>${label}</span></a>`)}`);
  paintMe();
}

/** 밝게 ↔ 어둡게 바로 바꾸는 버튼(비로그인도 쓴다). "기기 설정 따르기"는 설정 화면에서 고른다. */
function themeButton() {
  const dark = window.smTheme?.current() === 'dark';
  return html`<button class="icon-btn theme-btn" id="theme-btn" aria-label="${dark ? '밝은 화면으로' : '어두운 화면으로'}" title="${dark ? '밝은 화면으로' : '어두운 화면으로'}">${ic(dark ? 'sun' : 'moon')}</button>`;
}

function paintMe() {
  const el = document.getElementById('top-me');
  if (!state.me || state.me.status !== 'ACTIVE') {
    mount(el, html`<div style="display:flex;align-items:center;gap:6px">${themeButton()}${!state.me ? html`<a class="btn primary sm" href="/login">로그인</a>` : ''}</div>`);
  } else {
    mount(el, html`<div style="display:flex;align-items:center;gap:6px">
      ${state.me.role === 'ADMIN' ? html`<a class="btn ghost sm" href="/admin/">관리자</a>` : ''}
      ${themeButton()}
      <a class="icon-btn" href="/settings" aria-label="설정">${ic('settings')}</a>
      <a class="me-chip" href="/@${state.me.handle}">${avatar(state.me, 30)}<span>${state.me.nickname}</span></a></div>`);
  }
  document.getElementById('theme-btn')?.addEventListener('click', () => {
    window.smTheme?.set(window.smTheme.current() === 'dark' ? 'light' : 'dark');
  });
}
// 테마가 바뀌면(버튼 · 설정 · 기기 설정) 버튼 모양을 다시 그린다.
window.addEventListener('sm:theme', paintMe);

async function paintSidePlaylists() {
  const el = document.getElementById('side-playlists');
  if (state.me?.status !== 'ACTIVE') {
    mount(el, html`<div class="side-title">내 플레이리스트</div><div class="muted small" style="padding:0 8px">로그인하면 나만의 플레이리스트를 만들 수 있어요.</div>`);
    return;
  }
  try {
    if (!state.myPlaylists) state.myPlaylists = await get('/api/me/playlists');
  } catch { return; }
  mount(el, html`<div class="side-title"><span>내 플레이리스트</span><a class="icon-btn" style="width:28px;height:28px" href="/library" aria-label="보관함">${ic('plus')}</a></div>
    <div class="side-pl">${state.myPlaylists.map((p) => html`<a href="/playlist/${p.id}">${cover(p.coverUrl, 36)}<span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${p.title}</span></a>`)}</div>`);
}
window.addEventListener('sm:playlists', () => { state.myPlaylists = null; paintSidePlaylists(); });
window.addEventListener('sm:me', async () => { await loadMe(); paintNav(); paintSidePlaylists(); });

// 위쪽 검색 칸
document.getElementById('top-search').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = e.target.q.value.trim();
  navigate(`/search${q ? `?q=${encodeURIComponent(q)}` : ''}`);
});

async function loadMe() {
  const d = await get('/api/me');
  state.me = d.me;
  state.kakao = d.kakao;
  state.previewSeconds = d.previewSeconds;
  state.limits = d.limits;
}

// 설치할 수 있게 되거나 설치를 마치면 메뉴의 "앱 설치"를 다시 그린다.
pwa.onChange(paintNav);

async function boot() {
  pwa.registerSW();
  player.init();
  back.init();
  try {
    await Promise.all([loadMe(), get('/api/genres').then((g) => { state.genres = g; })]);
  } catch (err) {
    // 인라인 onclick 은 CSP 가 막는다 — 이벤트를 붙인다.
    mount(view, html`<div class="empty" style="margin-top:40px">서버에 연결하지 못했습니다.<br>${err.message}<br><button class="btn" id="retry">다시 시도</button></div>`);
    document.getElementById('retry').addEventListener('click', () => location.reload());
    window.smSplashDone?.();
    return;
  }
  // 화면을 그리다 실패해도 로딩 화면이 걷혀야 오류가 보인다.
  await route().finally(() => window.smSplashDone?.());
  paintSidePlaylists();
  if (state.me?.status === 'ACTIVE' && new URLSearchParams(location.search).has('welcome')) toast('환영합니다!');
}

boot();
