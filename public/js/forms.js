/* 입력 화면 — 로그인 · 첫 로그인 추가 정보(온보딩) · 설정 · 곡 올리기. */

import { html, mount, ic, avatar, cover, state, isMember, get, post, patch, del, upload, toast, showError, pickFile, debounce, fmtTime, fmtBytes } from './core.js';
import { genreOptions, go, req } from './components.js';
import * as pwa from './install.js';
import { cropImage } from './cropper.js';
import { channelFields, readChannelFields } from './channels.js';

const $ = (root, sel) => root.querySelector(sel);

// ---------- 로그인 ----------
const LOGIN_ERRORS = {
  canceled: '카카오 로그인을 취소했습니다.',
  disabled: '카카오 로그인이 아직 설정되지 않았습니다. 운영자에게 문의해 주세요.',
  state: '로그인 시간이 지났습니다. 다시 시도해 주세요.',
  nocode: '카카오에서 로그인 정보를 받지 못했습니다. 다시 시도해 주세요.',
  failed: '카카오 로그인에 실패했습니다. 잠시 후 다시 시도해 주세요.',
  blocked: '이용이 정지된 계정입니다. 운영자에게 문의해 주세요.',
};
const IS_MOBILE = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

let kakaoSdk = null;
function loadKakaoSdk() {
  if (window.Kakao) return Promise.resolve();
  if (kakaoSdk) return kakaoSdk;
  kakaoSdk = new Promise((ok, no) => {
    const el = document.createElement('script');
    el.src = 'https://t1.kakaocdn.net/kakao_js_sdk/2.7.5/kakao.min.js';
    el.integrity = 'sha384-dok87au0gKqJdxs7msEdBPNnKSRT+/mhTVzq+qOhcL464zXwvcrpjeWvyj1kCdq6';
    el.crossOrigin = 'anonymous';
    el.onload = ok;
    el.onerror = (e) => { kakaoSdk = null; el.remove(); no(e); };
    document.head.appendChild(el);
  });
  return kakaoSdk;
}

export function login(view) {
  if (state.me) { go(state.me.status === 'ACTIVE' ? '/' : '/onboarding'); return; }
  document.title = '로그인 — STAGE-ME';
  const params = new URLSearchParams(location.search);
  const r = params.get('r') || '/';
  const err = LOGIN_ERRORS[params.get('e')];
  const href = `/auth/kakao?r=${encodeURIComponent(r)}`;
  mount(view, html`<div class="auth-wrap"><div class="auth-card">
    <img class="logo only-light" src="/icons/logo.png" alt="STAGE-ME"><img class="logo only-dark" src="/icons/logo-dark.png" alt="STAGE-ME">
    <p>내가 부른 노래로 만드는 나만의 음악앱.<br>카카오로 3초 만에 시작하세요.</p>
    ${err ? html`<div class="box small" style="margin-bottom:14px;color:var(--pink)">${err}</div>` : ''}
    ${state.kakao.enabled ? html`<a class="btn kakao lg block" id="kakao-btn" href="${href}" aria-label="카카오로 시작하기">${ic('kakao')}시작하기</a>`
      : html`<div class="box small">카카오 로그인이 아직 설정되지 않았습니다.</div>`}
    <div class="fine">처음이면 로그인 후 계정명 · 닉네임을 정합니다.<br>시작하면 <a href="/terms/">이용약관</a> · <a href="/privacy/">개인정보처리방침</a>에 동의하게 됩니다.</div>
  </div></div>`);

  /* 휴대폰은 카카오톡 앱으로 바로 — SDK 와 state 를 미리 받아 둬야 누르는 순간 앱이 열린다.
     안드로이드 앱(mobile/) 안도 같다: intent: 주소는 StagePlayerPlugin 이 열고, 결과는 SDK 가 이 화면에서 kauth 에 물어(code.json) 받는다. */
  if (IS_MOBILE && state.kakao.easy) {
    let easy = null;
    Promise.all([loadKakaoSdk(), fetch(`/auth/kakao/prepare?r=${encodeURIComponent(r)}`).then((x) => x.json())])
      .then(([, j]) => { if (j?.success) easy = j.data; })
      .catch(() => { /* 웹 로그인으로 간다 */ });
    $(view, '#kakao-btn')?.addEventListener('click', (e) => {
      if (!easy || !window.Kakao) return;
      e.preventDefault();
      if (!window.Kakao.isInitialized()) window.Kakao.init(easy.jsKey);
      const p = window.Kakao.Auth.authorize({ redirectUri: easy.redirectUri, state: easy.state });
      if (p?.catch) p.catch(() => window.dlg.alert('카카오 로그인에 실패했습니다. 잠시 후 다시 시도해 주세요.'));
    });
  }
}

