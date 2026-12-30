/* 사진 자르기 창 — 고른 사진을 바로 올리지 않고, 틀 안에서 드래그 · 확대로 보일 부분을 고른다.
   cropImage(file, { shape: 'circle' | 'square', size: 512, title }) → JPEG Blob (취소하면 null)
   - 드래그(마우스 · 터치)로 옮기기, 두 손가락 · 휠 · 막대로 확대(1~4배), 화살표 키로 옮기기, +/- 로 확대
   - 틀은 언제나 사진으로 가득 찬다(빈 곳이 생기지 않게 위치를 묶는다)
   - 프로필 사진은 동그란 틀(실제 보이는 모양), 표지는 정사각형 틀 */

import { html, mount, ic, ApiError } from './core.js';

const MAX_ZOOM = 4;

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => { URL.revokeObjectURL(url); reject(new ApiError('이미지를 읽지 못했습니다. 다른 사진을 골라 주세요.', 400)); };
    img.src = url;
  });
}

export async function cropImage(file, { shape = 'square', size = 800, title } = {}) {
  if (!file || !/^image\//.test(file.type)) throw new ApiError('이미지 파일을 골라 주세요.', 400);
  const { img, url } = await loadImage(file);
  const W = img.naturalWidth;
  const H = img.naturalHeight;

  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'sheet-backdrop';
    const box = document.createElement('div');
    box.className = 'sheet crop-sheet';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    mount(box, html`
      <div class="head"><div><div class="t">${title || (shape === 'circle' ? '프로필 사진 자르기' : '표지 사진 자르기')}</div><div class="s">드래그로 옮기고, 확대해서 보일 부분을 맞춰 주세요.</div></div></div>
      <div class="crop-stage ${shape === 'circle' ? 'circle' : ''}" tabindex="0" aria-label="사진 위치 — 드래그하거나 화살표 키로 옮기기">
        <img alt="" draggable="false">
      </div>
      <div class="crop-zoom">
        <button type="button" class="icon-btn" data-z="-1" aria-label="축소">−</button>
        <input type="range" class="range" min="1" max="${MAX_ZOOM}" step="0.01" value="1" aria-label="확대">
        <button type="button" class="icon-btn" data-z="1" aria-label="확대">${ic('plus')}</button>
      </div>
      <div class="foot"><button type="button" class="btn ghost" data-act="cancel">취소</button><button type="button" class="btn primary" data-act="ok">적용</button></div>`);
    back.appendChild(box);
    document.body.appendChild(back);

    const stage = box.querySelector('.crop-stage');
    const im = stage.querySelector('img');
    const range = box.querySelector('.crop-zoom .range');
    im.src = url;

    let S = stage.clientWidth;          // 틀 한 변(CSS px)
    let base = Math.max(S / W, S / H);  // 틀을 가득 채우는 최소 배율
    let zoom = 1;
    let x = 0;                          // 사진 왼쪽 위의 틀 안 위치(px)
    let y = 0;
    const scale = () => base * zoom;

    function clamp() {
      const sw = W * scale();
      const sh = H * scale();
      x = Math.min(0, Math.max(S - sw, x));
      y = Math.min(0, Math.max(S - sh, y));
    }
    function paint() {
      clamp();
      im.style.width = `${W * scale()}px`;
      im.style.height = `${H * scale()}px`;
      im.style.transform = `translate(${x}px, ${y}px)`;
      range.value = String(zoom);
    }
    /** 틀 안의 한 점(px, py)을 고정한 채 배율을 바꾼다. */
    function zoomAt(z, px = S / 2, py = S / 2) {
      z = Math.min(MAX_ZOOM, Math.max(1, z));
      const ix = (px - x) / scale();
      const iy = (py - y) / scale();
      zoom = z;
      x = px - ix * scale();
      y = py - iy * scale();
      paint();
    }
    // 처음엔 가운데
    x = (S - W * scale()) / 2;
    y = (S - H * scale()) / 2;
    paint();

    // 창 크기가 바뀌면(휴대폰 회전) 지금 보이는 부분을 유지한 채 다시 맞춘다
    const ro = new ResizeObserver(() => {
      const nS = stage.clientWidth;
      if (!nS || nS === S) return;
      const cx = (S / 2 - x) / scale();
      const cy = (S / 2 - y) / scale();
      S = nS;
      base = Math.max(S / W, S / H);
      x = S / 2 - cx * scale();
      y = S / 2 - cy * scale();
      paint();
    });
    ro.observe(stage);

    // ---- 드래그 · 두 손가락 ----
    const pts = new Map();
    let last = null; // 손가락 한 개: { x, y } · 두 개: 가운데 점 + 두 손가락 사이 거리 { x, y, dist }
    const local = (e) => { const r = stage.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    function snapshot() {
      const ps = [...pts.values()];
      if (ps.length === 1) return { x: ps[0].x, y: ps[0].y };
      const [a, b] = ps;
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, dist: Math.hypot(a.x - b.x, a.y - b.y) };
    }
    stage.addEventListener('pointerdown', (e) => {
      stage.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, local(e));
      last = snapshot();
      stage.classList.add('grabbing');
    });
    stage.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, local(e));
      const now = snapshot();
      if (last) {
        // 옮긴 만큼 따라가고, 두 손가락이면 벌어진 비율만큼 그 가운데를 기준으로 확대
        x += now.x - last.x;
        y += now.y - last.y;
        if (now.dist && last.dist) zoomAt(zoom * (now.dist / last.dist), now.x, now.y);
        else paint();
      }
      last = now;
    });
    const up = (e) => {
      pts.delete(e.pointerId);
      last = pts.size ? snapshot() : null;
      if (!pts.size) stage.classList.remove('grabbing');
    };
    stage.addEventListener('pointerup', up);
    stage.addEventListener('pointercancel', up);
    stage.addEventListener('wheel', (e) => {
      e.preventDefault();
      const p = local(e);
      zoomAt(zoom * Math.exp(-e.deltaY * 0.0015), p.x, p.y);
    }, { passive: false });
    range.addEventListener('input', () => zoomAt(Number(range.value)));
    box.querySelectorAll('[data-z]').forEach((b) => b.addEventListener('click', () => zoomAt(zoom + Number(b.dataset.z) * 0.25)));

    // ---- 키보드 ----
    function onKey(e) {
      if (document.querySelector('.dlg-backdrop')) return;
      const step = e.shiftKey ? 30 : 8;
      if (e.key === 'Escape') { e.preventDefault(); close(null); }
      else if (e.key === 'Enter') { e.preventDefault(); apply(); }
      else if (e.target === stage && e.key.startsWith('Arrow')) {
        e.preventDefault();
        if (e.key === 'ArrowLeft') x += step;
        if (e.key === 'ArrowRight') x -= step;
        if (e.key === 'ArrowUp') y += step;
        if (e.key === 'ArrowDown') y -= step;
        paint();
      } else if (e.key === '+' || e.key === '=') zoomAt(zoom + 0.25);
      else if (e.key === '-') zoomAt(zoom - 0.25);
    }
    document.addEventListener('keydown', onKey, true);

    function close(v) {
      document.removeEventListener('keydown', onKey, true);
      ro.disconnect();
      back.remove();
      URL.revokeObjectURL(url);
      resolve(v);
    }
    function apply() {
      // 틀에 보이는 부분 = 원본의 (sx, sy)부터 한 변 sw 의 정사각형
      const sw = S / scale();
      const sx = -x / scale();
      const sy = -y / scale();
      const out = Math.max(1, Math.round(Math.min(size, sw)));
      const c = document.createElement('canvas');
      c.width = out;
      c.height = out;
      const g = c.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, out, out);
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, sx, sy, sw, sw, 0, 0, out, out);
      c.toBlob((b) => close(b), 'image/jpeg', 0.9);
    }
    box.querySelector('[data-act=cancel]').onclick = () => close(null);
    box.querySelector('[data-act=ok]').onclick = apply;
    // 바깥을 눌러도 닫지 않는다 — 맞추던 위치가 날아가지 않게(버튼 · Esc 로만)
    stage.focus();
  });
}
