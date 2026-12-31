/* 내 정보 수정 · 내 보관함(내 곡 · 내 플레이리스트 · 좋아요 · 팔로잉) · 탈퇴. */

import express from 'express';

import config from '../lib/config.js';
import * as db from '../lib/db.js';
import * as auth from '../lib/auth.js';
import * as files from '../lib/files.js';
import * as kakao from '../lib/kakao.js';
import * as tracks from '../lib/tracks.js';
import log from '../logger.js';
import { AppError, sendOk, wrap } from '../lib/http.js';
import * as v from '../lib/validate.js';
import { packChannels } from '../lib/channels.js';
import { memberSql } from '../lib/visibility.js';
import { TRACK_COLS, img } from '../lib/views.js';
import { assertGenres, dupMessage, nicknameTaken } from './auth.js';
import { playlistCards } from './playlists.js';
import { storageUsed } from './tracks.js';

const router = express.Router();

const NICK_CHANGE_DAYS = 30;

// PATCH /api/me { nickname, bio, channels, genreIds, isPrivate } — 계정명은 바꾸지 않는다(주소라서).
router.patch('/api/me', auth.requireMember, wrap(async (req, res) => {
  const a = req.account;
  const b = req.body ?? {};
  const sets = [];
  const params = [];

  if (b.nickname !== undefined && v.cleanNickname(b.nickname) !== a.nickname) {
    const np = v.nicknameProblem(b.nickname);
    if (np) throw new AppError(400, np);
    const nick = v.cleanNickname(b.nickname);
    // 띄어쓰기 · 대소문자만 바꾸는 것은 같은 이름이라 기간 제한 없이 허용한다.
    const sameKey = v.nicknameKey(nick) === v.nicknameKey(a.nickname);
    if (!sameKey && a.nickname_changed_at) {
      const r = await db.one('SELECT DATEDIFF(NOW(), ?) AS d', [a.nickname_changed_at]);
      if (r.d < NICK_CHANGE_DAYS) throw new AppError(409, `닉네임은 ${NICK_CHANGE_DAYS}일에 한 번 바꿀 수 있습니다. (${NICK_CHANGE_DAYS - r.d}일 뒤 가능)`);
    }
    if (await nicknameTaken(nick, a.id)) throw new AppError(409, '이미 사용 중인 닉네임입니다.');
    sets.push('nickname = ?', 'nickname_key = ?');
    params.push(nick, v.nicknameKey(nick));
    if (!sameKey) sets.push('nickname_changed_at = NOW()');
  }
  if (b.bio !== undefined) { sets.push('bio = ?'); params.push(v.text(b.bio, { label: '소개', max: 300 })); }
  if (b.channels !== undefined) { sets.push('channels = ?'); params.push(packChannels(b.channels)); }
  if (b.isPrivate !== undefined) { sets.push('is_private = ?'); params.push(v.bool(b.isPrivate) ? 1 : 0); }
  const genreIds = b.genreIds !== undefined ? v.genreIds(b.genreIds) : null;
  if (genreIds) await assertGenres(genreIds);

  try {
    await db.transaction(async (tx) => {
      if (sets.length) await tx.query(`UPDATE sm_members SET ${sets.join(', ')} WHERE id = ?`, [...params, a.id]);
      if (genreIds) {
        await tx.query('DELETE FROM sm_member_genres WHERE member_id = ?', [a.id]);
        for (const g of genreIds) await tx.query('INSERT INTO sm_member_genres (member_id, genre_id) VALUES (?, ?)', [a.id, g]);
      }
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw new AppError(409, dupMessage(err));
    throw err;
  }
  sendOk(res, { ok: true });
}));

// GET /api/me/tracks — 내 곡 전부(비공개 · 가림 포함) + 저장 공간
router.get('/api/me/tracks', auth.requireMember, wrap(async (req, res) => {
  const me = req.account.id;
  const rows = await db.query(
    `SELECT ${TRACK_COLS} FROM sm_tracks t JOIN sm_members m ON m.id = t.owner_id WHERE t.owner_id = ? ORDER BY t.created_at DESC`,
    [me]
  );
  sendOk(res, {
    tracks: await tracks.views(req.account, rows),
    storage: { usedBytes: await storageUsed(me), quotaBytes: config.upload.quota },
  });
}));

// GET /api/me/playlists?trackId= — 내 플레이리스트(담기 창은 trackId 로 이미 담긴 곳을 표시)
router.get('/api/me/playlists', auth.requireMember, wrap(async (req, res) => {
  const me = req.account.id;
  const list = await playlistCards(req.account, { where: 'p.owner_id = ?', params: [me], order: 'p.updated_at DESC', limit: 200 });
  const trackId = Number(req.query.trackId);
  if (Number.isInteger(trackId) && trackId > 0 && list.length) {
    const rows = await db.query(
      `SELECT playlist_id FROM sm_playlist_tracks WHERE track_id = ? AND playlist_id IN (${list.map(() => '?').join(',')})`,
      [trackId, ...list.map((p) => p.id)]
    );
    const has = new Set(rows.map((r) => r.playlist_id));
    for (const p of list) p.containsTrack = has.has(p.id);
  }
  sendOk(res, list);
}));

// GET /api/me/likes — 좋아요한 곡(지금 보이는 것만)
router.get('/api/me/likes', auth.requireMember, wrap(async (req, res) => {
  const list = await tracks.list(req.account, {
    where: 't.id IN (SELECT track_id FROM sm_track_likes WHERE member_id = ?)',
    params: [req.account.id],
    order: 't.created_at DESC',
    limit: 500,
  });
  sendOk(res, list);
}));

// GET /api/me/following — 내가 팔로우한 사람(지금 보이는 사람만)
router.get('/api/me/following', auth.requireMember, wrap(async (req, res) => {
  const rows = await db.query(
    `SELECT m.id, m.handle, m.nickname, m.avatar_file, m.bio
       FROM sm_follows f JOIN sm_members m ON m.id = f.followee_id
      WHERE f.follower_id = ? AND ${memberSql('m', req.account)}
      ORDER BY f.created_at DESC LIMIT 500`,
    [req.account.id]
  );
  sendOk(res, rows.map((r) => ({ id: r.id, handle: r.handle, nickname: r.nickname, avatarUrl: img(r.avatar_file), bio: r.bio })));
}));

// DELETE /api/me { confirmHandle } — 탈퇴. 곡 · 플레이리스트 · 파일을 모두 지우고 카카오 연결을 끊는다.
router.delete('/api/me', auth.requireSession, wrap(async (req, res) => {
  const a = req.account;
  if (a.status === 'ACTIVE' && v.normHandle(req.body?.confirmHandle) !== a.handle) {
    throw new AppError(400, '확인을 위해 계정명을 정확히 입력해 주세요.');
  }
  // 지울 파일 목록을 먼저 모은다 — 행이 지워지면 이름을 알 길이 없다.
  const media = await db.query('SELECT file_name, cover_file FROM sm_tracks WHERE owner_id = ?', [a.id]);
  const uploads = await db.query('SELECT file_name FROM sm_uploads WHERE member_id = ?', [a.id]);
  const covers = await db.query('SELECT cover_file FROM sm_playlists WHERE owner_id = ?', [a.id]);

  await db.transaction(async (tx) => {
    // 남의 곡에 누른 좋아요 수를 먼저 되돌린다(행은 CASCADE 로 지워진다).
    await tx.query(
      `UPDATE sm_tracks t JOIN sm_track_likes l ON l.track_id = t.id
          SET t.like_count = GREATEST(0, CAST(t.like_count AS SIGNED) - 1)
        WHERE l.member_id = ?`,
      [a.id]
    );
    await tx.query('DELETE FROM sm_members WHERE id = ?', [a.id]);
  });
  auth.clearSession(res);

  await files.removeFiles([
    ...media.flatMap((r) => [{ dir: 'media', name: r.file_name }, { dir: 'images', name: r.cover_file }]),
    ...uploads.map((r) => ({ dir: 'media', name: r.file_name })),
    ...covers.map((r) => ({ dir: 'images', name: r.cover_file })),
    { dir: 'images', name: a.avatar_file },
  ]);
  await kakao.unlink(a.kakao_id);
  log.info('회원 탈퇴', { id: a.id, handle: a.handle, reqId: req.id });
  sendOk(res, { ok: true });
}));

export default router;
