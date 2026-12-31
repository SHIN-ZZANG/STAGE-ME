/* 앱 설치 — 안드로이드 앱(APK)만 나눠 준다. 홈 화면 웹앱(PWA)은 2026-12-31 에 없앴다.
   - 위쪽 메뉴 · 설정의 "앱 설치" → 가운데 창: 안드로이드(다운받기) · iOS(제작 중, 누를 수 없음)
   - 홈 위의 설치 띠는 안드로이드 휴대폰에서만(닫으면 30일 동안 안 보인다)
   - 앱(mobile/) 안에서는 아무것도 보이지 않는다(User-Agent 의 StageMeApp/1).
   - 예전에 PWA 로 설치해 둔 사람: 서비스 워커를 지우고(registerSW), 안드로이드면 새 앱을 권한다. */

import { html, raw, mount, ic, toast } from './core.js';

const UA = navigator.userAgent;
const IN_APP = /StageMeApp\//.test(UA);
export const isIOS = () => /iPhone|iPad|iPod/.test(UA) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = () => /Android/i.test(UA);
/** 예전 PWA 로 열었는지(홈 화면 아이콘) — 앱 안은 아니다. */
const isOldPwa = () => !IN_APP && (window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true);

/** 이미 앱 안이면 true(설정 화면이 "앱으로 열려 있음"을 보인다). */
export const isStandalone = () => IN_APP;

/** "앱 설치" 메뉴를 보일지 — 앱 안이 아니면 언제나. */
export const canInstall = () => !IN_APP;

/** 예전 PWA 시절 화면들이 부르던 것 — 이제 바뀌는 일이 없다. */
export function onChange() { return () => {}; }

const ANDROID = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M17.6 9.48l1.84-3.18a.38.38 0 0 0-.66-.38l-1.86 3.22a11.4 11.4 0 0 0-9.84 0L5.22 5.92a.38.38 0 0 0-.66.38L6.4 9.48A10.8 10.8 0 0 0 1 18h22a10.8 10.8 0 0 0-5.4-8.52zM7 15.25a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5zm10 0a1.25 1.25 0 1 1 0-2.5 1.25 1.25 0 0 1 0 2.5z"/></svg>';
const APPLE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M16.37 12.6c-.02-2.2 1.8-3.26 1.88-3.31a4.05 4.05 0 0 0-3.19-1.73c-1.36-.14-2.65.8-3.34.8-.69 0-1.75-.78-2.88-.76A4.27 4.27 0 0 0 5.24 9.8c-1.54 2.67-.39 6.62 1.1 8.79.73 1.06 1.6 2.25 2.74 2.2 1.1-.04 1.51-.71 2.84-.71 1.32 0 1.7.71 2.86.69 1.18-.02 1.93-1.08 2.65-2.14a9.4 9.4 0 0 0 1.2-2.47 3.83 3.83 0 0 1-2.26-3.56zM14.2 6.13A3.86 3.86 0 0 0 15.1 3.3a3.93 3.93 0 0 0-2.55 1.32 3.68 3.68 0 0 0-.92 2.73 3.25 3.25 0 0 0 2.57-1.22z"/></svg>';

let opened = null;

