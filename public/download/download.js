/* 앱 내려받기 — 서버에 APK 가 있는지 · 크기 · 올린 날을 보여 준다. 아이폰이면 안드로이드 전용이라고 알린다. */
(function () {
  var meta = document.getElementById('dl-meta');
  var btn = document.getElementById('dl-btn');
  var ua = navigator.userAgent;
  var ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (ios) document.getElementById('dl-ios').hidden = false;
  fetch('/download/info.json', { headers: { Accept: 'application/json' } })
    .then(function (r) { return r.json(); })
    .then(function (j) {
      var d = j && j.data;
      if (!d) { meta.textContent = '앱 파일을 준비하고 있어요. 조금 뒤에 다시 와 주세요.'; return; }
      var mb = (d.size / 1048576).toFixed(1);
      var day = new Date(d.updatedAt);
      meta.textContent = (d.version ? 'v' + d.version + ' · ' : '') + '안드로이드 8.0 이상 · ' + mb + 'MB · ' + day.getFullYear() + '.' + (day.getMonth() + 1) + '.' + day.getDate() + ' 업데이트';
      if (d.note) { var n = document.getElementById('dl-note'); n.textContent = '이번 버전: ' + d.note; n.hidden = false; }
      btn.hidden = false;
    })
    .catch(function () { meta.textContent = '앱 파일 정보를 불러오지 못했어요. 새로고침해 주세요.'; });
})();
