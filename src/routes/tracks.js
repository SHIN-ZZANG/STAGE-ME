/* 곡 — 업로드 · 등록 · 수정 · 삭제 · 재생 주소 · 좋아요 · 재생 수. 재생 파일 서빙(/media/<토큰>)도 여기다. */

import path from 'path';
import express from 'express';

import config from '../lib/config.js';
import * as db from '../lib/db.js';
import * as auth from '../lib/auth.js';
import * as files from '../lib/files.js';
import * as tracks from '../lib/tracks.js';
import log from '../logger.js';
import { AppError, sendOk, wrap, idParam } from '../lib/http.js';
import * as v from '../lib/validate.js';
import { parseYoutubeId, checkEmbeddable, thumbUrl } from '../lib/youtube.js';
import { trackSql } from '../lib/visibility.js';

const router = express.Router();

const MAX_TRACKS_PER_MEMBER = 1000;
const KIND_MEDIA = 'm';
const MEDIA_TTL_MEMBER = 6 * 3600 * 1000;
// 비로그인은 미리듣기라 짧게 — 주소를 옮겨 적어 두고 오래 쓰지 못하게.
const MEDIA_TTL_GUEST = 10 * 60 * 1000;

async function storageUsed(memberId) {
  const r = await db.one(
    `SELECT (SELECT COALESCE(SUM(file_size), 0) FROM sm_tracks WHERE owner_id = ?)
          + (SELECT COALESCE(SUM(file_size), 0) FROM sm_uploads WHERE member_id = ?) AS used`,
    [memberId, memberId]
  );
  return Number(r.used);
}

/** 내 곡(주인 확인). 없거나 남의 곡이면 404 — 남의 곡이 있는지조차 드러내지 않는다. */
async function ownTrack(req, id) {
  const t = await db.one('SELECT * FROM sm_tracks WHERE id = ? AND owner_id = ?', [id, req.account.id]);
  if (!t) throw new AppError(404, '곡을 찾을 수 없습니다.');
  return t;
}

async function genreOrNull(g) {
  if (g === undefined || g === null || g === '') return null;
  const id = Number(g);
  if (!Number.isInteger(id) || !(await db.one('SELECT id FROM sm_genres WHERE id = ? AND is_active = 1', [id]))) {
    throw new AppError(400, '없는 장르입니다.');
  }
  return id;
}

function durationOrNull(d) {
  if (d === undefined || d === null || d === '') return null;
  const n = Math.round(Number(d));
  return Number.isFinite(n) && n >= 1 && n <= 36000 ? n : null;
}

// ---- 파일 먼저 올리기 ----
// POST /api/uploads?kind=AUDIO|VIDEO — 본문은 파일 바이트 그대로. 곡 정보는 POST /api/tracks 에서 함께 확정한다.
router.post('/api/uploads', auth.requireMember, wrap(async (req, res) => {
  const kind = String(req.query.kind ?? '').toUpperCase();
  if (!['AUDIO', 'VIDEO'].includes(kind)) throw new AppError(400, '올릴 종류(음원 · 영상)를 골라 주세요.');
  const me = req.account.id;

  const declared = Number(req.headers['content-length']) || 0;
  const used = await storageUsed(me);
  if (used + declared > config.upload.quota) {
    throw new AppError(413, `저장 공간이 부족합니다. (사용 ${(used / 1048576).toFixed(0)}MB / ${(config.upload.quota / 1048576).toFixed(0)}MB) 안 쓰는 곡을 지운 뒤 다시 올려 주세요.`);
  }
  const saved = await files.saveMedia(req, kind);
  const id = saved.name.slice(0, 32);
  await db.query(
    'INSERT INTO sm_uploads (id, member_id, kind, file_name, file_mime, file_size) VALUES (?, ?, ?, ?, ?, ?)',
    [id, me, kind, saved.name, saved.mime, saved.size]
  );
  log.info('파일 업로드', { uid: me, kind, size: saved.size, mime: saved.mime, reqId: req.id });
  sendOk(res, { uploadId: id, size: saved.size, mime: saved.mime });
}));

// POST /api/youtube/check { url } — 등록 전에 영상 ID · 퍼가기 허용 · 제목을 확인한다.
router.post('/api/youtube/check', auth.requireMember, wrap(async (req, res) => {
  const id = parseYoutubeId(req.body?.url);
  if (!id) throw new AppError(400, '유튜브 영상 주소를 확인해 주세요. 예: https://youtu.be/xxxxxxxxxxx');
  const info = await checkEmbeddable(id);
  sendOk(res, { youtubeId: id, title: info.title, author: info.author, thumbUrl: thumbUrl(id), unchecked: info.unchecked });
}));

