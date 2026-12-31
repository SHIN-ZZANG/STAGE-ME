/* 로그인(카카오만) · 로그아웃 · 내 정보 · 첫 로그인 추가 정보(온보딩). */

import crypto from 'crypto';
import express from 'express';

import config from '../lib/config.js';
import * as db from '../lib/db.js';
import * as auth from '../lib/auth.js';
import * as kakao from '../lib/kakao.js';
import * as files from '../lib/files.js';
import log from '../logger.js';
import { AppError, sendOk, wrap } from '../lib/http.js';
import * as v from '../lib/validate.js';

const router = express.Router();

const STATE_COOKIE = 'sm_kstate';
const KIND_STATE = 'k';
// 카카오톡 앱 왕복(SDK 상한 10분) + 화면을 열어 둔 시간을 덮는다.
const STATE_MAX_AGE = 20 * 60 * 1000;

/** 로그인 뒤 돌아갈 곳 — 우리 사이트 안의 경로만(//evil.com 같은 주소로 내보내지 않는다). */
function safeReturn(r) {
  const s = String(r ?? '');
  return /^\/(?!\/)[^\s\\]*$/.test(s) && !s.startsWith('/auth/') ? s.slice(0, 300) : '/';
}

// state 는 CSRF 방어다 — 없으면 공격자의 code 로 만든 콜백을 열게 해 피해자를 공격자 계정으로 로그인시킨다.
function issueState(req, res) {
  const nonce = crypto.randomBytes(16).toString('base64url');
  const token = auth.signer.sign({ t: KIND_STATE, n: nonce, r: safeReturn(req.query.r), exp: Date.now() + STATE_MAX_AGE });
  res.cookie(STATE_COOKIE, token, auth.cookieOpts(req, STATE_MAX_AGE));
  return nonce;
}

// 카카오계정(웹)으로 로그인. 모바일의 카카오톡 앱 로그인은 화면이 /auth/kakao/prepare 를 받아 SDK 로 연다.
router.get('/auth/kakao', (req, res) => {
  if (!config.kakao.enabled) throw new AppError(503, '카카오 로그인이 설정되지 않았습니다. 관리자에게 문의해 주세요.');
  res.redirect(kakao.authorizeUrl(issueState(req, res)));
});

// 화면이 로그인 창을 열 때 한 번 받는다 — 누른 뒤 받으면 사용자 제스처가 끊겨 브라우저가 앱 여는 것을 막는다.
router.get('/auth/kakao/prepare', (req, res) => {
  if (!config.kakao.easyEnabled) throw new AppError(503, '카카오톡 간편로그인이 설정되지 않았습니다.');
  const state = issueState(req, res);
  res.set('Cache-Control', 'no-store');
  sendOk(res, { jsKey: config.kakao.jsKey, redirectUri: config.kakao.redirectUri, state });
});

// 주소창으로 들어오는 경로라 실패해도 JSON 이 아니라 화면으로 돌려보낸다.
router.get('/auth/kakao/callback', wrap(async (req, res) => {
  const back = (q) => res.redirect(`/login?${q}`);
  if (req.query.error) return back('e=canceled');
  if (!config.kakao.enabled) return back('e=disabled');

  const stated = auth.signer.verify(auth.parseCookies(req)[STATE_COOKIE], KIND_STATE);
  res.clearCookie(STATE_COOKIE, { path: '/' });
  const nonce = String(req.query.state ?? '');
  if (!stated || !nonce || stated.n !== nonce) {
    log.warn('카카오 로그인 state 불일치', { reqId: req.id, hasCookie: !!stated });
    return back('e=state');
  }
  const code = String(req.query.code ?? '');
  if (!code) return back('e=nocode');

  let kakaoId;
  try {
    kakaoId = await kakao.fetchKakaoId(code);
  } catch (err) {
    log.error('카카오 로그인 실패', { cause: err.message, reqId: req.id });
    return back('e=failed');
  }

  // 처음 온 사람은 ONBOARDING 으로 만든다. 같은 사람이 두 창에서 동시에 와도 UNIQUE(kakao_id) 가 한 줄만 남긴다.
  await db.query(
    `INSERT INTO sm_members (kakao_id) VALUES (?) ON DUPLICATE KEY UPDATE last_login_at = NOW()`,
    [kakaoId]
  );
  const member = await db.one('SELECT id, status, suspend_reason FROM sm_members WHERE kakao_id = ?', [kakaoId]);
  if (member.status === 'SUSPENDED') {
    log.warn('이용 정지 계정의 로그인 시도', { id: member.id, reqId: req.id });
    return back('e=blocked');
  }
  auth.issueSession(req, res, member.id);
  log.info('카카오 로그인', { id: member.id, status: member.status, reqId: req.id });
  if (member.status === 'ONBOARDING') return res.redirect(`/onboarding?r=${encodeURIComponent(stated.r || '/')}`);
  res.redirect(stated.r || '/');
}));

