/* 본인 채널 — 이름 · 순서와 화면 조각. 주소 검사와 정규화는 서버(src/lib/channels.js)가 한다. */

import { html, ic } from './core.js';

export const CHANNELS = [
  ['instagram', '인스타그램', '@아이디 또는 프로필 주소'],
  ['youtube', '유튜브', '@핸들 또는 채널 주소'],
  ['tiktok', '틱톡', '@아이디 또는 프로필 주소'],
  ['soundcloud', '사운드클라우드', '아이디 또는 프로필 주소'],
];

/** 저장된 주소를 읽기 쉽게 — https://www. 와 끝의 / 를 떼고 한글 핸들을 풀어 보인다(다시 저장해도 같은 값이 된다). */
function short(url) {
  const s = String(url || '').replace(/^https:\/\/(www\.)?/, '').replace(/\/$/, '');
  try { return decodeURIComponent(s); } catch { return s; }
}

/** 프로필의 채널 버튼들. 하나도 없으면 빈 값. */
export function channelLinks(channels, name) {
  const on = CHANNELS.filter(([k]) => channels?.[k]);
  return on.length ? html`<div class="channels">${on.map(([k, label]) => html`<a class="channel ${k}" href="${channels[k]}" target="_blank" rel="noopener noreferrer nofollow ugc" aria-label="${name}님의 ${label}(새 창)" title="${label}">${ic(k)}</a>`)}</div>` : '';
}

/** 설정 화면의 입력 칸들. */
export const channelFields = (channels) => html`<div class="channel-fields">${CHANNELS.map(([k, label, ph]) => html`<label class="channel-field"><span class="channel ${k}">${ic(k)}</span><input class="input" data-channel="${k}" value="${short(channels?.[k])}" maxlength="300" placeholder="${label} ${ph}" aria-label="${label}" autocapitalize="none" autocomplete="off" spellcheck="false"></label>`)}</div>`;

export const readChannelFields = (root) => Object.fromEntries([...root.querySelectorAll('[data-channel]')].map((i) => [i.dataset.channel, i.value]));
