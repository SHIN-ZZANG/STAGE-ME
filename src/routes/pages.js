/* 화면 주소 — 한 장짜리 화면(public/index.html)을 돌려준다. 페이지를 옮겨도 음악이 끊기지 않게 화면은 SPA 다.
   공유 미리보기(카톡 · 트위터)는 JS 를 돌리지 않으므로 /@handle · /playlist/:id · /track/:id 는
   서버가 OG 태그를 채워 내려준다. 안 보이는(비공개 · 없는) 대상은 기본 태그 + 404. */

import fs from 'fs/promises';
import path from 'path';
import express from 'express';

import config from '../lib/config.js';
import * as db from '../lib/db.js';
import log from '../logger.js';
import { wrap } from '../lib/http.js';
import { memberSql, playlistSql, trackSql } from '../lib/visibility.js';
import { normHandle, HANDLE_RE } from '../lib/validate.js';

const router = express.Router();

const INDEX = path.join(config.publicDir, 'index.html');
let cached = null;
async function shell() {
  // 개발 중에는 고친 HTML 을 바로 보게 매번 읽는다. 운영은 한 번 읽어 둔다.
  if (cached && config.appEnv === 'prod') return cached;
  cached = await fs.readFile(INDEX, 'utf8');
  return cached;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const abs = (u) => (u && u.startsWith('/') ? config.publicUrl + u : u);

const DEFAULT_META = {
  title: 'STAGE-ME — 내가 부른 노래로 만드는 나만의 음악앱',
  description: '직접 부른 커버곡을 올리고, 플레이리스트를 만들고, 다른 사람의 무대를 들어 보세요.',
  image: '/icons/icon-512.png',
};

function render(html, meta, url) {
  const m = { ...DEFAULT_META, ...meta };
  const tags = [
    `<title>${esc(m.title)}</title>`,
    `<meta name="description" content="${esc(m.description)}">`,
    `<meta property="og:type" content="${esc(m.type || 'website')}">`,
    '<meta property="og:site_name" content="STAGE-ME">',
    `<meta property="og:title" content="${esc(m.title)}">`,
    `<meta property="og:description" content="${esc(m.description)}">`,
    `<meta property="og:url" content="${esc(config.publicUrl + url)}">`,
    `<meta property="og:image" content="${esc(abs(m.image))}">`,
    '<meta name="twitter:card" content="summary">',
    `<link rel="canonical" href="${esc(config.publicUrl + url)}">`,
    m.noindex ? '<meta name="robots" content="noindex">' : '',
  ].join('\n');
  return html.replace(/<title>[\s\S]*?<\/title>/, '').replace('<!--META-->', tags);
}

const img = (f) => (f ? `/img/${f}` : null);

/** 주소 → 미리보기 정보. 안 보이면 null(→ 404). 비로그인 기준으로 판정한다 — 미리보기는 모르는 사람이 본다. */
async function metaFor(p) {
  let m = /^\/@([^/]+)\/?$/.exec(p);
  if (m) {
    const handle = normHandle(decodeURIComponent(m[1]));
    if (!HANDLE_RE.test(handle)) return null;
    const r = await db.one(`SELECT m.nickname, m.handle, m.bio, m.avatar_file,
        (SELECT COUNT(*) FROM sm_tracks t WHERE t.owner_id = m.id AND ${trackSql('t', 'm', 0)}) AS n
      FROM sm_members m WHERE m.handle = ? AND ${memberSql('m', 0)}`, [handle]);
    if (!r) return null;
    return {
      title: `${r.nickname} (@${r.handle}) — STAGE-ME`,
      description: r.bio || `${r.nickname}님의 노래 ${r.n}곡을 STAGE-ME 에서 들어 보세요.`,
      image: img(r.avatar_file) || DEFAULT_META.image,
      type: 'profile',
    };
  }
  m = /^\/playlist\/([1-9][0-9]{0,9})\/?$/.exec(p);
  if (m) {
    const r = await db.one(`SELECT p.title, p.description, p.cover_file, m.nickname,
        (SELECT COUNT(*) FROM sm_playlist_tracks pt JOIN sm_tracks t ON t.id = pt.track_id JOIN sm_members tm ON tm.id = t.owner_id
          WHERE pt.playlist_id = p.id AND ${trackSql('t', 'tm', 0)}) AS n
      FROM sm_playlists p JOIN sm_members m ON m.id = p.owner_id WHERE p.id = ? AND ${playlistSql('p', 'm', 0)}`, [Number(m[1])]);
    if (!r) return null;
    return {
      title: `${r.title} — ${r.nickname}의 플레이리스트 | STAGE-ME`,
      description: r.description || `${r.nickname}님이 만든 플레이리스트 · ${r.n}곡`,
      image: img(r.cover_file) || DEFAULT_META.image,
      type: 'music.playlist',
    };
  }
  m = /^\/track\/([1-9][0-9]{0,9})\/?$/.exec(p);
  if (m) {
    const r = await db.one(`SELECT t.title, t.original_artist, t.cover_file, m.nickname
      FROM sm_tracks t JOIN sm_members m ON m.id = t.owner_id WHERE t.id = ? AND ${trackSql('t', 'm', 0)}`, [Number(m[1])]);
    if (!r) return null;
    return {
      title: `${r.title} — ${r.nickname} | STAGE-ME`,
      description: `${r.nickname}님이 부른 ${r.title}${r.original_artist ? ` (원곡 ${r.original_artist})` : ''}`,
      image: img(r.cover_file) || DEFAULT_META.image,
      type: 'music.song',
    };
  }
  if (/^\/invite\/?$/.test(p)) {
    return {
      title: '직접 부른 노래를 STAGE-ME에 올려 보세요',
      description: '커버곡과 자작곡을 올리는 음악앱입니다. 음원이나 영상 파일만 있으면 됩니다.',
    };
  }
  return undefined; // 미리보기가 없는 화면
}

// 화면이 처리하는 주소. 그 밖의 주소는 404 화면(SPA 가 "찾을 수 없음"을 그린다).
const SPA_ROUTES = [/^\/$/, /^\/search\/?$/, /^\/library\/?$/, /^\/upload\/?$/, /^\/settings\/?$/, /^\/onboarding\/?$/,
  /^\/login\/?$/, /^\/invite\/?$/, /^\/likes\/?$/, /^\/following\/?$/, /^\/@[^/]+\/?$/, /^\/playlist\/\d+\/?$/, /^\/track\/\d+\/?$/];

router.get('*', wrap(async (req, res, next) => {
  const p = req.path;
  if (p.startsWith('/api/') || p.startsWith('/admin/api/')) return next();
  // 파일 모양 주소(확장자)는 정적 파일 단계에서 못 찾은 것 — 화면을 이미지 자리에 돌려주지 않는다.
  if (/\.[a-z0-9]{1,8}$/i.test(p)) {
    log.warn('정적 파일 없음(404)', { path: p, reqId: req.id });
    return res.status(404).type('text/plain; charset=utf-8').send('찾을 수 없습니다.');
  }
  const html = await shell();
  const known = SPA_ROUTES.some((re) => re.test(p));
  let meta;
  try {
    meta = known ? await metaFor(p) : null;
  } catch (err) {
    // 미리보기 때문에 화면 자체가 안 열리면 안 된다 — 기본 태그로 연다.
    log.error('미리보기 정보 조회 실패', { path: p, cause: err.message, reqId: req.id });
    meta = undefined;
  }
  res.set('Cache-Control', 'no-cache');
  if (!known || meta === null) {
    return res.status(404).type('html').send(render(html, { title: '찾을 수 없습니다 — STAGE-ME', noindex: true }, p));
  }
  const noindex = ['/library', '/upload', '/settings', '/onboarding', '/login', '/likes', '/following'].some((x) => p.startsWith(x));
  res.type('html').send(render(html, { ...(meta || {}), noindex }, p));
}));

export default router;
