/* 화면 테마 — 밝게(기본) · 어둡게 · 기기 설정 따르기. <head> 에서 CSS 보다 먼저 실린다(깜빡임 방지).
   고른 값은 이 브라우저에만 저장한다(localStorage sm_theme). 인라인 스크립트는 CSP 가 막아 파일로 둔다. */
(function () {
  var KEY = 'sm_theme';
  var CHOICES = ['light', 'dark', 'system'];
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function read() {
    try {
      var v = localStorage.getItem(KEY);
      return CHOICES.indexOf(v) === -1 ? 'light' : v;
    } catch (e) {
      return 'light';
    }
  }
  function resolve(choice) {
    if (choice === 'system') return mq && mq.matches ? 'dark' : 'light';
    return choice;
  }
  function apply() {
    var t = resolve(read());
    document.documentElement.setAttribute('data-theme', t);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'dark' ? '#1b1c20' : '#ffffff');
  }
  apply();
  if (mq && mq.addEventListener) mq.addEventListener('change', function () { if (read() === 'system') apply(); });

  window.smTheme = {
    /** 고른 값: light | dark | system */
    get: read,
    /** 지금 화면에 쓰는 값: light | dark */
    current: function () { return resolve(read()); },
    set: function (choice) {
      if (CHOICES.indexOf(choice) === -1) return;
      try { localStorage.setItem(KEY, choice); } catch (e) { /* 저장이 막혀도 이번 화면에는 적용 */ }
      if (CHOICES.indexOf(choice) !== -1) {
        document.documentElement.setAttribute('data-theme', resolve(choice));
        var meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.setAttribute('content', resolve(choice) === 'dark' ? '#1b1c20' : '#ffffff');
      }
      window.dispatchEvent(new Event('sm:theme'));
    },
  };
})();
