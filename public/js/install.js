/* 앱 설치(PWA) — 서비스 워커 등록 · 설치 버튼 · 아이폰 설치 안내.
   - 안드로이드 · PC 크롬/엣지: 브라우저가 beforeinstallprompt 를 주면 그 이벤트를 잡아 두었다가 버튼에서 연다.
   - 아이폰 · 아이패드 사파리: 설치 API 가 없어 "공유 → 홈 화면에 추가" 안내 창을 띄운다.
   - 이미 앱으로 열었으면(standalone) 버튼을 보이지 않는다. */

import { html, mount, ic, toast } from './core.js';

let deferred = null;           // beforeinstallprompt 이벤트
const listeners = new Set();
const emit = () => listeners.forEach((fn) => { try { fn(); } catch { /* 화면이 바뀌었다 */ } });

export const isStandalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true;

// iPadOS 13+ 는 사파리가 맥처럼 자신을 밝혀서 터치 여부로 함께 본다.
export const isIOS = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isIOSSafari = () => isIOS() && /Safari/.test(navigator.userAgent) && !/CriOS|FxiOS|EdgiOS|KAKAOTALK|Instagram|NAVER|FBAN|FBAV/.test(navigator.userAgent);
const isInApp = () => /KAKAOTALK|Instagram|NAVER|FBAN|FBAV|Line\//i.test(navigator.userAgent);

/** 설치 버튼을 보일지 — 이미 설치했으면 false. */
export function canInstall() {
  if (isStandalone()) return false;
  return !!deferred || isIOS() || isInApp();
}

/** 버튼이 바뀔 때(설치 가능해짐 · 설치됨) 화면이 다시 그린다. */
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export async function install() {
  if (deferred) {
    const ev = deferred;
    deferred = null;
    ev.prompt();
    const choice = await ev.userChoice.catch(() => null);
    if (choice?.outcome === 'accepted') toast('STAGE-ME 를 설치했습니다.');
    emit();
    return;
  }
  if (isInApp()) {
    window.dlg.alert('카카오톡 · 인스타그램 같은 앱 안의 브라우저에서는 설치할 수 없어요.\n오른쪽 위(또는 아래) 메뉴에서 "다른 브라우저로 열기"를 누른 뒤\n크롬이나 사파리에서 설치해 주세요.', '앱 설치');
    return;
  }
  if (isIOS()) {
    window.dlg.alert(isIOSSafari()
      ? '1. 아래(아이패드는 위) 가운데의 공유 버튼 □↑ 을 누르세요.\n2. 목록에서 "홈 화면에 추가"를 누르세요.\n3. 오른쪽 위 "추가"를 누르면 홈 화면에 STAGE-ME 가 생깁니다.'
      : '아이폰 · 아이패드는 사파리에서만 설치할 수 있어요.\n이 주소를 사파리로 열고 공유 버튼 □↑ → "홈 화면에 추가"를 눌러 주세요.', '홈 화면에 추가하기');
    return;
  }
  window.dlg.alert('브라우저 메뉴(⋮)에서 "앱 설치" 또는 "홈 화면에 추가"를 눌러 주세요.\n크롬 · 엣지 · 삼성 인터넷에서 설치할 수 있습니다.', '앱 설치');
}

/** 홈 화면 위에 한 번 보이는 설치 띠(휴대폰만). 닫으면 30일 동안 안 보인다. */
export function banner(el) {
  const KEY = 'sm_install_hide';
  let hidden = false;
  try { hidden = Number(localStorage.getItem(KEY) || 0) > Date.now(); } catch { /* 저장 막힘 */ }
  const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || isIOS();
  const paint = () => {
    if (!el.isConnected) return;
    if (hidden || !mobile || !canInstall()) { mount(el, ''); return; }
    mount(el, html`<div class="install-bar">
      <img src="/icons/icon-96.png" alt="" width="40" height="40">
      <div class="grow"><b>STAGE-ME 앱으로 듣기</b><div class="small muted">홈 화면에 추가하면 앱처럼 바로 열려요.</div></div>
      <button class="btn primary sm" data-act="install">설치</button>
      <button class="icon-btn" data-act="close" aria-label="닫기">${ic('close')}</button></div>`);
    el.querySelector('[data-act=install]').onclick = install;
    el.querySelector('[data-act=close]').onclick = () => {
      hidden = true;
      try { localStorage.setItem(KEY, String(Date.now() + 30 * 864e5)); } catch { /* 이번만 닫힘 */ }
      paint();
    };
  };
  paint();
  const off = onChange(() => { if (!el.isConnected) { off(); return; } paint(); });
}

// ---------- 등록 ----------
window.addEventListener('beforeinstallprompt', (e) => {
  // 브라우저 기본 설치 띠 대신 우리 버튼에서 연다
  e.preventDefault();
  deferred = e;
  emit();
});
window.addEventListener('appinstalled', () => {
  deferred = null;
  emit();
});

/** 서비스 워커 등록 — HTTPS(또는 localhost)에서만 된다. */
export function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  const secure = location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname);
  if (!secure) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* 등록 실패해도 사이트는 그대로 돈다 */ });
  });
}
