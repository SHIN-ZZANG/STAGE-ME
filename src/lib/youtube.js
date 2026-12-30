/* 유튜브 — 영상 ID 만 저장하고 공식 플레이어(IFrame)로 재생한다. 음원만 뽑아 쓰는 것은 유튜브 약관 위반이다. */

import { AppError } from './http-error.js';

const ID_RE = /^[A-Za-z0-9_-]{11}$/;

/** 붙여 넣은 주소 · ID 에서 영상 ID 를 뽑는다. 못 뽑으면 null. */
function parseYoutubeId(input) {
  const s = String(input ?? '').trim();
  if (!s) return null;
  if (ID_RE.test(s)) return s;
  let u;
  try {
    u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www\.|m\.|music\.)/, '');
  let id = null;
  if (host === 'youtu.be') {
    id = u.pathname.split('/')[1];
  } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') id = u.searchParams.get('v');
    else {
      const m = /^\/(?:shorts|embed|live|v)\/([^/?#]+)/.exec(u.pathname);
      if (m) id = m[1];
    }
  }
  return id && ID_RE.test(id) ? id : null;
}

/* 등록할 때 퍼가기 허용 여부를 미리 본다 — 막힌 영상은 우리 플레이어에서 재생되지 않는다.
   oEmbed: 200 = 퍼가기 가능(제목 · 채널), 401/403 = 퍼가기 막힘, 404/400 = 없거나 비공개. */
async function checkEmbeddable(id) {
  const url = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`;
  let res;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(6000) });
  } catch {
    // 유튜브가 대답하지 않으면 등록은 막지 않는다 — 재생이 안 되면 그때 안내된다.
    return { ok: true, unchecked: true, title: null, author: null };
  }
  if (res.status === 401 || res.status === 403) throw new AppError(400, '이 영상은 다른 사이트에서 재생할 수 없도록(퍼가기 금지) 설정되어 있습니다.');
  if (res.status === 404 || res.status === 400) throw new AppError(400, '영상을 찾을 수 없습니다. 비공개 영상이거나 주소가 잘못되었습니다.');
  if (!res.ok) return { ok: true, unchecked: true, title: null, author: null };
  const j = await res.json().catch(() => ({}));
  return { ok: true, unchecked: false, title: typeof j.title === 'string' ? j.title : null, author: typeof j.author_name === 'string' ? j.author_name : null };
}

const thumbUrl = (id) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

export { parseYoutubeId, checkEmbeddable, thumbUrl };