router.post('/api/auth/logout', (req, res) => {
  auth.clearSession(res);
  sendOk(res, { ok: true });
});

// 화면이 처음 부르는 것 — 로그인 상태 · 설정 값.
router.get('/api/me', wrap(async (req, res) => {
  const me = auth.meView(req.account);
  let genres = [];
  if (me) {
    genres = (await db.query('SELECT genre_id FROM sm_member_genres WHERE member_id = ?', [me.id])).map((r) => r.genre_id);
  }
  sendOk(res, {
    me: me && { ...me, genreIds: genres },
    kakao: { enabled: config.kakao.enabled, easy: config.kakao.easyEnabled, jsKey: config.kakao.jsKey }, // jsKey 는 공개 키 — 카카오톡 공유(share.js)가 쓴다
    previewSeconds: config.previewSeconds,
    limits: {
      mediaMB: Math.floor(config.upload.mediaMax / 1048576),
      maxMinutes: Math.floor(config.media.maxSec / 60),
      imageMB: Math.floor(config.upload.imageMax / 1048576),
      quotaMB: Math.floor(config.upload.quota / 1048576),
    },
  });
}));

// ---- 중복 확인 ----

// 실시간 확인이라 자주 불린다 — 한 IP 가 1분에 60번까지.
const checkHits = new Map();
function checkLimit(req) {
  const now = Date.now();
  const key = req.ip;
  const rec = checkHits.get(key);
  if (!rec || now - rec.at > 60_000) {
    checkHits.set(key, { at: now, n: 1 });
    if (checkHits.size > 10000) for (const [k, r] of checkHits) if (now - r.at > 60_000) checkHits.delete(k);
    return;
  }
  rec.n += 1;
  if (rec.n > 60) throw new AppError(429, '잠시 후 다시 시도해 주세요.');
}

async function handleTaken(handle, exceptId = 0) {
  return !!(await db.one('SELECT id FROM sm_members WHERE handle = ? AND id <> ?', [handle, exceptId]));
}
async function nicknameTaken(nickname, exceptId = 0) {
  return !!(await db.one('SELECT id FROM sm_members WHERE nickname_key = ? AND id <> ?', [v.nicknameKey(nickname), exceptId]));
}

// GET /api/check/handle?value= · /api/check/nickname?value= — 로그인한 사람만(가입 중 포함)
router.get('/api/check/:what(handle|nickname)', auth.requireSession, wrap(async (req, res) => {
  checkLimit(req);
  const value = String(req.query.value ?? '');
  const me = req.account.id;
  if (req.params.what === 'handle') {
    const problem = v.handleProblem(value);
    if (problem) return sendOk(res, { ok: false, message: problem });
    const h = v.normHandle(value);
    if (await handleTaken(h, me)) return sendOk(res, { ok: false, message: '이미 사용 중인 계정명입니다.' });
    return sendOk(res, { ok: true, message: '사용할 수 있는 계정명입니다.', value: h });
  }
  const problem = v.nicknameProblem(value);
  if (problem) return sendOk(res, { ok: false, message: problem });
  if (await nicknameTaken(value, me)) return sendOk(res, { ok: false, message: '이미 사용 중인 닉네임입니다.' });
  sendOk(res, { ok: true, message: '사용할 수 있는 닉네임입니다.', value: v.cleanNickname(value) });
}));