// ---- 곡 등록 ----
// POST /api/tracks { source, youtube | uploadId, title, originalArtist, description, genreId, isPublic, durationSec, playlistId }
router.post('/api/tracks', auth.requireMember, wrap(async (req, res) => {
  const b = req.body ?? {};
  const me = req.account.id;
  const source = String(b.source ?? '').toUpperCase();
  if (!['YOUTUBE', 'AUDIO', 'VIDEO'].includes(source)) throw new AppError(400, '올리는 방식을 골라 주세요.');

  const title = v.text(b.title, { label: '곡 제목', max: 100, required: true });
  const originalArtist = v.text(b.originalArtist, { label: '원곡 가수', max: 100 });
  const description = v.text(b.description, { label: '설명', max: 1000 });
  const genreId = await genreOrNull(b.genreId);
  const isPublic = b.isPublic === undefined ? 1 : (v.bool(b.isPublic) ? 1 : 0);
  const playlistId = b.playlistId ? idParam(b.playlistId) : null;

  const count = await db.one('SELECT COUNT(*) AS n FROM sm_tracks WHERE owner_id = ?', [me]);
  if (count.n >= MAX_TRACKS_PER_MEMBER) throw new AppError(409, `곡은 ${MAX_TRACKS_PER_MEMBER}개까지 올릴 수 있습니다.`);

  let youtubeId = null;
  if (source === 'YOUTUBE') {
    youtubeId = parseYoutubeId(b.youtube);
    if (!youtubeId) throw new AppError(400, '유튜브 영상 주소를 확인해 주세요.');
    await checkEmbeddable(youtubeId);
  }

  const id = await db.transaction(async (tx) => {
    let file = { name: null, mime: null, size: 0 };
    if (source !== 'YOUTUBE') {
      const up = await tx.one('SELECT * FROM sm_uploads WHERE id = ? AND member_id = ? FOR UPDATE', [String(b.uploadId ?? ''), me]);
      if (!up) throw new AppError(400, '올린 파일을 찾을 수 없습니다. 파일을 다시 올려 주세요.');
      if (up.kind !== source) throw new AppError(400, '올린 파일의 종류가 맞지 않습니다.');
      file = { name: up.file_name, mime: up.file_mime, size: up.file_size };
      await tx.query('DELETE FROM sm_uploads WHERE id = ?', [up.id]);
    }
    const r = await tx.query(
      `INSERT INTO sm_tracks (owner_id, title, original_artist, description, source, youtube_id, file_name, file_mime, file_size,
                              duration_sec, genre_id, is_public)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [me, title, originalArtist, description, source, youtubeId, file.name, file.mime, file.size,
        durationOrNull(b.durationSec), genreId, isPublic]
    );
    if (playlistId) {
      const pl = await tx.one('SELECT id FROM sm_playlists WHERE id = ? AND owner_id = ? FOR UPDATE', [playlistId, me]);
      if (pl) {
        await tx.query(
          `INSERT INTO sm_playlist_tracks (playlist_id, track_id, position)
           SELECT ?, ?, COALESCE(MAX(position), 0) + 1 FROM sm_playlist_tracks WHERE playlist_id = ?`,
          [playlistId, r.insertId, playlistId]
        );
        await tx.query('UPDATE sm_playlists SET updated_at = NOW() WHERE id = ?', [playlistId]);
      }
    }
    return r.insertId;
  });
  log.info('곡 등록', { uid: me, trackId: id, source, reqId: req.id });
  sendOk(res, { id }, 201);
}));

// GET /api/tracks/:id — 곡 상세(공유 주소 /track/:id)
router.get('/api/tracks/:id', wrap(async (req, res) => {
  const row = await tracks.visibleRow(req.account, idParam(req.params.id));
  if (!row) throw new AppError(404, '곡을 찾을 수 없습니다. 비공개로 바뀌었거나 삭제된 곡입니다.');
  const [view] = await tracks.views(req.account, [row]);
  sendOk(res, view);
}));

// PATCH /api/tracks/:id { title, originalArtist, description, genreId, isPublic }
router.patch('/api/tracks/:id', auth.requireMember, wrap(async (req, res) => {
  const t = await ownTrack(req, idParam(req.params.id));
  const b = req.body ?? {};
  const sets = [];
  const params = [];
  if (b.title !== undefined) { sets.push('title = ?'); params.push(v.text(b.title, { label: '곡 제목', max: 100, required: true })); }
  if (b.originalArtist !== undefined) { sets.push('original_artist = ?'); params.push(v.text(b.originalArtist, { label: '원곡 가수', max: 100 })); }
  if (b.description !== undefined) { sets.push('description = ?'); params.push(v.text(b.description, { label: '설명', max: 1000 })); }
  if (b.genreId !== undefined) { sets.push('genre_id = ?'); params.push(await genreOrNull(b.genreId)); }
  if (b.isPublic !== undefined) { sets.push('is_public = ?'); params.push(v.bool(b.isPublic) ? 1 : 0); }
  if (!sets.length) return sendOk(res, { id: t.id });
  await db.query(`UPDATE sm_tracks SET ${sets.join(', ')} WHERE id = ?`, [...params, t.id]);
  sendOk(res, { id: t.id });
}));

// DELETE /api/tracks/:id — 남의 플레이리스트에 담긴 줄도 함께 지워진다(FK CASCADE).
router.delete('/api/tracks/:id', auth.requireMember, wrap(async (req, res) => {
  const t = await ownTrack(req, idParam(req.params.id));
  await db.query('DELETE FROM sm_tracks WHERE id = ?', [t.id]);
  await files.removeFiles([{ dir: 'media', name: t.file_name }, { dir: 'images', name: t.cover_file }]);
  log.info('곡 삭제', { uid: req.account.id, trackId: t.id, reqId: req.id });
  sendOk(res, { id: t.id });
}));

// POST /api/tracks/:id/cover — 본문은 이미지 바이트
router.post('/api/tracks/:id/cover', auth.requireMember, wrap(async (req, res) => {
  const t = await ownTrack(req, idParam(req.params.id));
  const name = await files.saveImage(req);
  await db.query('UPDATE sm_tracks SET cover_file = ? WHERE id = ?', [name, t.id]);
  await files.removeFiles([{ dir: 'images', name: t.cover_file }]);
  sendOk(res, { coverUrl: `/img/${name}` });
}));

router.delete('/api/tracks/:id/cover', auth.requireMember, wrap(async (req, res) => {
  const t = await ownTrack(req, idParam(req.params.id));
  await db.query('UPDATE sm_tracks SET cover_file = NULL WHERE id = ?', [t.id]);
  await files.removeFiles([{ dir: 'images', name: t.cover_file }]);
  sendOk(res, { coverUrl: t.source === 'YOUTUBE' ? thumbUrl(t.youtube_id) : null });
}));

// ---- 재생 ----
// POST /api/tracks/:id/play — 재생할 때마다 받는다. 보이는 곡인지 여기서 다시 본다(비공개로 바뀐 곡을 막는다).
router.post('/api/tracks/:id/play', wrap(async (req, res) => {
  const row = await tracks.visibleRow(req.account, idParam(req.params.id));
  if (!row) throw new AppError(404, '재생할 수 없는 곡입니다. 비공개로 바뀌었거나 삭제된 곡입니다.');
  const member = req.account?.status === 'ACTIVE';
  const preview = member ? null : config.previewSeconds;
  if (row.source === 'YOUTUBE') return sendOk(res, { source: 'YOUTUBE', youtubeId: row.youtube_id, previewSeconds: preview });

  const exp = Date.now() + (member ? MEDIA_TTL_MEMBER : MEDIA_TTL_GUEST);
  const token = auth.signer.sign({ t: KIND_MEDIA, f: row.file_name, exp });
  sendOk(res, { source: row.source, url: `/media/${token}`, mime: row.file_mime, previewSeconds: preview });
}));

// 같은 사람(비로그인은 IP)이 같은 곡을 30분 안에 다시 들으면 세지 않는다. 메모리라 재기동하면 풀린다.
const playSeen = new Map();
const PLAY_WINDOW = 30 * 60 * 1000;

// POST /api/tracks/:id/played — 화면이 일정 시간(미리듣기 길이 또는 끝까지) 들은 뒤 부른다.
router.post('/api/tracks/:id/played', wrap(async (req, res) => {
  const id = idParam(req.params.id);
  const key = `${req.account?.id ?? req.ip}:${id}`;
  const now = Date.now();
  const last = playSeen.get(key);
  if (last && now - last < PLAY_WINDOW) return sendOk(res, { counted: false });
  playSeen.set(key, now);
  if (playSeen.size > 50000) for (const [k, at] of playSeen) if (now - at > PLAY_WINDOW) playSeen.delete(k);

  const r = await db.query(
    `UPDATE sm_tracks t JOIN sm_members m ON m.id = t.owner_id SET t.play_count = t.play_count + 1
      WHERE t.id = ? AND ${trackSql('t', 'm', req.account)}`,
    [id]
  );
  sendOk(res, { counted: r.affectedRows > 0 });
}));

// POST /api/tracks/:id/duration { sec } — 유튜브 곡은 등록 때 길이를 모른다. 주인이 처음 재생할 때 화면이 알려 준다.
router.post('/api/tracks/:id/duration', auth.requireMember, wrap(async (req, res) => {
  const sec = durationOrNull(req.body?.sec);
  if (!sec) throw new AppError(400, '길이가 올바르지 않습니다.');
  await db.query('UPDATE sm_tracks SET duration_sec = ? WHERE id = ? AND owner_id = ? AND duration_sec IS NULL',
    [sec, idParam(req.params.id), req.account.id]);
  sendOk(res, { ok: true });
}));

// ---- 좋아요 ----
async function setLike(req, res, on) {
  const id = idParam(req.params.id);
  const me = req.account.id;
  const count = await db.transaction(async (tx) => {
    const t = await tx.one(
      `SELECT t.id FROM sm_tracks t JOIN sm_members m ON m.id = t.owner_id WHERE t.id = ? AND ${trackSql('t', 'm', req.account)} FOR UPDATE`,
      [id]
    );
    if (!t) throw new AppError(404, '곡을 찾을 수 없습니다.');
    const r = on
      ? await tx.query('INSERT IGNORE INTO sm_track_likes (member_id, track_id) VALUES (?, ?)', [me, id])
      : await tx.query('DELETE FROM sm_track_likes WHERE member_id = ? AND track_id = ?', [me, id]);
    if (r.affectedRows) {
      await tx.query(`UPDATE sm_tracks SET like_count = GREATEST(0, CAST(like_count AS SIGNED) + ?) WHERE id = ?`, [on ? 1 : -1, id]);
    }
    return (await tx.one('SELECT like_count FROM sm_tracks WHERE id = ?', [id])).like_count;
  });
  sendOk(res, { liked: on, likeCount: count });
}
router.post('/api/tracks/:id/like', auth.requireMember, wrap((req, res) => setLike(req, res, true)));
router.delete('/api/tracks/:id/like', auth.requireMember, wrap((req, res) => setLike(req, res, false)));

// ---- 파일 서빙 ----
/* GET /media/<토큰> — 서명이 맞고 만료 전이면 파일을 내보낸다. sendFile 이 Range(206)를 처리해 구간 이동 · 아이폰 재생이 된다.
   토큰은 /api/tracks/:id/play 가 공개 판정을 지난 뒤에만 준다. */
router.get('/media/:token', (req, res) => {
  const p = auth.signer.verify(req.params.token, KIND_MEDIA);
  if (!p || !files.isFileName(p.f)) {
    log.warn('재생 주소 거부(서명 · 만료)', { reqId: req.id });
    return res.status(403).type('text/plain; charset=utf-8').send('재생 주소가 만료되었습니다. 다시 재생해 주세요.');
  }
  res.sendFile(path.join(files.DIRS.media, p.f), {
    // 토큰마다 주소가 달라 공용 캐시에 남기지 않는다. 브라우저는 토큰이 살아 있는 동안 재사용한다.
    headers: { 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' },
    dotfiles: 'deny',
  }, (err) => {
    if (!err || res.headersSent) return;
    if (err.code === 'ENOENT' || err.statusCode === 404) {
      log.warn('재생 파일 없음', { file: p.f, reqId: req.id });
      return res.status(404).type('text/plain; charset=utf-8').send('파일을 찾을 수 없습니다.');
    }
    // 듣는 중 탭을 닫으면 ECONNABORTED — 오류가 아니다.
    if (err.code === 'ECONNABORTED' || err.code === 'ECONNRESET') return;
    log.error('재생 파일 전송 실패', { file: p.f, cause: err.message, reqId: req.id });
    res.status(500).end();
  });
});

export default router;
export { storageUsed };