/** 가운데 창 — 안드로이드 · iOS 두 줄. 배경을 눌러도 닫히지 않고 닫기 · Esc(휴대폰 뒤로가기)로만 닫힌다. */
export function install() {
  if (IN_APP || opened) return;
  const back = document.createElement('div');
  back.className = 'dlg-backdrop';
  mount(back, html`<div class="dlg-box app-dl" role="dialog" aria-modal="true" aria-labelledby="appdl-t">
    <h3 class="dlg-title" id="appdl-t">STAGE-ME 앱 설치</h3>
    <div class="app-dl-row">
      <span class="os">${raw(ANDROID)}</span>
      <div class="grow"><b>안드로이드</b><div class="small muted" id="appdl-meta">위젯 · 백그라운드 재생</div></div>
      <a class="btn primary sm" id="appdl-get" href="/download/stage-me.apk" download>${ic('download')}다운받기</a>
    </div>
    <div class="app-dl-row off" aria-disabled="true">
      <span class="os">${raw(APPLE)}</span>
      <div class="grow"><b>iOS</b><div class="small muted">제작 중이에요. 사파리에서 그대로 이용해 주세요.</div></div>
      <button type="button" class="btn sm" disabled>제작 중</button>
    </div>
    <div class="small muted app-dl-help">받은 파일을 열고 "출처를 알 수 없는 앱 허용"을 켜면 설치돼요. <a href="/download/">설치 방법 자세히</a></div>
    <div class="dlg-btns"><button type="button" class="dlg-btn" data-close>닫기</button></div>
  </div>`);
  const close = () => {
    document.removeEventListener('keydown', onKey);
    back.remove();
    opened = null;
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  back.querySelector('[data-close]').addEventListener('click', close);
  back.querySelector('#appdl-get').addEventListener('click', (e) => {
    if (e.currentTarget.getAttribute('aria-disabled') === 'true') { e.preventDefault(); return; }
    toast('내려받은 stage-me.apk 를 열어 설치하세요.');
  });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(back);
  opened = back;
  back.querySelector('[data-close]').focus();

  // 서버에 APK 가 있는지 · 크기
  fetch('/download/info.json', { headers: { Accept: 'application/json' } })
    .then((r) => r.json())
    .then((j) => {
      if (!back.isConnected) return;
      const meta = back.querySelector('#appdl-meta');
      const get = back.querySelector('#appdl-get');
      if (!j?.data) {
        meta.textContent = '앱 파일을 준비하고 있어요.';
        get.setAttribute('aria-disabled', 'true');
        get.classList.add('disabled');
        get.removeAttribute('href');
        return;
      }
      meta.textContent = `위젯 · 백그라운드 재생 · ${j.data.version ? `v${j.data.version} · ` : ''}${(j.data.size / 1048576).toFixed(1)}MB`;
    })
    .catch(() => { /* 크기만 못 보일 뿐 */ });
}

/** 홈 위의 설치 띠 — 안드로이드 휴대폰(앱 밖)에서만. 예전 PWA 로 열었으면 새 앱으로 옮기라고 알린다. */
export function banner(el) {
  const KEY = 'sm_appdl_hide';
  let hidden = false;
  try { hidden = Number(localStorage.getItem(KEY) || 0) > Date.now(); } catch { /* 저장 막힘 */ }
  if (IN_APP || !isAndroid() || hidden) { mount(el, ''); return; }
  const old = isOldPwa();
  mount(el, html`<div class="install-bar">
    <img src="/icons/icon-96.png" alt="" width="40" height="40">
    <div class="grow"><b>${old ? '새 안드로이드 앱이 나왔어요' : 'STAGE-ME 안드로이드 앱'}</b>
      <div class="small muted">${old ? '위젯 · 백그라운드 재생이 돼요. 설치한 뒤 이 아이콘은 지워 주세요.' : '화면을 꺼도 계속 듣고, 홈 화면 위젯으로 조절해요.'}</div></div>
    <button class="btn primary sm" data-act="get">받기</button>
    <button class="icon-btn" data-act="close" aria-label="닫기">${ic('close')}</button></div>`);
  el.querySelector('[data-act=get]').onclick = install;
  el.querySelector('[data-act=close]').onclick = () => {
    try { localStorage.setItem(KEY, String(Date.now() + 30 * 864e5)); } catch { /* 이번만 닫힘 */ }
    mount(el, '');
  };
}

/** 예전 PWA 의 서비스 워커 · 캐시를 지운다(이제 쓰지 않는다). 서버의 /sw.js 도 스스로 해제하는 버전이다. */
export function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.getRegistrations()
    .then((regs) => Promise.all(regs.map((r) => r.unregister())))
    .catch(() => {});
  if (window.caches?.keys) {
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('stageme-')).map((k) => caches.delete(k)))).catch(() => {});
  }
}
