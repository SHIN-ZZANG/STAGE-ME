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

// ---------- 앱 업데이트 알림(안드로이드 앱 안에서만) ----------
/* 앱을 열면 지금 배포 중인 버전(/download/info.json)과 이 앱의 버전을 견준다. 새 버전이면 가운데 창.
   - v1.0.1 부터: 앱이 직접 받아 안드로이드 설치 화면을 띄운다(StagePlayer.update). 처음 한 번은 "이 출처 허용"이 필요하다.
   - v1.0: 앱에 appInfo · update 가 없다 — 그것으로 v1.0 을 알고, 브라우저로 내려받기 화면을 연다.
   - "나중에"는 그 버전을 하루 동안 다시 묻지 않는다. 억지로 막지는 않는다(필수 업데이트 없음). */
const LATER_KEY = 'sm_update_later';
const nativeCall = (m, o) => window.Capacitor.nativePromise('StagePlayer', m, o || {});

/** 버전 이름 견주기 — "1.0" = "1.0.0". a 가 크면 양수. */
function cmpVersion(a, b) {
  const x = String(a || '0').split('.').map(Number);
  const y = String(b || '0').split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d;
  }
  return 0;
}

let versionCache = null;

/** { mine: 이 앱 버전, info: 배포 중인 버전(없으면 null), newer: 새 버전이 있는지 } — 앱 밖이면 null. 화면을 연 동안 한 번만 묻는다. */
export function appVersion() {
  if (!IN_APP || !window.Capacitor?.nativePromise) return Promise.resolve(null);
  versionCache = versionCache || (async () => {
    // v1.0 은 appInfo 가 없다 — Capacitor 는 없는 메서드를 부르면 로그만 남기고 답하지 않으므로(약속이 끝나지 않는다)
    // 2초 안에 답이 없거나 실패하면 v1.0 으로 본다.
    const OLD = { versionName: '1.0', versionCode: 1, old: true };
    const [info, mine] = await Promise.all([
      fetch('/download/info.json', { headers: { Accept: 'application/json' } }).then((r) => r.json()).then((j) => j?.data || null).catch(() => null),
      Promise.race([
        nativeCall('appInfo').catch(() => OLD),
        new Promise((resolve) => { setTimeout(() => resolve(OLD), 2000); }),
      ]),
    ]);
    const newer = !!info && (info.versionCode && mine.versionCode ? info.versionCode > mine.versionCode : cmpVersion(info.version, mine.versionName) > 0);
    return { info, mine, newer };
  })();
  versionCache.catch(() => { versionCache = null; });
  return versionCache;
}

/** 설정 화면의 [업데이트] — "나중에"를 눌렀어도 연다. */
/** 잠금화면 플레이어(앱 v1.0.3 · versionCode 4 부터) — { enabled } 를 주면 바꾼다. 답 { enabled, allowed, status? }. */
export const LOCK_MIN_CODE = 4;
export function lockScreen(opts) {
  return Promise.race([
    nativeCall('lockScreen', opts),
    new Promise((_, reject) => { setTimeout(() => reject(new Error('앱이 답하지 않습니다.')), 3000); }),
  ]);
}

export function openUpdate(v) {
  if (!opened && v?.newer) showUpdate(v.info, v.mine);
}

export async function checkUpdate() {
  if (opened) return;
  try {
    const v = await appVersion();
    if (!v?.newer) return;
    try {
      const later = JSON.parse(localStorage.getItem(LATER_KEY) || 'null');
      if (later && later.v === v.info.version && later.until > Date.now()) return;
    } catch { /* 저장 막힘 — 매번 묻는다 */ }
    showUpdate(v.info, v.mine);
  } catch { /* 서버 · 앱 응답이 없으면 다음에 */ }
}

function showUpdate(info, mine) {
  const back = document.createElement('div');
  back.className = 'dlg-backdrop';
  mount(back, html`<div class="dlg-box app-dl app-up" role="dialog" aria-modal="true" aria-labelledby="appup-t">
    <h3 class="dlg-title" id="appup-t">새 버전이 나왔어요</h3>
    <div class="app-dl-row">
      <img src="/icons/icon-96.png" alt="" width="40" height="40" class="os">
      <div class="grow"><b>STAGE-ME v${info.version}</b>
        <div class="small muted">지금 v${mine.versionName} · ${(info.size / 1048576).toFixed(1)}MB</div></div>
    </div>
    ${info.note ? html`<p class="app-up-note">${info.note}</p>` : ''}
    <div class="progress hidden" id="appup-prog"><i></i></div>
    <p class="small muted app-up-msg" id="appup-msg">${mine.old ? '브라우저에서 새 앱을 받아 설치해 주세요. 지금 앱 위에 그대로 덮어 설치돼요.' : '받은 뒤 뜨는 설치 화면에서 "업데이트"를 누르면 돼요.'}</p>
    <div class="dlg-btns">
      <button type="button" class="dlg-btn" data-later>나중에</button>
      <button type="button" class="dlg-btn primary" data-go>업데이트</button>
    </div>
  </div>`);
  const go = back.querySelector('[data-go]');
  const msg = back.querySelector('#appup-msg');
  const prog = back.querySelector('#appup-prog');
  let sub = null;
  const close = () => {
    document.removeEventListener('keydown', onKey);
    sub?.then?.((h) => h?.remove?.()).catch?.(() => {});
    back.remove();
    opened = null;
  };
  const onKey = (e) => { if (e.key === 'Escape') later(); };
  const later = () => {
    try { localStorage.setItem(LATER_KEY, JSON.stringify({ v: info.version, until: Date.now() + 864e5 })); } catch { /* 이번만 */ }
    close();
  };
  back.querySelector('[data-later]').addEventListener('click', later);
  go.addEventListener('click', async () => {
    if (mine.old) {
      // v1.0: 앱이 intent: 주소를 기본 브라우저로 넘긴다(StagePlayerPlugin.shouldOverrideLoad)
      location.href = `intent://${location.host}/download/#Intent;scheme=https;end`;
      close();
      return;
    }
    go.disabled = true;
    go.textContent = '받는 중…';
    prog.classList.remove('hidden');
    sub = sub || Promise.resolve(window.Capacitor.addListener('StagePlayer', 'updateProgress', (p) => {
      prog.querySelector('i').style.width = `${Math.round((p?.ratio || 0) * 100)}%`;
    }));
    try {
      const r = await nativeCall('update', { url: `${location.origin}/download/stage-me.apk`, sha256: info.sha256 || '' });
      if (r?.status === 'permission') {
        msg.textContent = '설정에서 "이 출처의 앱 허용"을 켠 뒤 돌아와 다시 눌러 주세요(처음 한 번만).';
        go.textContent = '다시 업데이트';
      } else {
        prog.querySelector('i').style.width = '100%';
        msg.textContent = '설치 화면에서 "업데이트"를 눌러 주세요. 설치가 끝나면 앱이 새로 열려요.';
        go.textContent = '다시 받기';
      }
    } catch (err) {
      msg.textContent = `받지 못했어요. ${err?.message || ''}`.trim();
      go.textContent = '다시 시도';
      prog.classList.add('hidden');
    }
    go.disabled = false;
  });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(back);
  opened = back;
  go.focus();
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