// ---------- 공용: 중복 확인 칸 ----------
/** 입력할 때마다(0.4초 뒤) 서버에 중복 · 규칙을 묻고 칸 아래에 알린다. ok() 로 마지막 결과를 본다. */
function liveCheck(input, msgEl, what, { initial } = {}) {
  let last = { value: null, ok: false };
  const run = debounce(async () => {
    const value = input.value;
    if (initial !== undefined && value.trim() === initial) { last = { value, ok: true }; msgEl.textContent = ''; msgEl.className = 'msg'; return; }
    if (!value.trim()) { last = { value, ok: false }; msgEl.textContent = ''; return; }
    try {
      const r = await get(`/api/check/${what}?value=${encodeURIComponent(value)}`);
      if (input.value !== value) return;
      last = { value, ok: r.ok };
      msgEl.textContent = r.message;
      msgEl.className = `msg ${r.ok ? 'ok' : 'bad'}`;
    } catch (err) {
      msgEl.textContent = err.message;
      msgEl.className = 'msg bad';
    }
  }, 400);
  input.addEventListener('input', () => { last = { value: null, ok: false }; msgEl.textContent = '확인 중…'; msgEl.className = 'msg'; run(); });
  return { ok: () => last.ok && last.value === input.value };
}

/** 장르 칩(최대 5개). selected 는 Set. */
function genrePicker(el, selected, max = 5) {
  const paint = () => {
    mount(el, html`<div class="chips">${state.genres.map((g) => html`<button type="button" class="chip ${selected.has(g.id) ? 'on' : ''}" data-g="${g.id}">${g.name}</button>`)}</div>
      <div class="hint">${selected.size}/${max}개 선택</div>`);
  };
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-g]');
    if (!b) return;
    const id = Number(b.dataset.g);
    if (selected.has(id)) selected.delete(id);
    else if (selected.size >= max) { window.dlg.alert(`장르는 최대 ${max}개까지 고를 수 있습니다.`); return; }
    else selected.add(id);
    paint();
  });
  paint();
}

/** 프로필 사진 고르기 — 고르는 즉시 올린다(가입 중에도). */
function avatarPicker(el, user, onChange) {
  const paint = () => {
    mount(el, html`<div class="avatar-pick">${avatar(user, 84)}<div class="chips"><button type="button" class="btn sm" data-act="pick">${ic('image')}사진 ${user.avatarUrl ? '바꾸기' : '올리기'}</button>${user.avatarUrl ? html`<button type="button" class="btn sm ghost" data-act="remove">지우기</button>` : ''}</div></div>`);
  };
  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    try {
      if (b.dataset.act === 'pick') {
        const f = await pickFile('image/*');
        if (!f) return;
        const blob = await cropImage(f, { shape: 'circle', size: 512 });
        if (!blob) return;
        b.disabled = true;
        const r = await upload('/api/me/avatar', blob);
        user.avatarUrl = r.avatarUrl;
      } else {
        await del('/api/me/avatar');
        user.avatarUrl = null;
      }
      if (state.me) state.me.avatarUrl = user.avatarUrl;
      paint();
      onChange?.();
    } catch (err) { showError(err); paint(); }
  });
  paint();
}

