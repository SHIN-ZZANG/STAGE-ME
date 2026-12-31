/* 미들웨어 · 라우터 조립. listen 하지 않는다 — 포트는 server.js 가 잡는다. */

import fs from 'fs';
import path from 'path';
import express from 'express';

import config from './lib/config.js';
import * as db from './lib/db.js';
import * as auth from './lib/auth.js';
import * as files from './lib/files.js';
import log from './logger.js';
import { requestLogger, requireAppHeader, notFound, errorHandler, noStore, wrap } from './lib/http.js';

import authRouter from './routes/auth.js';
import meRouter from './routes/me.js';
import tracksRouter from './routes/tracks.js';
import playlistsRouter from './routes/playlists.js';
import publicRouter from './routes/public.js';
import adminRouter from './routes/admin.js';
import * as apk from './lib/apk.js';
import pagesRouter from './routes/pages.js';

const app = express();
app.disable('x-powered-by');
// 서버의 Nginx 뒤에서 돈다 — 없으면 req.ip 가 전부 프록시 주소라 IP 제한이 모두를 함께 막는다.
app.set('trust proxy', 'loopback, uniquelocal');

app.use(requestLogger);

// 보안 머리글. 카카오 SDK 만 바깥에서 받는다(유튜브는 2026-12-31 부터 쓰지 않는다).
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://t1.kakaocdn.net",
  "frame-src 'none'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  // 카카오톡 앱 로그인은 SDK 가 이 화면에서 kauth 에 결과를 물어본다(code.json) — 막으면 로그인 화면에 그대로 머문다.
  // 카카오톡 공유는 휴대폰에서 kapi 로 카드를 검사한 뒤 앱을 연다.
  "connect-src 'self' https://kauth.kakao.com https://kapi.kakao.com",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  // PC 의 카카오톡 공유는 새 창(sharer)으로 폼을 보내고, 로그인 전이면 accounts 로 넘어간다.
  "form-action 'self' https://kauth.kakao.com https://sharer.kakao.com https://accounts.kakao.com",
  "frame-ancestors 'none'",
].join('; ');
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': CSP,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  });
  next();
});

// DB 를 실제로 두드린다 — DB 없이는 아무 화면도 못 쓰는데 200 을 주면 트래픽이 계속 온다.
app.get('/healthz', async (req, res) => {
  try {
    await db.ping();
    res.json({ ok: true, uptime: Math.floor(process.uptime()) });
  } catch (err) {
    log.warn('헬스체크 실패 — DB 연결 안 됨', { cause: err.message });
    res.status(503).json({ ok: false, error: '데이터베이스에 연결하지 못했습니다.' });
  }
});

// ---- 정적 파일(세션 조회보다 앞 — 파일 한 장마다 DB 를 두드리지 않는다) ----
files.ensureDirs();
// 올린 이미지 — 이름이 무작위이고 바뀌지 않아 캐시를 길게. 없으면 여기서 404(화면이 이미지 자리에 오지 않게).
app.use('/img', express.static(files.DIRS.images, { maxAge: '30d', immutable: true, index: false, fallthrough: false, dotfiles: 'deny' }));
app.use('/icons', express.static(path.join(config.publicDir, 'icons'), { maxAge: '7d', index: false }));
// js · css 는 매번 묻게(304) — 새 HTML 과 묵은 JS 가 짝지어지면 화면이 조용히 어긋난다.
app.use(express.static(config.publicDir, { index: false, maxAge: 0, dotfiles: 'deny', redirect: false }));
app.get('/favicon.ico', (req, res) => res.redirect(301, '/icons/favicon-96.png'));

/* 안드로이드 앱 APK — 관리자 화면(앱 탭)이 올리고 배포한다(src/lib/apk.js · sm_app_releases). 플레이스토어가 아니라 직접 받아 설치한다.
   안내 화면은 /download/, 앱 설치 창은 public/js/install.js. */
app.get('/download/stage-me.apk', wrap(async (req, res) => {
  // 이어받기(Range 가 0 이 아닌 곳부터)는 세지 않는다 — 한 사람이 여러 번 세지지 않게
  const range = req.headers.range;
  const f = await apk.liveFile({ count: !range || /^bytes=0-/.test(range) });
  if (!f) {
    log.warn('내려받을 APK 없음 — 관리자 화면 앱 탭에서 배포해 주세요', { reqId: req.id });
    return res.status(404).type('text/plain; charset=utf-8').send('아직 앱 파일이 준비되지 않았습니다.');
  }
  res.set('Cache-Control', 'no-cache');
  res.download(f.path, 'stage-me.apk', { headers: { 'Content-Type': 'application/vnd.android.package-archive' } });
}));
app.get('/download/info.json', wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, data: await apk.publicInfo() });
}));

/* 하위 화면(/admin/ · /terms/ · /privacy/ · /copyright/ · /download/) — 폴더의 index.html. 경로 탈출(../)을 막는다(node_rule 5항). */
const SUB_PAGES = ['admin', 'terms', 'privacy', 'copyright', 'download'];
app.get(/^\/(admin|terms|privacy|copyright|download)\/?$/, (req, res) => {
  const name = req.params[0];
  if (!req.path.endsWith('/')) return res.redirect(301, `/${name}/`);
  if (!SUB_PAGES.includes(name)) return res.sendStatus(404);
  const file = path.join(config.publicDir, name, 'index.html');
  if (!file.startsWith(config.publicDir + path.sep) || !fs.existsSync(file)) {
    log.warn('하위 화면 파일 없음', { path: req.path, reqId: req.id });
    return res.sendStatus(404);
  }
  res.set('Cache-Control', 'no-cache');
  res.sendFile(file);
});

// 곡 파일 업로드는 본문을 바이트 그대로 스트림으로 받는다(파서를 지나지 않는다). JSON 은 작게.
app.use(express.json({ limit: '200kb' }));
app.use(wrap(auth.loadAccount));

// API 는 캐시하지 않는다. 쓰기 API 는 화면 머리글(X-SM)을 요구한다(CSRF).
app.use(['/api', '/admin/api'], noStore, requireAppHeader);

app.use('/', authRouter);
app.use('/', meRouter);
app.use('/', tracksRouter);
app.use('/', playlistsRouter);
app.use('/', publicRouter);
app.use('/admin', adminRouter);
// 화면(SPA) 주소 — 맨 뒤. '*' 를 잡는다.
app.use('/', pagesRouter);

app.use(notFound);
app.use(errorHandler);

export default app;
