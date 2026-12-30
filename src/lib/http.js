import crypto from 'crypto';

import config from './config.js';
import log from '../logger.js';
// 예상한 실패(중복 닉네임 · 권한 없음 등)를 예상 못 한 버그와 구분한다. 문구는 그대로 화면에 나간다.
import { AppError } from './http-error.js';

function sendOk(res, data, status = 200) {
  res.status(status).json({ success: true, data: data ?? null, error: null });
}

function sendErr(res, status, message, extra) {
  res.status(status).json({ success: false, data: extra ?? null, error: message });
}

// async 라우터의 예외를 next 로 넘긴다. 안 하면 express 4 가 응답 없이 멈춘다.
function wrap(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function reqPath(req) {
  const url = req.originalUrl || req.url || '';
  const i = url.indexOf('?');
  return i === -1 ? url : url.slice(0, i);
}

const isApi = (req) => /(^|\/)api\//.test(req.path);

/* 모든 요청에 한 줄. X-Request-Id 로 화면에서 본 오류와 서버 로그를 맞춰 본다. */
function requestLogger(req, res, next) {
  req.id = crypto.randomUUID().slice(0, 8);
  res.setHeader('X-Request-Id', req.id);
  if (!config.LOG_REQUESTS) return next();

  const startedAt = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Math.round(Number(process.hrtime.bigint() - startedAt) / 1e6);
    // 재생 주소의 서명 토큰은 살아 있는 동안 누구나 쓸 수 있는 열쇠라 로그에 남기지 않는다.
    const p = reqPath(req).replace(/^\/media\/.+$/, '/media/***');
    // 화면 부속 파일 · 미디어 조각(206) · 헬스체크는 debug — 곡 하나에 수십 줄이 쌓여 API 줄을 덮는다.
    const quiet = (/\.[a-z0-9]+$/i.test(p) && !/\.html?$/i.test(p)) || p === '/healthz' || p.startsWith('/media/') || p.startsWith('/img/');
    const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : quiet ? 'debug' : 'info';
    const extra = { reqId: req.id };
    if (req.account) extra.uid = req.account.id;
    if (log.enabled('debug')) {
      const q = (req.originalUrl || '').split('?')[1];
      Object.assign(extra, { query: q ? '?' + q.replace(/(^|&)(t|state|code)=[^&]*/g, '$1$2=***') : undefined, bytes: req.headers['content-length'], ua: req.headers['user-agent'] });
    }
    const ip = String(req.ip ?? '-').replace(/^::ffff:/, '');
    log[level](`${req.method.padEnd(6)} ${res.statusCode} ${String(ms).padStart(5)}ms  ${ip.padEnd(15)}  ${p}`, extra);
  });
  next();
}

/* 쓰기 API 는 화면이 붙이는 머리글(X-SM: 1)을 요구한다 — 다른 사이트의 폼 · 이미지 태그는 이 머리글을 붙일 수 없어
   SameSite=lax 쿠키와 함께 CSRF 를 막는다. */
function requireAppHeader(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('X-SM') !== '1') return sendErr(res, 403, '잘못된 요청입니다. 화면을 새로고침해 주세요.');
  next();
}

function notFound(req, res) {
  if (isApi(req)) return sendErr(res, 404, '없는 API 입니다.');
  res.status(404).type('text/plain; charset=utf-8').send('찾을 수 없습니다.');
}

function statusOf(err) {
  if (err.status) return err.status;
  if (err.type === 'entity.too.large') return 413;
  if (err.type === 'entity.parse.failed') return 400;
  if (err.isDbError) return 503;
  return 500;
}

function errorMessage(err) {
  if (err instanceof AppError) return err.message;
  if (err.type === 'entity.too.large') return '보낸 내용이 너무 큽니다.';
  if (err.type === 'entity.parse.failed') return '요청 형식이 올바르지 않습니다.';
  if (err.isDbError) return '데이터베이스에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.';
  return statusOf(err) >= 500 ? '서버 오류가 발생했습니다.' : err.message;
}

// catch 에서 삼키지 않는다 — 5xx 는 스택까지, 4xx 는 debug 한 줄.
function errorHandler(err, req, res, _next) {
  const status = statusOf(err);
  const p = reqPath(req).replace(/^\/media\/.+$/, '/media/***');
  if (status >= 500) {
    log.error(`${req.method} ${p} ${status} ${err.message}`, { reqId: req.id, uid: req.account?.id, code: err.code });
    log.stack(err);
  } else {
    log.debug(`${req.method} ${p} ${status} ${err.message}`, { reqId: req.id });
  }
  if (res.headersSent) return res.end();
  if (isApi(req)) return sendErr(res, status, errorMessage(err), err.extra);
  res.status(status).type('text/plain; charset=utf-8').send(errorMessage(err));
}

/** API 응답은 캐시하지 않는다 — 데이터 정합성(node_rule 5항). */
function noStore(req, res, next) {
  res.set('Cache-Control', 'no-store');
  next();
}

/** 정수 id 파라미터. 아니면 404(없는 것과 같게). */
function idParam(v) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 4294967295) throw new AppError(404, '찾을 수 없습니다.');
  return n;
}

/** 페이지 매김(?page=1&size=20). size 상한 50. */
function paging(q, defSize = 20) {
  const size = Math.min(50, Math.max(1, Number.parseInt(q.size, 10) || defSize));
  const page = Math.max(1, Number.parseInt(q.page, 10) || 1);
  return { size, page, offset: (page - 1) * size };
}

export { sendOk, sendErr, AppError, wrap, requestLogger, requireAppHeader, notFound, errorHandler, noStore, idParam, paging, reqPath, isApi };