// ---------- 첫 로그인 추가 정보 ----------
export function onboarding(view) {
  if (!state.me) { go('/login?r=/onboarding'); return; }
  if (state.me.status === 'ACTIVE') { go('/'); return; }
  document.title = '시작하기 — STAGE-ME';
  const back = new URLSearchParams(location.search).get('r') || '/';
  const selected = new Set();
  const user = { avatarUrl: state.me.avatarUrl, nickname: '' };
  mount(view, html`
    <h1 class="page">나만의 음악앱 만들기</h1>
    <p class="sub" style="margin-top:-8px">한 번만 입력하면 됩니다. 계정명은 내 주소가 되고 나중에 바꿀 수 없어요.</p>
    <form class="form" id="ob-form" novalidate>
      <div class="field"><span class="label">프로필 사진 <span class="muted small">(선택)</span></span><div id="ob-avatar"></div></div>
      <div class="field">
        <label for="ob-handle">계정명</label>
        <div class="input-prefix"><span>stage-me.app/@</span><input class="input" id="ob-handle" maxlength="20" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="shinzzang"></div>
        <div class="msg" id="ob-handle-msg"></div>
        <div class="hint">영문 소문자 · 숫자 · 밑줄(_), 영문으로 시작, 3~20자. <b>바꿀 수 없습니다.</b></div>
      </div>
      <div class="field">
        <label for="ob-nick">닉네임</label>
        <input class="input" id="ob-nick" maxlength="12" autocomplete="off" placeholder="화면에 보이는 이름">
        <div class="msg" id="ob-nick-msg"></div>
        <div class="hint">한글 · 영문 · 숫자 2~12자. 다른 사람과 같은 닉네임은 쓸 수 없습니다. 30일에 한 번 바꿀 수 있어요.</div>
      </div>
      <div class="field"><span class="label">내 장르 <span class="muted small">(1~5개)</span></span><div id="ob-genres"></div></div>
      <div class="field"><label for="ob-bio">소개 <span class="muted small">(선택)</span></label><textarea class="input" id="ob-bio" maxlength="300" rows="3" placeholder="어떤 노래를 부르는지 소개해 주세요."></textarea></div>
      <label class="check"><input type="checkbox" id="ob-age14"><span>만 14세 이상입니다.</span></label>
      <label class="check"><input type="checkbox" id="ob-agree"><span><a href="/terms/" target="_blank" style="text-decoration:underline">이용약관</a>과 <a href="/privacy/" target="_blank" style="text-decoration:underline">개인정보처리방침</a>에 동의합니다. 내가 올리는 곡의 저작권 책임이 나에게 있음을 이해합니다.</span></label>
      <div class="actions" style="justify-content:flex-start"><button class="btn primary lg" type="submit" id="ob-submit">시작하기</button><button class="btn ghost" type="button" id="ob-cancel">가입 취소</button></div>
    </form>`);
  avatarPicker($(view, '#ob-avatar'), user);
  const hInput = $(view, '#ob-handle');
  hInput.addEventListener('input', () => { const v = hInput.value.toLowerCase().replace(/\s/g, ''); if (v !== hInput.value) hInput.value = v; });
  const hc = liveCheck(hInput, $(view, '#ob-handle-msg'), 'handle');
  const nc = liveCheck($(view, '#ob-nick'), $(view, '#ob-nick-msg'), 'nickname');
  genrePicker($(view, '#ob-genres'), selected);

  $(view, '#ob-cancel').onclick = async () => {
    if (!(await window.dlg.confirm('가입을 취소할까요?\n카카오 연결도 끊고 기록을 지웁니다.', '가입 취소', { danger: true, okLabel: '가입 취소' }))) return;
    try { await del('/api/me', {}); location.href = '/'; } catch (err) { showError(err); }
  };
  $(view, '#ob-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const handle = hInput.value.trim();
    const nickname = $(view, '#ob-nick').value;
    if (!handle) return window.dlg.alert('계정명을 입력해 주세요.');
    if (!nickname.trim()) return window.dlg.alert('닉네임을 입력해 주세요.');
    if (!selected.size) return window.dlg.alert('내 장르를 1개 이상 골라 주세요.');
    if (!$(view, '#ob-age14').checked) return window.dlg.alert('만 14세 이상만 가입할 수 있습니다.');
    if (!$(view, '#ob-agree').checked) return window.dlg.alert('이용약관 · 개인정보처리방침에 동의해 주세요.');
    if (!hc.ok() || !nc.ok()) {
      // 확인이 아직이거나 실패 — 서버가 다시 판정하므로 그대로 보내되, 실패 문구가 있으면 먼저 알린다.
      const bad = view.querySelector('.msg.bad');
      if (bad) return window.dlg.alert(bad.textContent);
    }
    if (!(await window.dlg.confirm(`계정명을 '@${handle}' 로 정할까요?\n계정명은 나중에 바꿀 수 없습니다.`, '계정명 확인'))) return;
    const btn = $(view, '#ob-submit');
    btn.disabled = true;
    try {
      await post('/api/onboarding', { handle, nickname, genreIds: [...selected], bio: $(view, '#ob-bio').value, agree: true, age14: true });
      await window.dlg.alert('나만의 음악앱이 생겼어요!\n이제 내가 부른 노래를 올려 보세요.', '환영합니다');
      location.href = back && back !== '/' ? back : '/upload';
    } catch (err) {
      btn.disabled = false;
      showError(err);
    }
  });
}

// ---------- 설정 ----------
// 테마가 바뀌면(설정 칩 · 위쪽 버튼 · 기기 설정) 설정 화면의 칩 표시를 맞춘다. 화면마다 붙이면 쌓이므로 한 번만.
window.addEventListener('sm:theme', () => {
  document.querySelectorAll('[data-theme-choice]').forEach((b) => b.classList.toggle('on', b.dataset.themeChoice === window.smTheme?.get()));
});

