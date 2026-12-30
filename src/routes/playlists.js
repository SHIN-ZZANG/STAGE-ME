/* 플레이리스트 — 만들기 · 고치기 · 지우기 · 곡 담기/빼기/순서. 상세 화면 데이터도 여기다. */

import express from 'express';

import * as db from '../lib/db.js';
import * as auth from '../lib/auth.js';
import * as files from '../lib/files.js';
import * as tracks from '../lib/tracks.js';
import { AppError, sendOk, wrap, idParam } from '../lib/http.js';
import * as v from '../lib/validate.js';
import { playlistSql, trackSql, vid } from '../lib/visibility.js';
import { TRACK_COLS, img, firstCover } from '../lib/views.js';

const router = express.Router();

const MAX_PLAYLISTS = 200;
const MAX_TRACKS_IN_PLAYLIST = 500;

async function ownPlaylist(req, id) {
  const p = await db.one('SELECT * FROM sm_playlists WHERE id = ? AND owner_id = ?', [id, req.account.id]);
  if (!p) throw new AppError(404, '플레이리스트를 찾을 수 없습니다.');
  return p;
}

function readFields(b, { partial }) {
  const out = {};
  if (!partial || b.title !== undefined) out.title = v.text(b.title, { label: '플레이리스트 이름', max: 60, required: true });
  if (!partial || b.description !== undefined) out.description = v.text(b.description, { label: '설명', max: 500 });
  if (!partial || b.isPublic !== undefined) out.is_public = b.isPublic === undefined ? 1 : (v.bool(b.isPublic) ? 1 : 0);
  return out;
}

// POST /api/playlists { title, description, isPublic, trackId? } — trackId 를 주면 만들면서 담는다("새 플레이리스트에 담기").
router.post('/api/playlists', auth.requireMember, wrap(async (req, res) => {
  const me = req.account.id;
  const f = readFields(req.body ?? {}, { partial: false });
  const n = await db.one('SELECT COUNT(*) AS n FROM sm_playlists WHERE owner_id = ?', [me]);
  if (n.n >= MAX_PLAYLISTS) throw new AppError(409, `플레이리스트는 ${MAX_PLAYLISTS}개까지 만들 수 있습니다.`);
  const trackId = req.body?.trackId ? idParam(req.body.trackId) : null;

  const id = await db.transaction(async (tx) => {
    const r = await tx.query('INSERT INTO sm_playlists (owner_id, title, description, is_public) VALUES (?, ?, ?, ?)',
      [me, f.title, f.description, f.is_public]);
    if (trackId) {
      const t = await tx.one(`SELECT t.id FROM sm_tracks t JOIN sm_members m ON m.id = t.owner_id WHERE t.id = ? AND ${trackSql('t', 'm', req.account)}`, [trackId]);
      if (!t) throw new AppError(404, '담을 수 없는 곡입니다.');
      await tx.query('INSERT INTO sm_playlist_tracks (playlist_id, track_id, position) VALUES (?, ?, 1)', [r.insertId, trackId]);
    }
    return r.insertId;
  });
  sendOk(res, { id }, 201);
}));

// GET /api/playlists/:id — 상세. 주인에게는 재생할 수 없게 된 곡(남의 곡이 비공개 · 가림)도 자리만 보인다.
router.get('/api/playlists/:id', wrap(async (req, res) => {
  const id = idParam(req.params.id);
  const viewer = req.account;
  const p = await db.one(
    `SELECT p.*, m.handle AS owner_handle, m.nickname AS owner_nickname, m.avatar_file AS owner_avatar
       FROM sm_playlists p JOIN sm_members m ON m.id = p.owner_id
      WHERE p.id = ? AND ${playlistSql('p', 'm', viewer)}`,
    [id]
  );
  if (!p) throw new AppError(404, '플레이리스트를 찾을 수 없습니다. 비공개이거나 삭제되었습니다.');
  const isOwner = vid(viewer) === p.owner_id;

  // 보이는 곡 — 공개 판정은 곡마다(trackSql). 순서대로.
  const rows = await db.query(
    `SELECT ${TRACK_COLS}, pt.position, pt.added_at
       FROM sm_playlist_tracks pt
       JOIN sm_tracks t ON t.id = pt.track_id
       JOIN sm_members m ON m.id = t.owner_id
      WHERE pt.playlist_id = ? AND ${trackSql('t', 'm', viewer)}
      ORDER BY pt.position, pt.added_at`,
    [id]
  );
  const items = (await tracks.views(viewer, rows)).map((t, i) => ({ ...t, position: rows[i].position }));

  // 주인에게만: 지금은 재생할 수 없는 곡의 자리(제목은 감춘다 — 남의 비공개 곡 제목이 새지 않게).
  let unavailable = [];
  if (isOwner) {
    unavailable = (await db.query(
      `SELECT pt.track_id, pt.position FROM sm_playlist_tracks pt
         JOIN sm_tracks t ON t.id = pt.track_id JOIN sm_members m ON m.id = t.owner_id
        WHERE pt.playlist_id = ? AND NOT ${trackSql('t', 'm', viewer)}`,
      [id]
    )).map((r) => ({ id: r.track_id, position: r.position, unavailable: true }));
  }

  const totalSec = items.reduce((s, t) => s + (t.durationSec || 0), 0);
  sendOk(res, {
    id: p.id,
    title: p.title,
    description: p.description,
    coverUrl: img(p.cover_file) || (items[0] ? items[0].coverUrl : null),
    hasOwnCover: !!p.cover_file,
    isPublic: !!p.is_public,
    isOwner,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
    owner: { id: p.owner_id, handle: p.owner_handle, nickname: p.owner_nickname, avatarUrl: img(p.owner_avatar) },
    tracks: items,
    unavailable,
    totalSec,
  });
}));

