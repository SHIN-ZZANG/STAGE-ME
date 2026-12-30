/* 저작권 신고 페이지(/copyright/) 양식. 비로그인도 낸다 — 서버가 연락처를 필수로 받는다. */
(function () {
  const form = document.getElementById('cr-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = document.getElementById('cr-url').value.trim();
    const m = /\/track\/(\d+)/.exec(url) || /^(\d+)$/.exec(url);
    if (!m) return window.dlg.alert('신고할 곡 주소를 확인해 주세요.\n예: https://stage-me.app/track/123');
    if (!document.getElementById('cr-agree').checked) return window.dlg.alert('확인 항목에 동의해 주세요.');
    const body = {
      targetType: 'TRACK', targetId: Number(m[1]), reason: 'COPYRIGHT',
      detail: document.getElementById('cr-detail').value, contact: document.getElementById('cr-contact').value,
    };
    try {
      const res = await fetch('/api/reports', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-SM': '1' }, body: JSON.stringify(body) });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.success) throw new Error(j?.error || `접수하지 못했습니다. (${res.status})`);
      await window.dlg.alert(`신고를 접수했습니다. (접수 번호 ${j.data.id})\n확인 후 적어 주신 연락처로 알려 드립니다.`, '접수 완료');
      form.reset();
    } catch (err) {
      window.dlg.alert(err.message, '알림');
    }
  });
})();