export function settings(view) {
  if (!isMember()) { go('/login?r=/settings'); return; }
  document.title = '설정 — STAGE-ME';
  const me = state.me;
  const selected = new Set(me.genreIds || []);
  const user = { avatarUrl: me.avatarUrl, nickname: me.nickname };
  mount(view, html`
    <h1 class="page">설정</h1>
    <form class="form" id="st-form" novalidate>
      <div class="field"><span class="label">프로필 사진</span><div id="st-avatar"></div></div>
      <div class="field"><label for="st-handle">계정명</label><div class="input-prefix"><span>stage-me.app/@</span><input class="input" id="st-handle" value="${me.handle}" readonly></div><div class="hint">계정명은 내 주소라 바꿀 수 없습니다.</div></div>
      <div class="field"><label for="st-nick">닉네임</label><input class="input" id="st-nick" maxlength="12" value="${me.nickname}"><div class="msg" id="st-nick-msg"></div><div class="hint">30일에 한 번 바꿀 수 있습니다.</div></div>
      <div class="field"><span class="label">내 장르 <span class="muted small">(1~5개)</span></span><div id="st-genres"></div></div>
      <div class="field"><label for="st-bio">소개</label><textarea class="input" id="st-bio" maxlength="300" rows="3">${me.bio || ''}</textarea></div>
      <div class="field"><span class="label">내 채널 <span class="muted small">(선택)</span></span>${channelFields(me.channels)}<div class="hint">내 프로필에 버튼으로 보입니다. 본인 채널만 넣어 주세요.</div></div>
      <label class="switch"><span><b>계정 비공개</b><div class="muted small">켜면 검색에 나오지 않고, 내 프로필 · 플레이리스트 · 곡을 다른 사람이 볼 수 없습니다. 남의 플레이리스트에 담긴 내 곡도 재생되지 않습니다.</div></span><input type="checkbox" id="st-private" ${me.isPrivate ? 'checked' : ''}></label>
      <div class="actions" style="justify-content:flex-start"><button class="btn primary" type="submit">저장</button><a class="btn ghost" href="/@${me.handle}">내 프로필 보기</a></div>
    </form>
    <section class="section box" style="max-width:560px">
      <div class="section-head"><h2 style="font-size:17px">화면 테마</h2></div>
      <div class="chips" id="st-theme">${[['light', '밝게'], ['dark', '어둡게'], ['system', '기기 설정 따르기']].map(([k, n]) => html`<button type="button" class="chip ${window.smTheme?.get() === k ? 'on' : ''}" data-theme-choice="${k}">${n}</button>`)}</div>
      <div class="hint muted small" style="margin-top:8px">이 기기(브라우저)에만 저장됩니다. 위쪽의 해 · 달 버튼으로도 바로 바꿀 수 있습니다.</div>
    </section>
    <section class="section box" style="max-width:560px">
      <div class="section-head"><h2 style="font-size:17px">${pwa.isStandalone() ? '앱 정보' : '앱 설치'}</h2></div>
      ${pwa.isStandalone() ? html`<div class="app-ver" id="st-appver"><div class="grow"><b>앱 버전</b><div class="small muted" id="st-appver-t">확인하는 중…</div></div></div>`
        : html`<div class="small muted" style="margin-bottom:10px">안드로이드 앱은 화면을 꺼도 계속 듣고, 홈 화면 위젯으로 재생을 조절할 수 있어요. 아이폰 앱은 제작 중입니다.</div>
          <button type="button" class="btn ghost" id="st-install">${ic('download')}앱 설치</button>`}
    </section>
    <section class="section box" style="max-width:560px">
      <div class="section-head"><h2 style="font-size:17px">계정</h2></div>
      <div class="actions" style="justify-content:flex-start;margin:0"><button class="btn ghost" id="st-logout">${ic('logout')}로그아웃</button><button class="btn danger" id="st-withdraw">회원 탈퇴</button></div>
    </section>`);
  avatarPicker($(view, '#st-avatar'), user, () => window.dispatchEvent(new Event('sm:me')));
  liveCheck($(view, '#st-nick'), $(view, '#st-nick-msg'), 'nickname', { initial: me.nickname });
  genrePicker($(view, '#st-genres'), selected);

  $(view, '#st-install')?.addEventListener('click', () => pwa.install());
  // 앱 안 — 지금 버전 · 새 버전(install.js appVersion). v1.0 은 버전을 알려 주지 못해 1.0 으로 본다.
  if (pwa.isStandalone()) {
    pwa.appVersion().then((v) => {
      const box = $(view, '#st-appver');
      if (!box?.isConnected) return;
      if (!v) { $(view, '#st-appver-t').textContent = '확인하지 못했어요.'; return; }
      mount(box, v.newer
        ? html`<div class="grow"><b>앱 버전 v${v.mine.versionName}</b><div class="small muted">새 버전 v${v.info.version} 이 나왔어요.</div></div>
            <button type="button" class="btn primary sm" id="st-update">${ic('download')}업데이트</button>`
        : html`<div class="grow"><b>앱 버전 v${v.mine.versionName}</b><div class="small muted">${v.info ? '최신 버전이에요. ✓' : '지금 앱으로 열려 있어요. ✓'}</div></div>`);
      $(view, '#st-update')?.addEventListener('click', () => pwa.openUpdate(v));
      if (v.mine.versionCode >= pwa.LOCK_MIN_CODE) lockSetting(box);
    });
  }

  // 화면 테마 — 고르는 즉시 바뀐다(저장 버튼과 무관). 칩 색은 아래 모듈 수준 리스너가 맞춘다.
  $(view, '#st-theme').addEventListener('click', (e) => {
    const b = e.target.closest('[data-theme-choice]');
    if (b) window.smTheme?.set(b.dataset.themeChoice);
  });

  $(view, '#st-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!selected.size) return window.dlg.alert('내 장르를 1개 이상 골라 주세요.');
    const isPrivate = $(view, '#st-private').checked;
    if (isPrivate && !me.isPrivate && !(await window.dlg.confirm('계정을 비공개로 바꿀까요?\n검색 · 프로필에서 사라지고, 다른 사람의 플레이리스트에 담긴 내 곡도 재생되지 않습니다.', '계정 비공개'))) return;
    try {
      await patch('/api/me', { nickname: $(view, '#st-nick').value, bio: $(view, '#st-bio').value, channels: readChannelFields(view), genreIds: [...selected], isPrivate });
      toast('저장했습니다.');
      window.dispatchEvent(new Event('sm:me'));
    } catch (err) { showError(err); }
  });
  $(view, '#st-logout').onclick = async () => {
    try { await post('/api/auth/logout'); } catch { /* 쿠키만 지우면 된다 */ }
    location.href = '/';
  };
  $(view, '#st-withdraw').onclick = async () => {
    const ok = await window.dlg.confirm('탈퇴하면 올린 곡 · 플레이리스트 · 좋아요 · 팔로우가 모두 지워지고 되돌릴 수 없습니다.\n다른 사람의 플레이리스트에 담긴 내 곡도 사라집니다.', '회원 탈퇴', { danger: true, okLabel: '계속' });
    if (!ok) return;
    const { sheet } = await import('./components.js');
    sheet(html`<div class="head"><div><div class="t">회원 탈퇴 확인</div><div class="s">확인을 위해 계정명을 입력해 주세요.</div></div></div>
      <div class="body"><input class="input" id="wd-handle" placeholder="${me.handle}" autocomplete="off" autofocus></div>
      <div class="foot"><button class="btn ghost" data-act="cancel">취소</button><button class="btn danger" data-act="ok">탈퇴</button></div>`, (box, close) => {
      box.querySelector('[data-act=cancel]').onclick = () => close();
      box.querySelector('[data-act=ok]').onclick = async () => {
        try {
          await del('/api/me', { confirmHandle: box.querySelector('#wd-handle').value });
          close();
          await window.dlg.alert('탈퇴했습니다. 그동안 이용해 주셔서 감사합니다.');
          location.href = '/';
        } catch (err) { showError(err); }
      };
    });
  };
}