router.patch('/api/playlists/:id', auth.requireMember, wrap(async (req, res) => {
  const p = await ownPlaylist(req, idParam(req.params.id));
  const f = readFields(req.body ?? {}, { partial: true });
  const keys = Object.keys(f);
  if (keys.length) await db.query(`UPDATE sm_playlists SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...keys.map((k) => f[k]), p.id]);
  sendOk(res, { id: p.id });
}));

router.delete('/api/playlists/:id', auth.requireMember, wrap(async (req, res) => {
  const p = await ownPlaylist(req, idParam(req.params.id));
  await db.query('DELETE FROM sm_playlists WHERE id = ?', [p.id]);
  await files.removeFiles([{ dir: 'images', name: p.cover_file }]);
  sendOk(res, { id: p.id });
}));

router.post('/api/playlists/:id/cover', auth.requireMember, wrap(async (req, res) => {
  const p = await ownPlaylist(req, idParam(req.params.id));
  const name = await files.saveImage(req);
  await db.query('UPDATE sm_playlists SET cover_file = ? WHERE id = ?', [name, p.id]);
  await files.removeFiles([{ dir: 'images', name: p.cover_file }]);
  sendOk(res, { coverUrl: `/img/${name}` });
}));

router.delete('/api/playlists/:id/cover', auth.requireMember, wrap(async (req, res) => {
  const p = await ownPlaylist(req, idParam(req.params.id));
  await db.query('UPDATE sm_playlists SET cover_file = NULL WHERE id = ?', [p.id]);
  await files.removeFiles([{ dir: 'images', name: p.cover_file }]);
  sendOk(res, { ok: true });
}));

// POST /api/playlists/:id/tracks { trackId } — 끝에 담는다. 남의 곡은 공개 곡만(trackSql).
router.post('/api/playlists/:id/tracks', auth.requireMember, wrap(async (req, res) => {
  const pid = idParam(req.params.id);
  const tid = idParam(req.body?.trackId);
  const result = await db.transaction(async (tx) => {
    const p = await tx.one('SELECT id FROM sm_playlists WHERE id = ? AND owner_id = ? FOR UPDATE', [pid, req.account.id]);
    if (!p) throw new AppError(404, '플레이리스트를 찾을 수 없습니다.');
    const t = await tx.one(`SELECT t.id FROM sm_tracks t JOIN sm_members m ON m.id = t.owner_id WHERE t.id = ? AND ${trackSql('t', 'm', req.account)}`, [tid]);
    if (!t) throw new AppError(404, '담을 수 없는 곡입니다. 비공개이거나 삭제된 곡입니다.');
    const cnt = await tx.one('SELECT COUNT(*) AS n, COALESCE(MAX(position), 0) AS maxPos FROM sm_playlist_tracks WHERE playlist_id = ?', [pid]);
    if (await tx.one('SELECT 1 AS x FROM sm_playlist_tracks WHERE playlist_id = ? AND track_id = ?', [pid, tid])) return { already: true };
    if (cnt.n >= MAX_TRACKS_IN_PLAYLIST) throw new AppError(409, `플레이리스트 하나에는 ${MAX_TRACKS_IN_PLAYLIST}곡까지 담을 수 있습니다.`);
    await tx.query('INSERT INTO sm_playlist_tracks (playlist_id, track_id, position) VALUES (?, ?, ?)', [pid, tid, Number(cnt.maxPos) + 1]);
    await tx.query('UPDATE sm_playlists SET updated_at = NOW() WHERE id = ?', [pid]);
    return { already: false };
  });
  sendOk(res, result);
}));

router.delete('/api/playlists/:id/tracks/:trackId', auth.requireMember, wrap(async (req, res) => {
  const p = await ownPlaylist(req, idParam(req.params.id));
  await db.query('DELETE FROM sm_playlist_tracks WHERE playlist_id = ? AND track_id = ?', [p.id, idParam(req.params.trackId)]);
  await db.query('UPDATE sm_playlists SET updated_at = NOW() WHERE id = ?', [p.id]);
  sendOk(res, { ok: true });
}));

// PUT /api/playlists/:id/order { trackIds: [...] } — 화면에 보이는 순서 그대로. 빠진 곡(재생 불가 자리)은 뒤로 간다.
router.put('/api/playlists/:id/order', auth.requireMember, wrap(async (req, res) => {
  const pid = idParam(req.params.id);
  const ids = Array.isArray(req.body?.trackIds) ? req.body.trackIds.map(Number).filter(Number.isInteger) : [];
  await db.transaction(async (tx) => {
    const p = await tx.one('SELECT id FROM sm_playlists WHERE id = ? AND owner_id = ? FOR UPDATE', [pid, req.account.id]);
    if (!p) throw new AppError(404, '플레이리스트를 찾을 수 없습니다.');
    const rows = await tx.query('SELECT track_id FROM sm_playlist_tracks WHERE playlist_id = ? ORDER BY position, added_at', [pid]);
    const have = rows.map((r) => r.track_id);
    const set = new Set(have);
    const ordered = [...new Set(ids)].filter((x) => set.has(x));
    const rest = have.filter((x) => !ordered.includes(x));
    let pos = 1;
    for (const tid of [...ordered, ...rest]) {
      await tx.query('UPDATE sm_playlist_tracks SET position = ? WHERE playlist_id = ? AND track_id = ?', [pos++, pid, tid]);
    }
    await tx.query('UPDATE sm_playlists SET updated_at = NOW() WHERE id = ?', [pid]);
  });
  sendOk(res, { ok: true });
}));

/** 플레이리스트 카드 목록 — 곡 수 · 첫 곡 표지는 viewer 에게 보이는 곡 기준. */
async function playlistCards(viewer, { where, params = [], order = 'p.updated_at DESC', limit = 50, offset = 0 }) {
  const rows = await db.query(
    `SELECT p.id, p.owner_id, p.title, p.description, p.cover_file, p.is_public, p.updated_at,
            m.handle AS owner_handle, m.nickname AS owner_nickname, m.avatar_file AS owner_avatar
       FROM sm_playlists p JOIN sm_members m ON m.id = p.owner_id
      WHERE ${playlistSql('p', 'm', viewer)} AND (${where})
      ORDER BY ${order}
      LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const stats = await db.query(
    `SELECT pt.playlist_id, COUNT(*) AS n,
            SUBSTRING_INDEX(GROUP_CONCAT(CONCAT_WS('|', COALESCE(t.cover_file, ''), t.source, COALESCE(t.youtube_id, '')) ORDER BY pt.position SEPARATOR ','), ',', 1) AS first
       FROM sm_playlist_tracks pt JOIN sm_tracks t ON t.id = pt.track_id JOIN sm_members m ON m.id = t.owner_id
      WHERE pt.playlist_id IN (${ids.map(() => '?').join(',')}) AND ${trackSql('t', 'm', viewer)}
      GROUP BY pt.playlist_id`,
    ids
  );
  const byId = new Map(stats.map((s) => [s.playlist_id, s]));
  return rows.map((r) => {
    const s = byId.get(r.id);
    let cover = img(r.cover_file);
    if (!cover && s?.first) {
      const [cf, src, yt] = s.first.split('|');
      cover = firstCover(cf || null, src, yt || null);
    }
    return {
      id: r.id,
      title: r.title,
      description: r.description,
      coverUrl: cover,
      isPublic: !!r.is_public,
      trackCount: s ? Number(s.n) : 0,
      updatedAt: r.updated_at,
      owner: { id: r.owner_id, handle: r.owner_handle, nickname: r.owner_nickname, avatarUrl: img(r.owner_avatar) },
    };
  });
}

export default router;
export { playlistCards };
