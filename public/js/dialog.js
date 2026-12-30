/* 공용 알림창 — window.alert / confirm / prompt 를 쓰지 않는다(node_rule 8항).
   dlg.alert(메시지, 제목) · await dlg.confirm(메시지, 제목, { danger, okLabel, cancelLabel }) → true/false
   한 번에 하나만 띄운다(대기열). Enter = 확인, Esc = 취소. 배경을 눌러도 닫히지 않는다.
   메시지는 textContent 로만 넣는다(XSS 방어). 줄바꿈은 \n 그대로 — CSS white-space: pre-line. */
(function () {
  let queue = Promise.resolve();

  function open({ title, message, buttons }) {
    return new Promise((resolve) => {
      const backdrop = document.createElement('div');
      backdrop.className = 'dlg-backdrop';

      const box = document.createElement('div');
      box.className = 'dlg-box';
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');

      if (title) {
        const h = document.createElement('h3');
        h.className = 'dlg-title';
        h.textContent = title;
        box.appendChild(h);
      }
      const p = document.createElement('p');
      p.className = 'dlg-msg';
      p.textContent = message;
      box.appendChild(p);

      const btnWrap = document.createElement('div');
      btnWrap.className = 'dlg-btns';
      let primaryBtn = null;
      buttons.forEach((b) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'dlg-btn' + (b.style ? ' ' + b.style : '');
        btn.textContent = b.label;
        btn.addEventListener('click', () => close(b.value));
        if (b.primary) primaryBtn = btn;
        btnWrap.appendChild(btn);
      });
      box.appendChild(btnWrap);
      backdrop.appendChild(box);

      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); close(buttons.find((b) => b.cancel)?.value ?? false); }
        if (e.key === 'Enter') { e.preventDefault(); close(buttons.find((b) => b.primary)?.value ?? true); }
      }
      function close(value) {
        document.removeEventListener('keydown', onKey, true);
        backdrop.remove();
        resolve(value);
      }
      document.addEventListener('keydown', onKey, true);
      document.body.appendChild(backdrop);
      (primaryBtn || btnWrap.firstChild).focus();
    });
  }

  function enqueue(opts) {
    const p = queue.then(() => open(opts));
    queue = p.catch(() => {});
    return p;
  }

  window.dlg = {
    alert(message, title = '알림') {
      return enqueue({ title, message, buttons: [{ label: '확인', value: true, primary: true, style: 'primary' }] });
    },
    confirm(message, title = '확인', { danger = false, okLabel = '확인', cancelLabel = '취소' } = {}) {
      return enqueue({
        title, message,
        buttons: [
          { label: cancelLabel, value: false, cancel: true },
          { label: okLabel, value: true, primary: true, style: danger ? 'danger' : 'primary' },
        ],
      });
    },
  };
})();