/* 잠금화면 플레이어(앱 v1.0.3 부터) — 재생 중 화면을 끄면 잠금화면 위에 표지 · 버튼 · 재생 목록이 뜬다(멜론처럼).
   잠금화면 위에 띄우려면 안드로이드의 "다른 앱 위에 표시" 허용이 필요하다 — 켜면 그 설정 화면을 열고, 돌아오면 다시 묻는다. */
function lockSetting(after) {
  const wrap = document.createElement('div');
  wrap.className = 'lock-set';
  after.after(wrap);
  const paint = (st) => {
    if (!wrap.isConnected) return;
    const need = st.enabled && !st.allowed;
    mount(wrap, html`<label class="switch"><span><b>잠금화면 플레이어</b><div class="muted small">노래를 듣다가 화면을 끄면 잠금화면에 표지와 재생 버튼 · 재생 목록이 보여요. 위로 밀면 닫히고, 기기 잠금은 그대로예요.</div></span><input type="checkbox" id="st-lock" ${st.enabled ? 'checked' : ''}></label>
      ${need ? html`<div class="lock-need small"><span>잠금화면에 띄우려면 <b>다른 앱 위에 표시</b>를 허용해 주세요.</span><button type="button" class="btn sm" id="st-lock-perm">허용하러 가기</button></div>` : ''}`);
    $(wrap, '#st-lock').addEventListener('change', (e) => set(e.target.checked));
    $(wrap, '#st-lock-perm')?.addEventListener('click', () => set(true));
  };
  const set = (on) => pwa.lockScreen({ enabled: on }).then(paint).catch((err) => { showError(err); refresh(); });
  const refresh = () => pwa.lockScreen().then(paint).catch(() => { wrap.remove(); });
  // 설정 화면에서 허용하고 돌아오면 다시 본다
  const onVis = () => { if (!wrap.isConnected) { document.removeEventListener('visibilitychange', onVis); return; } if (!document.hidden) refresh(); };
  document.addEventListener('visibilitychange', onVis);
  refresh();
}

// ---------- 곡 올리기 ----------
/* 음원만 올린다. 영상 · wav · flac 을 고르면 서버가 mp3 로 바꾼다(유튜브 링크는 받지 않는다).
   파일을 고르는 즉시 올리고 변환을 시작한다 — 사용자가 곡 정보를 쓰는 동안 끝난다.
   변환이 덜 끝났는데 올리기를 누르면, 끝나는 대로 이어서 등록한다. */
const MEDIA_ACCEPT = 'audio/*,video/*,.mp3,.m4a,.wav,.flac,.ogg,.aif,.aiff,.mp4,.mov,.webm,.mkv,.avi';
const isVideoFile = (f) => /^video\//.test(f.type) || /\.(mp4|mov|webm|mkv|avi)$/i.test(f.name);

