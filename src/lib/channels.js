/* 회원의 본인 채널(인스타그램 · 유튜브 · 틱톡 · 사운드클라우드) — sm_members.channels 에 JSON 글자로 담는다: { instagram: 'https://…' }.
   아무 주소나 받으면 피싱 · 광고 링크가 되므로 정해 둔 사이트의 **프로필 주소**만 받고, 저장은 언제나 우리가 다시 만든 https 주소로 한다.
   config 를 부르지 않아 테스트에서 그대로 불러 쓴다. 화면의 이름 · 순서는 public/js/channels.js. */

import { AppError } from './http-error.js';

const YT_HANDLE = /^[\p{L}\p{N}._·-]{3,30}$/u;

// id: @ 없이 아이디만 적은 것. path: 주소의 길 조각들. 둘 다 맞으면 정규 주소, 아니면 null.
const SITES = {
  instagram: {
    label: '인스타그램', hosts: ['instagram.com'],
    id: (s) => (/^[a-z0-9._]{1,30}$/i.test(s) && !['p', 'reel', 'reels', 'stories', 'explore', 'tv', 'accounts', 'direct', 'share'].includes(s.toLowerCase())
      ? `https://www.instagram.com/${s.toLowerCase()}/` : null),
    path: ([a, b]) => (a && !b ? SITES.instagram.id(a) : null),
  },
  youtube: {
    label: '유튜브', hosts: ['youtube.com', 'm.youtube.com', 'music.youtube.com'],
    id: (s) => (YT_HANDLE.test(s) ? `https://www.youtube.com/@${encodeURIComponent(s)}` : null),
    path: ([a, b]) => {
      if (a?.startsWith('@')) return SITES.youtube.id(a.slice(1));
      if (a === 'channel' && /^UC[\w-]{22}$/.test(b || '')) return `https://www.youtube.com/channel/${b}`;
      if ((a === 'c' || a === 'user') && /^[\p{L}\p{N}._-]{1,100}$/u.test(b || '')) return `https://www.youtube.com/${a}/${encodeURIComponent(b)}`;
      return null;
    },
  },
  tiktok: {
    label: '틱톡', hosts: ['tiktok.com', 'm.tiktok.com'],
    id: (s) => (/^[a-z0-9._]{2,24}$/i.test(s) ? `https://www.tiktok.com/@${s.toLowerCase()}` : null),
    path: ([a, b]) => (a?.startsWith('@') && !b ? SITES.tiktok.id(a.slice(1)) : null),
  },
  soundcloud: {
    label: '사운드클라우드', hosts: ['soundcloud.com', 'm.soundcloud.com'],
    id: (s) => (/^[a-z0-9_-]{3,25}$/i.test(s) && !['discover', 'search', 'stream', 'you', 'upload', 'charts'].includes(s.toLowerCase())
      ? `https://soundcloud.com/${s.toLowerCase()}` : null),
    path: ([a, b]) => (a && !b ? SITES.soundcloud.id(a) : null),
  },
};

/** 한 칸 — 주소 · @아이디 · 아이디를 받아 정규 주소로. 비었으면 null, 틀리면 400. */
function channelUrl(kind, value) {
  const site = SITES[kind];
  const s = String(value ?? '').normalize('NFC').trim();
  if (!s) return null;
  let out = null;
  if (s.length <= 300) {
    if (/^https?:\/\//i.test(s) || s.includes('/')) {
      try {
        const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
        const host = u.hostname.toLowerCase().replace(/^www\./, '');
        if (site.hosts.includes(host) && !u.username && !u.port) {
          out = site.path(u.pathname.split('/').filter(Boolean).map((x) => decodeURIComponent(x).normalize('NFC')));
        }
      } catch { /* 주소 모양이 아니다 — 아래에서 400 */ }
    } else out = site.id(s.replace(/^@/, ''));
  }
  if (!out) throw new AppError(400, `${site.label} 채널 주소를 확인해 주세요.\n아이디(@아이디)나 내 프로필 주소를 넣으면 됩니다. 게시물 · 영상 주소는 넣을 수 없습니다.`);
  return out;
}

/** 요청 본문의 channels → DB 에 담을 JSON 글자. 하나도 없으면 null. 모르는 이름은 버린다. */
function packChannels(v) {
  const out = {};
  for (const kind of Object.keys(SITES)) {
    const url = channelUrl(kind, v?.[kind]);
    if (url) out[kind] = url;
  }
  return Object.keys(out).length ? JSON.stringify(out) : null;
}

/** DB 값 → { instagram: url, … }. 비었거나 깨졌으면 {}. */
function readChannels(s) {
  if (!s) return {};
  try { return JSON.parse(s) || {}; } catch { return {}; }
}

export { channelUrl, packChannels, readChannels };