/** 장르 id 가 모두 살아 있는 장르인지. */
async function assertGenres(ids) {
  if (!ids.length) return;
  const rows = await db.query(`SELECT id FROM sm_genres WHERE is_active = 1 AND id IN (${ids.map(() => '?').join(',')})`, ids);
  if (rows.length !== ids.length) throw new AppError(400, '없는 장르가 들어 있습니다. 화면을 새로고침해 주세요.');
}

/** UNIQUE 충돌 → 어느 칸인지 409 문구로. */
function dupMessage(err) {
  const m = String(err.sqlMessage || err.message);
  if (m.includes('uk_members_handle')) return '이미 사용 중인 계정명입니다.';
  if (m.includes('uk_members_nickname')) return '이미 사용 중인 닉네임입니다.';
  return '이미 사용 중인 값입니다.';
}

// ---- 첫 로그인 추가 정보 ----
// POST /api/onboarding { handle, nickname, genreIds[1~5], bio?, agree: true, age14: true }
router.post('/api/onboarding', auth.requireSession, wrap(async (req, res) => {
  const a = req.account;
  if (a.status !== 'ONBOARDING') throw new AppError(409, '이미 가입을 마쳤습니다.');
  const b = req.body ?? {};
  if (!v.bool(b.agree)) throw new AppError(400, '이용약관 · 개인정보처리방침에 동의해 주세요.');
  // 만 14세 미만은 보호자 동의가 필요해(개인정보 보호법) 받지 않는다.
  if (!v.bool(b.age14)) throw new AppError(400, '만 14세 이상만 가입할 수 있습니다.');

  const hp = v.handleProblem(b.handle);
  if (hp) throw new AppError(400, hp);
  const np = v.nicknameProblem(b.nickname);
  if (np) throw new AppError(400, np);
  const handle = v.normHandle(b.handle);
  const nickname = v.cleanNickname(b.nickname);
  const bio = v.text(b.bio, { label: '소개', max: 300 });
  const genreIds = v.genreIds(b.genreIds);
  await assertGenres(genreIds);

  try {
    await db.transaction(async (tx) => {
      const r = await tx.query(
        `UPDATE sm_members SET handle = ?, nickname = ?, nickname_key = ?, bio = ?, status = 'ACTIVE',
                terms_agreed_at = NOW(), activated_at = NOW()
          WHERE id = ? AND status = 'ONBOARDING'`,
        [handle, nickname, v.nicknameKey(nickname), bio, a.id]
      );
      if (!r.affectedRows) throw new AppError(409, '이미 가입을 마쳤습니다.');
      await tx.query('DELETE FROM sm_member_genres WHERE member_id = ?', [a.id]);
      for (const g of genreIds) await tx.query('INSERT INTO sm_member_genres (member_id, genre_id) VALUES (?, ?)', [a.id, g]);
      // 첫 플레이리스트를 하나 만들어 둔다 — 빈 화면에서 무엇을 할지 바로 보이게.
      await tx.query(`INSERT INTO sm_playlists (owner_id, title, is_public) VALUES (?, ?, 1)`, [a.id, `${nickname}의 플레이리스트`]);
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw new AppError(409, dupMessage(err));
    throw err;
  }
  log.info('가입 완료', { id: a.id, handle, reqId: req.id });
  sendOk(res, { handle });
}));

// ---- 프로필 사진(가입 중에도 올린다) ----
// POST /api/me/avatar — 본문은 이미지 바이트 그대로(화면이 canvas 로 줄여 보낸다)
router.post('/api/me/avatar', auth.requireSession, wrap(async (req, res) => {
  const name = await files.saveImage(req);
  const old = req.account.avatar_file;
  await db.query('UPDATE sm_members SET avatar_file = ? WHERE id = ?', [name, req.account.id]);
  await files.removeFiles([{ dir: 'images', name: old }]);
  sendOk(res, { avatarUrl: `/img/${name}` });
}));

router.delete('/api/me/avatar', auth.requireSession, wrap(async (req, res) => {
  const old = req.account.avatar_file;
  await db.query('UPDATE sm_members SET avatar_file = NULL WHERE id = ?', [req.account.id]);
  await files.removeFiles([{ dir: 'images', name: old }]);
  sendOk(res, { avatarUrl: null });
}));

export default router;
export { assertGenres, dupMessage, nicknameTaken };
