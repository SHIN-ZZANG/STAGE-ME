/* 서비스 워커 해제 — 홈 화면 웹앱(PWA)은 2026-12-31 에 없앴다(안드로이드는 전용 앱, mobile/).
   예전에 설치된 서비스 워커가 브라우저에 남아 있으면 업데이트 확인 때 이 파일을 받는다 →
   캐시를 비우고 스스로 해제한다. 요청은 가로채지 않는다(fetch 처리 없음 = 언제나 네트워크).
   몇 달 지나 남은 사람이 없으면 이 파일을 지워도 된다. */

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('stageme-')).map((k) => caches.delete(k)));
    await self.registration.unregister();
  })());
});
