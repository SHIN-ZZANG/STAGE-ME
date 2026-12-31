/* 둘러보기 — 장르 · 홈 · 프로필(/@handle) · 팔로우 · 검색 · 신고. 비로그인도 연다(쓰기만 로그인). */

import express from 'express';

import config from '../lib/config.js';
import * as db from '../lib/db.js';
import { reportAlert } from '../lib/notify.js';
import { strikesSql } from '../lib/strikes.js';
import * as auth from '../lib/auth.js';
import * as tracks from '../lib/tracks.js';
import log from '../logger.js';
import { AppError, sendOk, wrap, idParam, paging } from '../lib/http.js';
import * as v from '../lib/validate.js';
import { readChannels } from '../lib/channels.js';
import { memberSql, playlistSql, trackSql, vid } from '../lib/visibility.js';
import { img } from '../lib/views.js';
import { playlistCards } from './playlists.js';

const router = express.Router();

router.get('/api/genres', wrap(async (req, res) => {
  res.set('Cache-Control', 'no-cache');
  sendOk(res, await db.query('SELECT id, name FROM sm_genres WHERE is_active = 1 ORDER BY sort_order, name'));
}));

/** 사람 카드 목록(보이는 사람만) + 공개 곡 수 · 팔로워 수. */
async function memberCards(viewer, { where, params = [], order = 'm.activated_at DESC', limit = 20, offset = 0 }) {
  const rows = await db.query(
    `SELECT m.id, m.handle, m.nickname, m.avatar_file, m.bio,
            (SELECT COUNT(*) FROM sm_follows f WHERE f.followee_id = m.id) AS follower_count,
            (SELECT COUNT(*) FROM sm_tracks t WHERE t.owner_id = m.id AND ${trackSql('t', 'm', viewer)}) AS track_count
       FROM sm_members m
      WHERE ${memberSql('m', viewer)} AND (${where})
      ORDER BY ${order}
      LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  return rows.map((r) => ({
    id: r.id, handle: r.handle, nickname: r.nickname, avatarUrl: img(r.avatar_file), bio: r.bio,
    followerCount: Number(r.follower_count), trackCount: Number(r.track_count),
  }));
}

// GET /api/home?genre= — 새로 올라온 곡 · 인기 곡(좋아요) · 새 뮤지션
router.get('/api/home', wrap(async (req, res) => {
  const viewer = req.account;
  const genre = Number(req.query.genre) || 0;
  const gWhere = genre ? 't.genre_id = ?' : '1=1';
  const gParams = genre ? [genre] : [];
  // 남의 비공개는 trackSql 이 거르지만, 홈은 "둘러보기"라 내 비공개 곡도 빼고 공개 곡만 보인다.
  const latest = await tracks.list(viewer, { where: `t.is_public = 1 AND ${gWhere}`, params: gParams, order: 't.created_at DESC', limit: 20 });
  const popular = await tracks.list(viewer, {
    where: `t.is_public = 1 AND ${gWhere} AND t.created_at >= NOW() - INTERVAL 90 DAY`, params: gParams,
    order: 't.like_count DESC, t.play_count DESC, t.created_at DESC', limit: 20,
  });
  const mWhere = genre ? 'm.is_private = 0 AND m.id IN (SELECT member_id FROM sm_member_genres WHERE genre_id = ?)' : 'm.is_private = 0';
  const creators = await memberCards(viewer, {
    // 공개 곡이 없어도(전부 비공개 · 아직 안 올림) 공개 계정이면 뮤지션으로 보인다. 비공개 계정은 memberSql 이 거른다.
    where: mWhere,
    params: genre ? [genre] : [], order: 'm.activated_at DESC', limit: 12,
  });
  sendOk(res, { latest, popular, creators });
}));

// GET /api/members/:handle — 프로필(/@handle). 비공개 · 정지 · 없는 계정은 모두 같은 404(있는지조차 안 드러낸다).
router.get('/api/members/:handle', wrap(async (req, res) => {
  const viewer = req.account;
  const handle = v.normHandle(req.params.handle);
  const m = await db.one(
    `SELECT m.id, m.handle, m.nickname, m.avatar_file, m.bio, m.channels, m.is_private, m.activated_at
       FROM sm_members m WHERE m.handle = ? AND ${memberSql('m', viewer)}`,
    [handle]
  );
  if (!m) throw new AppError(404, '찾을 수 없는 계정입니다.');
  const isMe = vid(viewer) === m.id;
  const genres = await db.query(
    'SELECT g.id, g.name FROM sm_member_genres mg JOIN sm_genres g ON g.id = mg.genre_id WHERE mg.member_id = ? ORDER BY g.sort_order',
    [m.id]
  );
  const counts = await db.one(
    `SELECT (SELECT COUNT(*) FROM sm_follows WHERE followee_id = ?) AS followers,
            (SELECT COUNT(*) FROM sm_follows WHERE follower_id = ?) AS following,
            (SELECT COALESCE(SUM(like_count), 0) FROM sm_tracks WHERE owner_id = ? AND is_public = 1 AND is_hidden = 0) AS likes,
            (SELECT COALESCE(SUM(play_count), 0) FROM sm_tracks WHERE owner_id = ? AND is_public = 1 AND is_hidden = 0) AS plays`,
    [m.id, m.id, m.id, m.id]
  );
  const following = vid(viewer) && !isMe
    ? !!(await db.one('SELECT 1 AS x FROM sm_follows WHERE follower_id = ? AND followee_id = ?', [vid(viewer), m.id]))
    : false;
  const playlists = await playlistCards(viewer, { where: 'p.owner_id = ?', params: [m.id], order: 'p.updated_at DESC', limit: 100 });
  const trackList = await tracks.list(viewer, { where: 't.owner_id = ?', params: [m.id], order: 't.like_count DESC, t.created_at DESC', limit: 200 });

  sendOk(res, {
    member: { id: m.id, handle: m.handle, nickname: m.nickname, avatarUrl: img(m.avatar_file), bio: m.bio, channels: readChannels(m.channels), isPrivate: !!m.is_private, joinedAt: m.activated_at },
    genres,
    counts: { followers: Number(counts.followers), following: Number(counts.following), likes: Number(counts.likes), plays: Number(counts.plays) },
    isMe,
    following,
    // 주인 화면에는 내 비공개 플레이리스트 · 곡도 보인다(공개 판정이 본인을 통과시킨다).
    playlists: isMe ? playlists : playlists.filter((p) => p.trackCount > 0 || p.isPublic),
    tracks: trackList,
  });
}));

// 팔로우 · 언팔로우
async function setFollow(req, res, on) {
  const me = req.account.id;
  const target = await db.one(`SELECT m.id FROM sm_members m WHERE m.handle = ? AND ${memberSql('m', req.account)}`, [v.normHandle(req.params.handle)]);
  if (!target) throw new AppError(404, '찾을 수 없는 계정입니다.');
  if (target.id === me) throw new AppError(400, '나를 팔로우할 수 없습니다.');
  if (on) await db.query('INSERT IGNORE INTO sm_follows (follower_id, followee_id) VALUES (?, ?)', [me, target.id]);
  else await db.query('DELETE FROM sm_follows WHERE follower_id = ? AND followee_id = ?', [me, target.id]);
  const c = await db.one('SELECT COUNT(*) AS n FROM sm_follows WHERE followee_id = ?', [target.id]);
  sendOk(res, { following: on, followers: Number(c.n) });
}
router.post('/api/members/:handle/follow', auth.requireMember, wrap((req, res) => setFollow(req, res, true)));
router.delete('/api/members/:handle/follow', auth.requireMember, wrap((req, res) => setFollow(req, res, false)));

/** LIKE 검색어 — % _ \ 를 글자로 찾게 이스케이프. */
const likeArg = (q) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

// GET /api/search?q=&type=all|people|playlists|tracks&page=
// 비공개 계정 · 비공개 플레이리스트 · 비공개 곡은 공개 판정(visibility.js)이 거른다 — 본인 것도 검색에는 안 나온다.
router.get('/api/search', wrap(async (req, res) => {
  const viewer = req.account;
  const q = String(req.query.q ?? '').normalize('NFC').trim().slice(0, 50);
  const type = ['all', 'people', 'playlists', 'tracks'].includes(req.query.type) ? req.query.type : 'all';
  if (q.length < 1) return sendOk(res, { q, people: [], playlists: [], tracks: [] });
  const { size, offset } = paging(req.query, type === 'all' ? 8 : 20);
  const arg = likeArg(q);
  // @shinzzang 처럼 붙여 넣어도 찾는다.
  const handleArg = likeArg(q.replace(/^@/, '').toLowerCase());

  const out = { q, people: [], playlists: [], tracks: [] };
  if (type === 'all' || type === 'people') {
    out.people = await memberCards(viewer, {
      where: 'm.is_private = 0 AND (m.nickname LIKE ? OR m.handle LIKE ?)', params: [arg, handleArg],
      order: 'm.activated_at DESC', limit: size, offset,
    });
    // 계정명 · 닉네임이 정확히 같은 사람을 맨 앞으로.
    const exact = q.replace(/^@/, '').toLowerCase();
    out.people.sort((a, b) => (b.handle === exact || b.nickname === q) - (a.handle === exact || a.nickname === q));
  }
  if (type === 'all' || type === 'playlists') {
    out.playlists = (await playlistCards(viewer, {
      where: 'p.is_public = 1 AND m.is_private = 0 AND p.title LIKE ?', params: [arg], order: 'p.updated_at DESC', limit: size, offset,
    }));
  }
  if (type === 'all' || type === 'tracks') {
    out.tracks = await tracks.list(viewer, {
      where: 't.is_public = 1 AND m.is_private = 0 AND (t.title LIKE ? OR t.original_artist LIKE ?)', params: [arg, arg],
      order: 't.like_count DESC, t.created_at DESC', limit: size, offset,
    });
  }
  sendOk(res, out);
}));

// POST /api/reports { targetType, targetId, reason, detail, contact } — 저작권 신고는 비로그인도 낸다.
const reportHits = new Map();
router.post('/api/reports', wrap(async (req, res) => {
  const b = req.body ?? {};
  const targetType = String(b.targetType ?? '').toUpperCase();
  const reason = String(b.reason ?? '').toUpperCase();
  if (!['TRACK', 'PLAYLIST', 'MEMBER'].includes(targetType)) throw new AppError(400, '신고 대상이 올바르지 않습니다.');
  if (!['COPYRIGHT', 'ABUSE', 'SPAM', 'ETC'].includes(reason)) throw new AppError(400, '신고 사유를 골라 주세요.');
  if (!req.account && reason !== 'COPYRIGHT') throw new AppError(401, '로그인한 뒤 신고해 주세요. (저작권 신고는 로그인 없이 할 수 있습니다)');
  const targetId = idParam(b.targetId);
  const detail = v.text(b.detail, { label: '신고 내용', max: 2000, required: reason === 'COPYRIGHT' || reason === 'ETC' });
  const contact = v.text(b.contact, { label: '연락처', max: 200, required: !req.account });

  // 한 사람(비로그인은 IP)이 1시간에 20건까지.
  const key = req.account?.id ?? req.ip;
  const now = Date.now();
  const hits = (reportHits.get(key) || []).filter((t) => now - t < 3600_000);
  if (hits.length >= 20) throw new AppError(429, '신고가 너무 많습니다. 잠시 후 다시 시도해 주세요.');
  hits.push(now);
  reportHits.set(key, hits);

  const table = { TRACK: 'sm_tracks', PLAYLIST: 'sm_playlists', MEMBER: 'sm_members' }[targetType];
  if (!(await db.one(`SELECT id FROM ${table} WHERE id = ?`, [targetId]))) throw new AppError(404, '신고할 대상을 찾을 수 없습니다.');

  const r = await db.query(
    'INSERT INTO sm_reports (reporter_id, target_type, target_id, reason, detail, contact) VALUES (?, ?, ?, ?, ?, ?)',
    [req.account?.id ?? null, targetType, targetId, reason, detail, contact]
  );
  log.info('신고 접수', { reportId: r.insertId, targetType, targetId, reason, reqId: req.id });
  // 운영자에게 바로 알린다(디스코드). 대상 이름 · 그 회원의 저작권 가림 곡 수를 함께.
  if (config.notify.reportWebhook) {
    const info = await db.one(
      targetType === 'TRACK'
        ? `SELECT CONCAT(t.title, ' — @', m.handle) AS label, ${strikesSql('m.id')} AS strikes FROM sm_tracks t JOIN sm_members m ON m.id = t.owner_id WHERE t.id = ?`
        : targetType === 'PLAYLIST'
          ? `SELECT CONCAT(p.title, ' — @', m.handle) AS label, ${strikesSql('m.id')} AS strikes FROM sm_playlists p JOIN sm_members m ON m.id = p.owner_id WHERE p.id = ?`
          : `SELECT CONCAT(m.nickname, ' @', m.handle) AS label, ${strikesSql('m.id')} AS strikes FROM sm_members m WHERE m.id = ?`,
      [targetId]
    ).catch((err) => { log.warn('신고 알림 정보 조회 실패', { cause: err.message }); return null; });
    reportAlert({ id: r.insertId, targetType, targetId, reason, label: info?.label, detail, hasContact: !!contact, strikes: Number(info?.strikes || 0) });
  }
  sendOk(res, { id: r.insertId }, 201);
}));

export default router;
export { memberCards, playlistSql };
