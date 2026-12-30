/* 관리자 API(/admin/api/*) — 서비스관리자(role = 'ADMIN', SQL 로만 정한다)만.
   회원 이용 정지 · 곡 가리기/삭제 · 신고 처리 · 장르 관리 · 현황. */

import express from 'express';

import * as db from '../lib/db.js';
import * as auth from '../lib/auth.js';
import * as files from '../lib/files.js';
import log from '../logger.js';
import { AppError, sendOk, wrap, idParam, paging } from '../lib/http.js';
import * as v from '../lib/validate.js';
import { img } from '../lib/views.js';
import { thumbUrl } from '../lib/youtube.js';

const router = express.Router();
router.use('/api', auth.requireAdmin);

const likeArg = (q) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

router.get('/api/stats', wrap(async (req, res) => {
  const r = await db.one(
    `SELECT (SELECT COUNT(*) FROM sm_members WHERE status = 'ACTIVE') AS members,
            (SELECT COUNT(*) FROM sm_members WHERE status = 'ONBOARDING') AS onboarding,
            (SELECT COUNT(*) FROM sm_members WHERE status = 'SUSPENDED') AS suspended,
            (SELECT COUNT(*) FROM sm_members WHERE activated_at >= CURDATE()) AS joinedToday,
            (SELECT COUNT(*) FROM sm_tracks) AS tracks,
            (SELECT COUNT(*) FROM sm_tracks WHERE created_at >= CURDATE()) AS tracksToday,
            (SELECT COUNT(*) FROM sm_tracks WHERE is_hidden = 1) AS hiddenTracks,
            (SELECT COUNT(*) FROM sm_playlists) AS playlists,
            (SELECT COUNT(*) FROM sm_reports WHERE status = 'OPEN') AS openReports,
            (SELECT COALESCE(SUM(file_size), 0) FROM sm_tracks) AS storageBytes`
  );
  sendOk(res, Object.fromEntries(Object.entries(r).map(([k, x]) => [k, Number(x)])));
}));

// ---- 회원 ----
router.get('/api/members', wrap(async (req, res) => {
  const { size, offset, page } = paging(req.query, 30);
  const q = String(req.query.q ?? '').trim();
  const status = ['ACTIVE', 'ONBOARDING', 'SUSPENDED'].includes(req.query.status) ? req.query.status : null;
  const where = [];
  const params = [];
  if (q) { where.push('(m.handle LIKE ? OR m.nickname LIKE ?)'); params.push(likeArg(q.replace(/^@/, '').toLowerCase()), likeArg(q)); }
  if (status) { where.push('m.status = ?'); params.push(status); }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (await db.one(`SELECT COUNT(*) AS n FROM sm_members m ${w}`, params)).n;
  const rows = await db.query(
    `SELECT m.id, m.handle, m.nickname, m.avatar_file, m.is_private, m.role, m.status, m.suspend_reason, m.created_at, m.activated_at, m.last_login_at,
            (SELECT COUNT(*) FROM sm_tracks t WHERE t.owner_id = m.id) AS tracks,
            (SELECT COALESCE(SUM(file_size), 0) FROM sm_tracks t WHERE t.owner_id = m.id) AS bytes
       FROM sm_members m ${w} ORDER BY m.id DESC LIMIT ? OFFSET ?`,
    [...params, size, offset]
  );
  sendOk(res, {
    total: Number(total), page, size,
    items: rows.map((r) => ({ ...r, avatarUrl: img(r.avatar_file), avatar_file: undefined, tracks: Number(r.tracks), bytes: Number(r.bytes) })),
  });
}));

router.post('/api/members/:id/suspend', wrap(async (req, res) => {
  const id = idParam(req.params.id);
  if (id === req.account.id) throw new AppError(400, '나를 정지할 수 없습니다.');
  const reason = v.text(req.body?.reason, { label: '정지 사유', max: 300, required: true });
  const r = await db.query(`UPDATE sm_members SET status = 'SUSPENDED', suspend_reason = ? WHERE id = ? AND role <> 'ADMIN'`, [reason, id]);
  if (!r.affectedRows) throw new AppError(404, '정지할 수 없는 계정입니다(없거나 관리자).');
  log.info('회원 이용 정지', { id, by: req.account.id, reqId: req.id });
  sendOk(res, { ok: true });
}));

