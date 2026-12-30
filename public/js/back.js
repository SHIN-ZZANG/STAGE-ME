/* 휴대폰 뒤로가기 = 맨 위 창 닫기(stage-q 방식).
   창(시트 · 알림창 · 사진 자르기 · 재생 목록)이 뜨면 같은 주소로 방문 기록을 한 칸 쌓고, 뒤로가기로 그 칸이 걷히면 맨 위 창만 닫는다.
   창마다 코드를 넣지 않는다 — body 에 붙고 떨어지는 것을 지켜본다. 새 창도 아래 클래스를 쓰면 저절로 된다.

   버튼으로 닫으면 쌓은 칸이 남는다. 닫자마자 걷으면(history.back) 같은 순간 시작한 페이지 이동을 끊을 수 있어,
   남겨 두었다가 다음 화면으로 덮거나(pushPath) 뒤로가기 때 건너뛴다.

   기록 칸의 표시: { lb: 화면 칸 번호, layer: 그 위에 쌓인 몇 번째 창 }. 화면 칸 자체는 layer 가 없다. */

const queueEl = document.getElementById('queue');
const rawReplace = history.replaceState.bind(history);
const read = () => ({ key: history.state?.lb ?? null, layer: history.state?.layer || 0 });
const mark = ({ key, layer }) => (key === null ? {} : layer ? { lb: key, layer } : { lb: key });

let last = read();   // 지금 서 있는 칸

// 화면이 주소만 바꿀 때(검색어 · 탭) 칸 표시가 지워지지 않게 한다.
history.replaceState = (state, title, url) => rawReplace({ ...state, ...mark(last) }, title, url);

const queueOpen = () => !!queueEl && !queueEl.classList.contains('hidden');
const openCount = () => document.querySelectorAll('body > .sheet-backdrop, body > .dlg-backdrop').length + (queueOpen() ? 1 : 0);

function closeTop() {
  const sheets = document.querySelectorAll('body > .sheet-backdrop');
  const top = sheets[sheets.length - 1];
  if (document.querySelector('body > .dlg-backdrop') || top?.querySelector('.crop-sheet')) {
    // 확인 창은 Esc = 취소. 창끼리 Esc 의 임자를 이미 가린다.
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  } else if (top) top.click();   // 바깥 누름 = 닫기. Esc 는 겹친 시트를 한꺼번에 닫는다.
  else if (queueOpen()) queueEl.classList.add('hidden');
}

function sync() {
  const want = openCount();
  if (want <= last.layer) return;
  if (last.key === null) {
    last = { key: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, layer: 0 };
    rawReplace({ ...history.state, ...mark(last) }, '');
  }
  while (last.layer < want) {
    last = { key: last.key, layer: last.layer + 1 };
    history.pushState(mark(last), '');
  }
}

/** 새 화면으로 — 창 칸 위에 서 있으면 그 칸을 새 화면으로 덮는다. */
export function pushPath(url) {
  if (last.layer) rawReplace(null, '', url);
  else history.pushState(null, '', url);
  last = read();
}

/** popstate 가 먼저 부른다. 참이면 창을 닫았거나 남은 칸을 건너뛰는 중이라 화면을 다시 그리지 않는다. */
export function popLayer() {
  const prev = last;
  const now = read();
  last = now;
  if (now.key !== null && now.key === prev.key && now.layer < prev.layer) {
    if (openCount() > now.layer) {
      while (openCount() > now.layer) {
        const before = openCount();
        closeTop();
        if (openCount() >= before) break;   // 닫히지 않는 창 — 멈춘다
      }
      sync();
      return true;
    }
    // 버튼으로 이미 닫은 창의 칸 — 사용자는 이전 화면을 기대한다.
    history.go(-(now.layer + 1));
    return true;
  }
  // 앞으로 가기 · 다른 화면에서 돌아오며 밟은 창 칸 — 그 화면 칸까지 내려간다.
  if (now.layer) {
    last = { key: now.key, layer: 0 };
    history.go(-now.layer);
    return true;
  }
  return false;
}

export function init() {
  const seen = new MutationObserver(sync);
  seen.observe(document.body, { childList: true });
  if (queueEl) seen.observe(queueEl, { attributes: true, attributeFilter: ['class'] });
}
