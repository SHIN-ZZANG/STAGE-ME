/* 세션 — HMAC 서명 쿠키(sm_session)에 id · 만료만 담는다. 세션 저장소가 없다.
   권한(role · status)은 매 요청 DB 에서 읽는다 — 쿠키에 넣으면 이용 정지해도 만료까지 옛 권한이 따라다닌다. */

import config from './config.js';
import * as db from './db.js';
import log from '../logger.js';
import { readChannels } from './channels.js';
import { makeSigner } from './sign.js';
import { sendErr } from './http.js';

const COOKIE_NAME = 'sm_session';
const KIND_SESSION = 's';
const SESSION_MS = config.sessionDays * 24 * 3600 * 1000;

const signer = makeSigner(config.sessionSecret);

// 프록시 뒤는 x-forwarded-proto 로 본다(app.js 의 trust proxy). 평문 연결에 Secure 쿠키를 붙이면 브라우저가 버린다.
function isHttps(req) {
  return req.secure || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
}

function cookieOpts(req, maxAge) {
  // strict 면 카카오에서 돌아오는 리다이렉트에 쿠키가 실리지 않는다. 쓰기 API 는 X-SM 머리글로 따로 막는다.
  return { httpOnly: true, sameSite: 'lax', secure: isHttps(req), maxAge, path: '/' };
}

function issueSession(req, res, memberId) {
  const token = signer.sign({ t: KIND_SESSION, id: memberId, exp: Date.now() + SESSION_MS });
  res.cookie(COOKIE_NAME, token, cookieOpts(req, SESSION_MS));
}

function clearSession(res) {
  res.clearCookie(COOKIE_NAME, { path: '/' });
}

// express 4 는 쿠키를 기본으로 읽지 않는다.
function parseCookies(req) {
  const raw = req.headers.cookie;
  if (!raw) return {};
  const out = {};
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    try { out[part.slice(0, eq).trim()] = decodeURIComponent(part.slice(eq + 1).trim()); } catch { /* 깨진 쿠키는 무시 */ }
  }
  return out;
}

const ACCOUNT_COLS = `id, kakao_id, handle, nickname, bio, channels, avatar_file, is_private, role, status, suspend_reason,
  nickname_changed_at, terms_agreed_at, created_at`;

// 계정이 없어도 통과시킨다 — 비로그인도 듣고 둘러본다. 막는 것은 가드가 한다.
async function loadAccount(req, res, next) {
  req.account = null;
  const token = parseCookies(req)[COOKIE_NAME];
  if (!token) return next();

  const p = signer.verify(token, KIND_SESSION);
  if (!p) {
    log.debug('세션 쿠키 거부(서명 · 만료)', { path: req.path, reqId: req.id });
    clearSession(res);
    return next();
  }
  const row = await db.one(`SELECT ${ACCOUNT_COLS} FROM sm_members WHERE id = ?`, [p.id]);
  if (!row) {
    log.warn('세션 계정 없음(탈퇴)', { id: p.id, reqId: req.id });
    clearSession(res);
  } else if (row.status === 'SUSPENDED') {
    log.warn('세션 계정 거부(이용 정지)', { id: p.id, reqId: req.id });
    clearSession(res);
  } else {
    req.account = row;
  }
  next();
}

/** 로그인만 확인 — 추가 정보 입력 중(ONBOARDING)도 통과. 온보딩 API 가 쓴다. */
function requireSession(req, res, next) {
  if (!req.account) return sendErr(res, 401, '로그인이 필요합니다.');
  next();
}

/** 로그인 + 추가 정보 입력 완료. 서버가 막아야 한다 — 화면만 막으면 주소를 쳐서 넘어간다. */
function requireMember(req, res, next) {
  if (!req.account) return sendErr(res, 401, '로그인이 필요합니다.');
  if (req.account.status !== 'ACTIVE') return sendErr(res, 403, '추가 정보 입력을 먼저 마쳐 주세요.', { onboarding: true });
  next();
}

function requireAdmin(req, res, next) {
  if (!req.account) return sendErr(res, 401, '로그인이 필요합니다.');
  if (req.account.role !== 'ADMIN' || req.account.status !== 'ACTIVE') return sendErr(res, 403, '권한이 없습니다.');
  next();
}

/** 화면이 보는 내 정보(민감 값 없음). */
function meView(a) {
  if (!a) return null;
  return {
    id: a.id,
    handle: a.handle,
    nickname: a.nickname,
    bio: a.bio,
    channels: readChannels(a.channels),
    avatarUrl: a.avatar_file ? `/img/${a.avatar_file}` : null,
    isPrivate: !!a.is_private,
    role: a.role,
    status: a.status,
    nicknameChangedAt: a.nickname_changed_at,
  };
}

export {
  COOKIE_NAME, signer, isHttps, cookieOpts, issueSession, clearSession, parseCookies,
  loadAccount, requireSession, requireMember, requireAdmin, meView,
};
