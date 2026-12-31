/* STAGE-ME 서비스 워커 — 주소가 /sw.js 여야 사이트 전체(/)를 맡는다.

   원칙
   - 화면(HTML) · JS · CSS 는 **언제나 네트워크 먼저**. 연결이 될 때는 늘 최신 파일을 쓴다 —
     캐시를 먼저 주면 배포한 새 화면이 안 보이고, 새 HTML 과 옛 JS 가 짝지어 조용히 깨진다.
     캐시는 오프라인일 때만 쓴다.
   - API(/api) · 재생 파일(/media) · 로그인(/auth) · 관리자 API 는 **손대지 않는다**(캐시 금지).
     재생 주소는 서명이 만료되고, 곡 파일은 휴대폰 저장 공간을 차지한다.
   - 다른 사이트 요청(카카오 등)도 손대지 않는다.
   - 오프라인에서 화면을 열면 /offline.html 을 보여 준다.

   새 버전: 이 파일이 바뀌면 브라우저가 새 워커를 설치한다. VERSION 을 올리면 앱 틀 캐시를 새로 받는다. */

const VERSION = 'v2';
const CACHE = `stageme-shell-${VERSION}`;

// 오프라인일 때도 열려야 하는 앱 틀
const SHELL = [
  '/offline.html',
  '/css/app.css',
  '/css/dialog.css',
  '/js/theme.js',
  '/js/dialog.js',
  '/icons/logo.png',
  '/icons/logo-dark.png',
  '/icons/icon-192.png',
  '/icons/favicon-96.png',
];

// 서비스 워커가 다루지 않는 길
const BYPASS = /^\/(api|admin\/api|media|auth|healthz)(\/|$)/;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(SHELL))
      // 기다리지 않고 바로 새 버전으로 — 옛 워커가 옛 파일을 붙잡고 있지 않게
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('stageme-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (BYPASS.test(url.pathname)) return;
  // 구간 요청(Range)은 브라우저에 맡긴다 — 영상 · 음원은 위에서 이미 빠지지만 혹시 모를 것까지
  if (req.headers.has('range')) return;

  // 화면 이동 — 네트워크 먼저, 끊겼으면 오프라인 화면
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(() => caches.match('/offline.html'))
    );
    return;
  }

  // 앱 틀(JS · CSS · 아이콘) — 네트워크 먼저, 받은 것은 캐시에 갱신, 끊겼으면 캐시
  if (/^\/(js|css|icons)\//.test(url.pathname) || url.pathname === '/manifest.webmanifest') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req).then((hit) => hit || Response.error()))
    );
  }
  // 그 밖(/img 의 올린 사진 등)은 브라우저 기본 캐시에 맡긴다(서버가 30일 immutable 로 준다).
});
