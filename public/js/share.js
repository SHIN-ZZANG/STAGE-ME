/* 공유 창 — stage-q 의 공유 창(public/js/share.js)과 같은 모양 · 동작에 인스타그램을 더했다. 지금은 뮤지션 초대가 쓴다.
   카카오톡 · 인스타그램 · 문자(휴대폰) · 복사 · 다른 앱(시스템 공유 창을 지원하는 기기). */

import { html, ic, state, toast, copyText } from './core.js';
import { sheet } from './components.js';

const IS_IOS = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const IS_MOBILE = IS_IOS || /Android/i.test(navigator.userAgent);

// 로그인 화면(forms.js)과 같은 SDK. 버전을 바꾸면 두 곳을 함께 고친다.
let sdk = null;
function loadKakaoSdk() {
  if (window.Kakao) return Promise.resolve();
  sdk ??= new Promise((ok, no) => {
    const el = document.createElement('script');
    el.src = 'https://t1.kakaocdn.net/kakao_js_sdk/2.7.5/kakao.min.js';
    el.integrity = 'sha384-dok87au0gKqJdxs7msEdBPNnKSRT+/mhTVzq+qOhcL464zXwvcrpjeWvyj1kCdq6';
    el.crossOrigin = 'anonymous';
    el.onload = ok;
    el.onerror = () => { sdk = null; el.remove(); no(new Error('카카오 SDK 를 받지 못했습니다')); };
    document.head.appendChild(el);
  });
  return sdk;
}

/** item = { heading, url, text, title, description, button }. text 는 문자 · 복사 · 인스타그램에 주소와 함께 넣는 문구, title 아래는 카톡 카드. */
export function openShare(item) {
  // 안드로이드 앱(mobile/) 안에서도 된다 — SDK 가 여는 intent: 주소를 StagePlayerPlugin 이 카카오톡으로 넘긴다.
  const jsKey = state.kakao?.jsKey;
  const btns = [
    jsKey && ['kakao', '카카오톡', 'kakaotalk'],
    ['insta', '인스타그램', 'instagram'],
    IS_MOBILE && ['sms', '문자', 'message'],
    ['copy', '복사', 'link'],
    navigator.share && ['more', '다른 앱', 'more'],
  ].filter(Boolean);
  return sheet(html`
    <div class="share-head"><h2>${item.heading}</h2><button class="icon-btn" data-close aria-label="닫기">${ic('close')}</button></div>
    <p class="share-text">${item.text}</p>
    <div class="share-grid">${btns.map(([k, label, icon]) => html`<button data-share="${k}"><span class="share-ic ${k}">${ic(icon)}</span>${label}</button>`)}</div>
  `, (box, close) => {
    box.querySelector('[data-close]').onclick = () => close(null);
    box.querySelectorAll('[data-share]').forEach((b) => { b.onclick = () => shareBy(b.dataset.share, item, jsKey, close); });
    // 누른 뒤 SDK 를 받으면 사용자 제스처가 끊겨 카카오톡 창이 막힌다 — 창을 열 때 받고, 받는 동안 버튼을 잠근다.
    const kakao = box.querySelector('[data-share=kakao]');
    if (kakao && !window.Kakao) {
      kakao.disabled = true;
      loadKakaoSdk()
        .catch((err) => console.warn(err.message)) // 버튼을 누르면 안내한다
        .finally(() => { kakao.disabled = false; });
    }
  });
}

// 카톡 · 문자 · 다른 앱은 await 없이 곧바로 부른다 — 앞에 왕복이 끼면 브라우저가 앱 여는 것을 막는다.
function shareBy(kind, item, jsKey, close) {
  const { url, text } = item;
  const full = `${text}\n${url}`;
  if (kind === 'kakao') {
    try {
      if (!window.Kakao.isInitialized()) window.Kakao.init(jsKey);
      const link = { mobileWebUrl: url, webUrl: url };
      // 카톡은 이미지를 카드 폭에 꽉 채운다 — 로고가 커 보이지 않게 여백을 둔 가로 이미지(800×400)를 쓴다. 카톡이 주소로 캐시하니 그림을 바꾸면 파일 이름도 바꾼다.
      window.Kakao.Share.sendDefault({
        objectType: 'feed',
        content: { title: item.title, description: item.description, imageUrl: `${location.origin}/share/invite-card-2.png`, imageWidth: 800, imageHeight: 400, link },
        buttons: [{ title: item.button, link }],
      });
      close(kind);
    } catch (err) {
      // SDK 를 못 받았거나, 키가 틀렸거나, 이 도메인을 카카오 콘솔에 등록하지 않았다.
      console.warn('카카오톡 공유 실패', err);
      window.dlg.alert('카카오톡 공유를 열지 못했습니다. 복사를 이용해 주세요.');
    }
  } else if (kind === 'insta') {
    // 인스타그램은 웹에서 글을 넣어 보낼 길이 없다 — 문구를 복사해 두고 DM 화면을 연다.
    close(kind);
    copyText(full).then(async (ok) => {
      if (!ok) { window.dlg.alert(full, '이 문구를 복사해 주세요'); return; }
      if (await window.dlg.confirm('문구를 복사했습니다.\n인스타그램을 열어 보낼 분의 DM에 붙여 넣으세요.', '인스타그램 열기')) {
        window.open('https://www.instagram.com/direct/inbox/', '_blank', 'noopener');
      }
    });
  } else if (kind === 'sms') {
    location.href = `sms:${IS_IOS ? '&' : '?'}body=${encodeURIComponent(full)}`;
    close(kind);
  } else if (kind === 'more') {
    navigator.share({ text, url }).then(() => close(kind), (err) => {
      if (err?.name !== 'AbortError') window.dlg.alert('공유하지 못했습니다. 복사를 이용해 주세요.');
    });
  } else {
    close(kind);
    copyText(full).then((ok) => (ok ? toast('문구와 주소를 복사했습니다.') : window.dlg.alert(full, '이 문구를 복사해 주세요')));
  }
}

/** 뮤지션 초대 — 듣고 싶은 커버를 부른 사람에게 보낼 문구 + 홈 주소. */
export const INVITE_TEXT = '올려 주신 커버 잘 듣고 있어요. 화면을 끄고도 듣고 싶은데, 직접 부른 노래를 올리는 음악앱 STAGE-ME에도 올려 주실 수 있을까요?';
export const inviteMusician = () => openShare({
  heading: '뮤지션 초대하기',
  url: `${location.origin}/`,
  text: INVITE_TEXT,
  title: '직접 부른 노래를 STAGE-ME에 올려 보세요',
  description: '커버곡과 자작곡을 올리는 음악앱입니다. 음원이나 영상 파일만 있으면 됩니다.',
  button: '초대 보기',
});
