/* 홈 화면 앱(PWA)을 열 때의 로고 + 로딩 화면(stage-q 의 splash.js 와 같은 방식).
   body 맨 앞에서 막고 돈다 — 첫 칠 전에 덮어야 빈 화면이 비치지 않는다.
   - 앱으로 열었을 때(display-mode: standalone)만, 앱을 연 뒤 처음 한 번만(sessionStorage — 앱을 닫으면 비워진다).
     브라우저 탭에서는 띄우지 않는다.
   - 화면 준비가 끝나면(app.js 가 window.smSplashDone() 호출) 걷는다. 너무 빨리 깜빡이지 않게 최소 1.2초,
     서버가 느려도 갇히지 않게 최대 6초. */
(function () {
  var el = document.getElementById('app-splash');
  if (!el) return;
  var MIN_MS = 1200;
  var MAX_MS = 6000;
  try {
    var pwa = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    if (!pwa || sessionStorage.getItem('sm_splash')) { el.remove(); window.smSplashDone = function () {}; return; }
    sessionStorage.setItem('sm_splash', '1');
  } catch (e) {
    el.remove();
    window.smSplashDone = function () {};
    return;
  }
  el.hidden = false;
  var shownAt = Date.now();
  var gone = false;

  function hide() {
    if (gone) return;
    gone = true;
    el.classList.add('out');
    setTimeout(function () { el.remove(); }, 350);
  }
  window.smSplashDone = function () {
    setTimeout(hide, Math.max(0, MIN_MS - (Date.now() - shownAt)));
  };
  setTimeout(hide, MAX_MS);
})();