router.post('/api/members/:id/unsuspend', wrap(async (req, res) => {
  const id = idParam(req.params.id);
  // 추가 정보를 넣기 전에 정지된 계정은 가입 중으로 돌린다.
  await db.query(
    `UPDATE sm_members SET status = IF(handle IS NULL, 'ONBOARDING', 'ACTIVE'), suspend_reason = NULL WHERE id = ? AND status = 'SUSPENDED'`,
    [id]
  );
  log.info('회원 정지 해제', { id, by: req.account.id, reqId: req.id });
  sendOk(res, { ok: true });
}));

// ---- 곡 ----
router.get('/api/tracks', wrap(async (req, res) => {
  const { size, offset, page } = paging(req.query, 30);
  const q = String(req.query.q ?? '').trim();
  const where = [];
  const params = [];
  if (q) { where.push('(t.title LIKE ? OR t.original_artist LIKE ? OR m.handle LIKE ? OR m.nickname LIKE ?)'); const a = likeArg(q); params.push(a, a, likeArg(q.replace(/^@/, '').toLowerCase()), a); }
  if (req.query.hidden === '1') where.push('t.is_hidden = 1');
  if (req.query.id) { where.push('t.id = ?'); params.push(idParam(req.query.id)); }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (await db.one(`SELECT COUNT(*) AS n FROM sm_tracks t JOIN sm_members m ON m.id = t.owner_id ${w}`, params)).n;
  const rows = await db.query(
    `SELECT t.id, t.title, t.original_artist, t.source, t.youtube_id, t.cover_file, t.file_size, t.duration_sec, t.is_public, t.is_hidden,
            t.hidden_reason, t.like_count, t.play_count, t.created_at, m.id AS owner_id, m.handle, m.nickname
       FROM sm_tracks t JOIN sm_members m ON m.id = t.owner_id ${w} ORDER BY t.id DESC LIMIT ? OFFSET ?`,
    [...params, size, offset]
  );
  sendOk(res, {
    total: Number(total), page, size,
    items: rows.map((r) => ({ ...r, coverUrl: img(r.cover_file) || (r.youtube_id ? thumbUrl(r.youtube_id) : null), cover_file: undefined })),
  });
}));

router.post('/api/tracks/:id/hide', wrap(async (req, res) => {
  const id = idParam(req.params.id);
  const reason = v.text(req.body?.reason, { label: '가림 사유', max: 300, required: true });
  const r = await db.query('UPDATE sm_tracks SET is_hidden = 1, hidden_reason = ? WHERE id = ?', [reason, id]);
  if (!r.affectedRows) throw new AppError(404, '곡을 찾을 수 없습니다.');
  log.info('곡 가림', { trackId: id, by: req.account.id, reqId: req.id });
  sendOk(res, { ok: true });
}));

router.post('/api/tracks/:id/unhide', wrap(async (req, res) => {
  const id = idParam(req.params.id);
  await db.query('UPDATE sm_tracks SET is_hidden = 0, hidden_reason = NULL WHERE id = ?', [id]);
  log.info('곡 가림 해제', { trackId: id, by: req.account.id, reqId: req.id });
  sendOk(res, { ok: true });
}));

router.delete('/api/tracks/:id', wrap(async (req, res) => {
  const id = idParam(req.params.id);
  const t = await db.one('SELECT id, file_name, cover_file FROM sm_tracks WHERE id = ?', [id]);
  if (!t) throw new AppError(404, '곡을 찾을 수 없습니다.');
  await db.query('DELETE FROM sm_tracks WHERE id = ?', [id]);
  await files.removeFiles([{ dir: 'media', name: t.file_name }, { dir: 'images', name: t.cover_file }]);
  log.info('곡 삭제(관리자)', { trackId: id, by: req.account.id, reqId: req.id });
  sendOk(res, { ok: true });
}));