export async function uploadView(view) {
  if (!isMember()) { go('/login?r=/upload'); return; }
  document.title = '곡 올리기 — STAGE-ME';
  const want = Number(new URLSearchParams(location.search).get('playlist')) || 0;
  let lists = [];
  try { lists = await get('/api/me/playlists'); } catch (err) { showError(err); }
  const L = state.limits;
  let workType = 'COVER';

  mount(view, html`
    <h1 class="page">곡 올리기</h1>
    <form class="form" id="up-form" novalidate>
      <div class="field"><span class="label">음원 파일 ${req()}</span><div id="up-file"></div>
        <div class="hint">영상(mp4 · mov 등)을 올리면 소리만 뽑아 음원(mp3)으로 저장합니다. wav · flac 도 mp3 로 바꿔 둡니다.</div>
        <details class="more-fields"><summary>유튜브에 올린 내 노래가 있나요?</summary>
          <ol><li>PC에서 유튜브 스튜디오(studio.youtube.com)의 콘텐츠를 엽니다.</li><li>영상의 ⋮ 메뉴에서 다운로드를 누릅니다.</li><li>받은 mp4 파일을 여기에 올립니다. 유튜브 주소로는 올릴 수 없습니다.</li></ol></details></div>
      <div class="field"><span class="label">표지 사진 <span class="muted small">(선택)</span></span><div id="up-cover"></div>
        <div class="hint">고르지 않으면 영상의 한 장면이나 음원에 들어 있는 앨범 그림을 씁니다. 나중에 곡 정보 수정에서 바꿀 수 있어요.</div></div>
      <div class="field"><label for="up-title">곡 제목 ${req()}</label><input class="input" id="up-title" maxlength="100" placeholder="예: 밤편지 (cover)"></div>
      <div class="field"><span class="label">어떤 곡인가요? ${req()}</span>
        <div class="seg two" id="up-work">
          <button type="button" data-w="COVER" class="on">${ic('music')}커버곡<span class="small muted">다른 사람의 노래를 불렀어요</span></button>
          <button type="button" data-w="ORIGINAL">${ic('edit')}자작곡<span class="small muted">내가 만든 노래예요</span></button>
        </div></div>
      <div id="up-orig" class="orig-fields">
        <div class="row2">
          <div class="field"><label for="up-otitle">원곡 제목 <span class="muted small">(선택)</span></label><input class="input" id="up-otitle" maxlength="100" placeholder="예: 밤편지"></div>
          <div class="field"><label for="up-artist">원곡 가수 <span class="muted small">(선택)</span></label><input class="input" id="up-artist" maxlength="100" placeholder="예: 아이유"></div>
        </div>
        <details class="more-fields"><summary>작사 · 작곡도 적기 <span class="muted">(선택)</span></summary>
          <div class="row2">
            <div class="field"><label for="up-lyr">작사</label><input class="input" id="up-lyr" maxlength="100"></div>
            <div class="field"><label for="up-comp">작곡</label><input class="input" id="up-comp" maxlength="100"></div>
          </div></details>
      </div>
      <div class="field"><label for="up-genre">장르 ${req()}</label><select class="input" id="up-genre">${genreOptions(state.me.genreIds?.[0])}</select></div>
      <div class="field"><label for="up-pl">담을 플레이리스트 ${req()}</label><select class="input" id="up-pl">${lists.length ? '' : html`<option value="new" selected>새 플레이리스트: ${state.me.nickname}의 플레이리스트</option>`}${lists.map((p) => html`<option value="${p.id}" ${(want ? want === p.id : lists[0]?.id === p.id) ? 'selected' : ''}>${p.title}</option>`)}</select></div>
      <div class="field"><label for="up-desc">설명 <span class="muted small">(선택)</span></label><textarea class="input" id="up-desc" maxlength="1000" rows="3"></textarea></div>
      <label class="switch"><span><b>공개</b><div class="muted small">끄면 나만 듣습니다. 다른 사람이 검색하거나 플레이리스트에 담을 수 없습니다.</div></span><input type="checkbox" id="up-public" checked></label>
      <div class="small muted" id="up-rights-text"></div>
      <div class="actions" style="justify-content:flex-start"><button class="btn primary lg" type="submit" id="up-submit">올리기</button><span class="small muted" id="up-wait"></span></div>
    </form>`);

  const form = $(view, '#up-form');
  const titleEl = $(view, '#up-title');
  const fileEl = $(view, '#up-file');
  const alive = () => document.body.contains(form);

  // ---- 파일: 고르면 바로 올리고 변환 상태를 본다 ----
  // up = { file, phase: 'sending' | 'CONVERTING' | 'READY' | 'FAILED', sent, progress, id, error, durationSec, coverUrl }
  let up = null;
  let sendCtl = null;
  let pollTimer = null;
  const waiters = new Set(); // 변환이 끝나길 기다리는 올리기 버튼

  const settle = () => { if (up && ['READY', 'FAILED'].includes(up.phase)) { for (const w of waiters) w(); waiters.clear(); } };
  const paintFile = () => {
    if (!up) {
      mount(fileEl, html`<div class="dropzone" id="up-drop" tabindex="0" role="button"><b>파일을 끌어다 놓거나 눌러서 고르세요</b>
        <div class="small">음원(mp3 · m4a · wav · flac) 또는 영상(mp4 · mov) · ${L.mediaMB}MB · ${L.maxMinutes}분까지</div></div>`);
    } else {
      const f = up.file;
      const pct = up.phase === 'sending' ? up.sent : up.phase === 'CONVERTING' ? up.progress : 100;
      const state2 = {
        sending: `올리는 중… ${Math.round(up.sent)}%`,
        CONVERTING: up.progress ? `음원으로 바꾸는 중… ${up.progress}%` : (isVideoFile(f) ? '영상에서 소리를 뽑는 중…' : '음원 확인 중…'),
        READY: `준비됐어요 · ${fmtTime(up.durationSec)}${isVideoFile(f) ? ' · 영상에서 음원으로 바꿈' : ''}`,
        FAILED: up.error || '올리지 못했습니다.',
      }[up.phase];
      mount(fileEl, html`<div class="up-file ${up.phase === 'FAILED' ? 'bad' : up.phase === 'READY' ? 'ok' : ''}">
        <div class="up-file-row">${ic(isVideoFile(f) ? 'video' : 'music')}<div class="grow"><b>${f.name}</b><div class="small muted">${fmtBytes(f.size)}</div></div>
          <button type="button" class="btn sm ghost" id="up-change">${up.phase === 'FAILED' ? '다른 파일' : '바꾸기'}</button></div>
        ${up.phase !== 'FAILED' ? html`<div class="progress"><i style="width:${pct}%"></i></div>` : ''}
        <div class="small up-file-state">${up.phase === 'READY' ? ic('check') : ''}${state2}</div></div>`);
    }
    const drop = $(fileEl, '#up-drop');
    if (drop) {
      drop.addEventListener('click', async () => take(await pickFile(MEDIA_ACCEPT)));
      drop.addEventListener('keydown', async (e) => { if (e.key === 'Enter') take(await pickFile(MEDIA_ACCEPT)); });
      drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
      drop.addEventListener('dragleave', () => drop.classList.remove('over'));
      drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); take(e.dataTransfer.files?.[0]); });
    }
    $(fileEl, '#up-change')?.addEventListener('click', async () => take(await pickFile(MEDIA_ACCEPT)));
  };

  /** 올리던 · 올린 파일을 버린다(다른 파일로 바꿀 때 · 화면을 떠날 때). */
  const dropUpload = () => {
    sendCtl?.abort();
    sendCtl = null;
    clearTimeout(pollTimer);
    if (up?.id) del(`/api/uploads/${up.id}`).catch(() => {});
    up = null;
  };

  const poll = async () => {
    if (!up?.id || !alive()) return;
    const mine = up;
    try {
      const r = await get(`/api/uploads/${up.id}`);
      if (up !== mine) return;
      Object.assign(up, { phase: r.status, progress: r.progress, error: r.error, durationSec: r.durationSec, coverUrl: r.coverUrl });
    } catch (err) {
      if (up !== mine) return;
      Object.assign(up, { phase: 'FAILED', error: err.message });
    }
    paintFile();
    paintCover();
    settle();
    if (up.phase === 'CONVERTING') pollTimer = setTimeout(poll, 1000);
  };

  const take = async (f) => {
    if (!f) return;
    if (f.size > L.mediaMB * 1048576) return window.dlg.alert(`파일이 너무 큽니다. ${L.mediaMB}MB 까지 올릴 수 있습니다.`);
    if (f.type && !/^(audio|video)\//.test(f.type)) return window.dlg.alert('음원 · 영상 파일만 올릴 수 있습니다.');
    dropUpload();
    const mine = { file: f, phase: 'sending', sent: 0, progress: 0 };
    up = mine;
    if (!titleEl.value) titleEl.value = f.name.replace(/\.[^.]+$/, '').slice(0, 100);
    paintFile();
    paintCover();
    sendCtl = new AbortController();
    try {
      const r = await upload('/api/uploads', f, (x) => { if (up === mine) { mine.sent = x * 100; paintFile(); } }, { signal: sendCtl.signal });
      if (up !== mine) { del(`/api/uploads/${r.uploadId}`).catch(() => {}); return; }
      Object.assign(mine, { id: r.uploadId, phase: 'CONVERTING' });
      paintFile();
      poll();
    } catch (err) {
      if (up !== mine || err.data?.aborted) return;
      Object.assign(mine, { phase: 'FAILED', error: err.message });
      paintFile();
      settle();
    }
  };
  paintFile();

  // 화면을 떠나면(다른 화면으로) 올리지 않은 파일을 버린다 — 서버도 2시간 뒤 지우지만 저장 공간을 바로 돌려준다.
  const leaveWatch = new MutationObserver(() => { if (!alive()) { leaveWatch.disconnect(); if (!submitting) dropUpload(); } });
  leaveWatch.observe(view, { childList: true });

  // ---- 표지 ----
  // 직접 고른 사진(자르기 창을 지난 JPEG)이 먼저, 없으면 파일에서 뽑은 표지 후보.
  let coverBlob = null;
  let coverUrl = null;
  let useFileCover = true;
  const coverEl = $(view, '#up-cover');
  const paintCover = () => {
    const fileCover = up?.phase === 'READY' && useFileCover ? up.coverUrl : null;
    mount(coverEl, html`<div class="avatar-pick">${coverUrl ? html`<img class="thumb" src="${coverUrl}" alt="" style="width:84px;height:84px">` : cover(fileCover, 84)}
      <div><div class="chips"><button type="button" class="btn sm" data-act="pick">${ic('image')}사진 ${coverBlob ? '바꾸기' : '고르기'}</button>
        ${coverBlob ? html`<button type="button" class="btn sm ghost" data-act="remove">지우기</button>` : ''}
        ${!coverBlob && fileCover ? html`<button type="button" class="btn sm ghost" data-act="nofile">이 그림 안 쓰기</button>` : ''}
        ${!coverBlob && !useFileCover && up?.coverUrl ? html`<button type="button" class="btn sm ghost" data-act="usefile">파일 그림 쓰기</button>` : ''}</div>
        ${!coverBlob && fileCover ? html`<div class="small muted" style="margin-top:6px">${up && isVideoFile(up.file) ? '영상의 한 장면' : '음원에 들어 있는 앨범 그림'}</div>` : ''}</div></div>`);
  };
  coverEl.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'nofile' || act === 'usefile') { useFileCover = act === 'usefile'; paintCover(); return; }
    if (act === 'pick') {
      const f = await pickFile('image/*');
      if (!f) return;
      try {
        const blob = await cropImage(f, { size: 800, title: '곡 표지 자르기' });
        if (!blob) return;
        coverBlob = blob;
      } catch (err) { showError(err); return; }
    } else {
      coverBlob = null;
    }
    if (coverUrl) URL.revokeObjectURL(coverUrl);
    coverUrl = coverBlob ? URL.createObjectURL(coverBlob) : null;
    paintCover();
  });
  paintCover();

  // ---- 자작곡 · 커버 ----
  const rightsText = () => (workType === 'COVER'
    ? '원곡 음원을 그대로 올리면 안 돼요. 권리자가 신고하면 곡이 가려질 수 있습니다.'
    : '내가 만들고 부른 노래를 올려 주세요.');
  const paintWork = () => {
    view.querySelectorAll('#up-work button').forEach((x) => x.classList.toggle('on', x.dataset.w === workType));
    $(view, '#up-orig').classList.toggle('hidden', workType !== 'COVER');
    $(view, '#up-rights-text').textContent = rightsText();
  };
  $(view, '#up-work').addEventListener('click', (e) => {
    const b = e.target.closest('[data-w]');
    if (!b) return;
    workType = b.dataset.w;
    paintWork();
  });
  paintWork();

  // ---- 올리기 ----
  let submitting = false;
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (submitting) return;
    const val = (id) => $(view, id).value.trim();
    const body = {
      title: titleEl.value,
      workType,
      genreId: $(view, '#up-genre').value || null,
      description: $(view, '#up-desc').value,
      isPublic: $(view, '#up-public').checked,
      playlistId: $(view, '#up-pl').value || null,
    };
    if (workType === 'COVER') Object.assign(body, { originalTitle: val('#up-otitle'), originalArtist: val('#up-artist'), lyricist: val('#up-lyr'), composer: val('#up-comp') });
    if (!up) return window.dlg.alert('올릴 파일을 골라 주세요.');
    if (up.phase === 'FAILED') return window.dlg.alert(`${up.error || '파일을 올리지 못했습니다.'}\n다른 파일을 골라 주세요.`);
    if (!body.title.trim()) return window.dlg.alert('곡 제목을 넣어 주세요.');
    if (!body.genreId) return window.dlg.alert('장르를 골라 주세요.');
    if (!body.playlistId) return window.dlg.alert('담을 플레이리스트를 골라 주세요.');

    const btn = $(view, '#up-submit');
    const waitEl = $(view, '#up-wait');
    submitting = true;
    btn.disabled = true;
    try {
      if (!['READY', 'FAILED'].includes(up.phase)) {
        waitEl.textContent = '음원 변환이 끝나면 바로 올립니다…';
        await new Promise((r) => waiters.add(r));
        if (!alive()) return;
        if (up.phase === 'FAILED') throw new Error(`${up.error || '파일을 올리지 못했습니다.'}\n다른 파일을 골라 주세요.`);
      }
      waitEl.textContent = '저장 중…';
      const r = await post('/api/tracks', { ...body, uploadId: up.id, useFileCover: useFileCover && !coverBlob });
      up = null; // 곡이 됐다 — 화면을 떠나도 지우지 않는다
      // 표지는 곡이 생긴 뒤에 붙인다. 실패해도 곡은 이미 올라갔으니 곡 화면으로 가서 알린다.
      let coverFailed = null;
      if (coverBlob) {
        try { await upload(`/api/tracks/${r.id}/cover`, coverBlob); } catch (err) { coverFailed = err; }
      }
      if (coverUrl) URL.revokeObjectURL(coverUrl);
      state.myPlaylists = null;
      window.dispatchEvent(new Event('sm:playlists'));
      go(`/track/${r.id}`);
      if (coverFailed) window.dlg.alert(`곡은 올렸지만 표지 사진을 올리지 못했습니다.\n${coverFailed.message}\n곡 화면의 '수정'에서 다시 올려 주세요.`);
      else toast('곡을 올렸습니다.');
    } catch (err) {
      btn.disabled = false;
      waitEl.textContent = '';
      showError(err);
    } finally {
      submitting = false;
    }
  });
}