// ---- 신고 ----
router.get('/api/reports', wrap(async (req, res) => {
  const { size, offset, page } = paging(req.query, 30);
  const status = ['OPEN', 'DONE', 'REJECTED'].includes(req.query.status) ? req.query.status : 'OPEN';
  const total = (await db.one('SELECT COUNT(*) AS n FROM sm_reports WHERE status = ?', [status])).n;
  const rows = await db.query(
    `SELECT r.*, rm.handle AS reporter_handle,
            CASE r.target_type
              WHEN 'TRACK' THEN (SELECT CONCAT(t.title, ' — @', m.handle) FROM sm_tracks t JOIN sm_members m ON m.id = t.owner_id WHERE t.id = r.target_id)
              WHEN 'PLAYLIST' THEN (SELECT CONCAT(p.title, ' — @', m.handle) FROM sm_playlists p JOIN sm_members m ON m.id = p.owner_id WHERE p.id = r.target_id)
              WHEN 'MEMBER' THEN (SELECT CONCAT(m.nickname, ' @', m.handle) FROM sm_members m WHERE m.id = r.target_id)
            END AS target_label,
            CASE r.target_type
              WHEN 'TRACK' THEN (SELECT t.is_hidden FROM sm_tracks t WHERE t.id = r.target_id)
            END AS target_hidden,
            CASE r.target_type
              WHEN 'MEMBER' THEN (SELECT m.handle FROM sm_members m WHERE m.id = r.target_id)
              WHEN 'TRACK' THEN (SELECT m.handle FROM sm_tracks t JOIN sm_members m ON m.id = t.owner_id WHERE t.id = r.target_id)
              WHEN 'PLAYLIST' THEN (SELECT m.handle FROM sm_playlists p JOIN sm_members m ON m.id = p.owner_id WHERE p.id = r.target_id)
            END AS target_handle
       FROM sm_reports r LEFT JOIN sm_members rm ON rm.id = r.reporter_id
      WHERE r.status = ? ORDER BY r.id DESC LIMIT ? OFFSET ?`,
    [status, size, offset]
  );
  sendOk(res, { total: Number(total), page, size, items: rows });
}));

router.post('/api/reports/:id', wrap(async (req, res) => {
  const id = idParam(req.params.id);
  const status = String(req.body?.status ?? '');
  if (!['DONE', 'REJECTED', 'OPEN'].includes(status)) throw new AppError(400, '처리 상태가 올바르지 않습니다.');
  const note = v.text(req.body?.note, { label: '처리 메모', max: 500 });
  const r = await db.query(
    `UPDATE sm_reports SET status = ?, admin_note = ?, handled_by = IF(? = 'OPEN', NULL, ?), handled_at = IF(? = 'OPEN', NULL, NOW()) WHERE id = ?`,
    [status, note, status, req.account.id, status, id]
  );
  if (!r.affectedRows) throw new AppError(404, '신고를 찾을 수 없습니다.');
  sendOk(res, { ok: true });
}));

// ---- 장르 ----
router.get('/api/genres', wrap(async (req, res) => {
  sendOk(res, await db.query(
    `SELECT g.*, (SELECT COUNT(*) FROM sm_member_genres mg WHERE mg.genre_id = g.id) AS members,
            (SELECT COUNT(*) FROM sm_tracks t WHERE t.genre_id = g.id) AS tracks
       FROM sm_genres g ORDER BY g.sort_order, g.name`
  ));
}));

router.post('/api/genres', wrap(async (req, res) => {
  const name = v.text(req.body?.name, { label: '장르 이름', max: 30, required: true });
  const sort = Number.parseInt(req.body?.sortOrder, 10) || 500;
  try {
    const r = await db.query('INSERT INTO sm_genres (name, sort_order) VALUES (?, ?)', [name, sort]);
    sendOk(res, { id: r.insertId }, 201);
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw new AppError(409, '같은 이름의 장르가 있습니다.');
    throw err;
  }
}));

router.patch('/api/genres/:id', wrap(async (req, res) => {
  const id = idParam(req.params.id);
  const b = req.body ?? {};
  const sets = [];
  const params = [];
  if (b.name !== undefined) { sets.push('name = ?'); params.push(v.text(b.name, { label: '장르 이름', max: 30, required: true })); }
  if (b.sortOrder !== undefined) { sets.push('sort_order = ?'); params.push(Number.parseInt(b.sortOrder, 10) || 0); }
  if (b.isActive !== undefined) { sets.push('is_active = ?'); params.push(v.bool(b.isActive) ? 1 : 0); }
  if (!sets.length) return sendOk(res, { ok: true });
  try {
    await db.query(`UPDATE sm_genres SET ${sets.join(', ')} WHERE id = ?`, [...params, id]);
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw new AppError(409, '같은 이름의 장르가 있습니다.');
    throw err;
  }
  sendOk(res, { ok: true });
}));

export default router;
