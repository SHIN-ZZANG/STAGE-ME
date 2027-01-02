/* 곡 — 업로드(변환) · 등록 · 수정 · 삭제 · 재생 주소 · 좋아요 · 재생 수. 재생 파일 서빙(/media/<토큰>)도 여기다.
   음원만 받는다 — 영상 · wav · flac 은 올리면 서버가 mp3 로 바꾼다(convert.js). 유튜브 링크는 받지 않는다. */

import path from 'path';
import express from 'express';

import config from '../lib/config.js';
import * as db from '../lib/db.js';
import * as auth from '../lib/auth.js';
import * as files from '../lib/files.js';
import * as tracks from '../lib/tracks.js';
import * as convert from '../lib/convert.js';
import log from '../logger.js';
import { AppError, sendOk, wrap, idParam } from '../lib/http.js';
import * as v from '../lib/validate.js';
import { trackSql } from '../lib/visibility.js';
import { img } from '../lib/views.js';
import { monthStart } from '../lib/month.js';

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

/** 장르는 꼭 고른다(곡 올리기 · 수정). */
async function genreRequired(g) {
  if (g === undefined || g === null || g === '') throw new AppError(400, '장르를 골라 주세요.');
  const id = Number(g);
  if (!Number.isInteger(id) || !(await db.one('SELECT id FROM sm_genres WHERE id = ? AND is_active = 1', [id]))) {
    throw new AppError(400, '없는 장르입니다.');
  }
  return id;
}

// ---- 파일 먼저 올리기 ----
// POST /api/uploads — 본문은 파일 바이트 그대로(음원 · 영상). 받자마자 변환 차례에 올리고 id 를 돌려준다.
// 화면은 곡 정보를 쓰는 동안 GET /api/uploads/:id 로 변환이 끝났는지 본다. 곡 정보는 POST /api/tracks 에서 확정한다.
router.post('/api/uploads', auth.requireMember, wrap(async (req, res) => {
  const me = req.account.id;
  const declared = Number(req.headers['content-length']) || 0;
  const used = await storageUsed(me);
  if (used + declared > config.upload.quota) {
    throw new AppError(413, `저장 공간이 부족합니다. (사용 ${(used / 1048576).toFixed(0)}MB / ${(config.upload.quota / 1048576).toFixed(0)}MB) 안 쓰는 곡을 지운 뒤 다시 올려 주세요.`);
  }
  const saved = await files.saveRaw(req);
  await db.query(
    "INSERT INTO sm_uploads (id, member_id, kind, status, file_size) VALUES (?, ?, ?, 'CONVERTING', ?)",
    [saved.id, me, saved.kind, saved.size]
  );
  convert.queueUpload(saved.id);
  log.info('파일 업로드', { uid: me, kind: saved.kind, size: saved.size, uploadId: saved.id, reqId: req.id });
  sendOk(res, { uploadId: saved.id, size: saved.size, kind: saved.kind, status: 'CONVERTING' });
}));

const uploadView = (u) => ({
  uploadId: u.id,
  status: u.status,
  progress: u.progress,
  error: u.error,
  kind: u.kind,
  size: u.file_size,
  durationSec: u.duration_sec,
  coverUrl: img(u.cover_file),
});

// GET /api/uploads/:id — 변환 상태(CONVERTING · READY · FAILED) · 진행률 · 길이 · 표지 후보
router.get('/api/uploads/:id', auth.requireMember, wrap(async (req, res) => {
  const u = await db.one('SELECT * FROM sm_uploads WHERE id = ? AND member_id = ?', [String(req.params.id), req.account.id]);
  if (!u) throw new AppError(404, '올린 파일을 찾을 수 없습니다. 파일을 다시 올려 주세요.');
  sendOk(res, uploadView(u));
}));

// DELETE /api/uploads/:id — 다른 파일로 바꿀 때. 하던 변환은 멈춘다.
router.delete('/api/uploads/:id', auth.requireMember, wrap(async (req, res) => {
  const u = await db.one('SELECT * FROM sm_uploads WHERE id = ? AND member_id = ?', [String(req.params.id), req.account.id]);
  if (!u) return sendOk(res, { ok: true });
  await db.query('DELETE FROM sm_uploads WHERE id = ?', [u.id]);
  convert.cancel(u.id);
  await files.removeFiles([{ dir: 'media', name: u.file_name }, { dir: 'images', name: u.cover_file }]);
  sendOk(res, { ok: true });
}));

// ---- 곡 등록 ----
/* POST /api/tracks { uploadId, title, workType, originalTitle, originalArtist, lyricist, composer,
                      description, genreId, isPublic, playlistId, useFileCover }
   uploadId 의 변환이 끝나 있어야 한다(READY). useFileCover(기본 true)면 영상 장면 · 앨범 그림을 표지로 쓴다. */
router.post('/api/tracks', auth.requireMember, wrap(async (req, res) => {
  const b = req.body ?? {};
  const me = req.account.id;
  if (b.youtube || String(b.source ?? '').toUpperCase() === 'YOUTUBE') {
    throw new AppError(400, '유튜브 링크는 더 이상 받지 않습니다. 영상 파일을 올리면 음원으로 바꿔 드려요.');
  }

  const title = v.text(b.title, { label: '곡 제목', max: 100, required: true });
  const work = v.workInfo(b);
  const description = v.text(b.description, { label: '설명', max: 1000 });
  const genreId = await genreRequired(b.genreId);
  const isPublic = b.isPublic === undefined ? 1 : (v.bool(b.isPublic) ? 1 : 0);
  // 담을 플레이리스트는 꼭 고른다. 'new' 는 플레이리스트가 하나도 없는 사람 — 기본 이름으로 새로 만들어 담는다.
  const newPlaylist = b.playlistId === 'new';
  if (!newPlaylist && !b.playlistId) throw new AppError(400, '담을 플레이리스트를 골라 주세요.');
  const playlistId = newPlaylist ? null : idParam(b.playlistId);

  const count = await db.one('SELECT COUNT(*) AS n FROM sm_tracks WHERE owner_id = ?', [me]);
  if (count.n >= MAX_TRACKS_PER_MEMBER) throw new AppError(409, `곡은 ${MAX_TRACKS_PER_MEMBER}개까지 올릴 수 있습니다.`);

  const useFileCover = b.useFileCover === undefined ? true : v.bool(b.useFileCover);
  let dropCover = null;
  const id = await db.transaction(async (tx) => {
    const up = await tx.one('SELECT * FROM sm_uploads WHERE id = ? AND member_id = ? FOR UPDATE', [String(b.uploadId ?? ''), me]);
    if (!up) throw new AppError(400, '올린 파일을 찾을 수 없습니다. 파일을 다시 올려 주세요.');
    if (up.status === 'CONVERTING') throw new AppError(409, '아직 음원으로 바꾸는 중입니다. 잠시만 기다려 주세요.');
    if (up.status === 'FAILED') throw new AppError(400, up.error || '음원으로 바꾸지 못한 파일입니다. 다른 파일을 올려 주세요.');
    await tx.query('DELETE FROM sm_uploads WHERE id = ?', [up.id]);
    const coverFile = useFileCover ? up.cover_file : null;
    if (!useFileCover) dropCover = up.cover_file;
    const r = await tx.query(
      `INSERT INTO sm_tracks (owner_id, title, work_type, original_title, original_artist, lyricist, composer,
                              description, source, file_name, file_mime, file_size, duration_sec, cover_file, genre_id, is_public)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'AUDIO', ?, ?, ?, ?, ?, ?, ?)`,
      [me, title, work.work_type, work.original_title, work.original_artist, work.lyricist, work.composer,
        description, up.file_name, up.file_mime, up.file_size, up.duration_sec, coverFile, genreId, isPublic]
    );
    let plId = playlistId;
    if (newPlaylist) {
      const m = await tx.one('SELECT nickname FROM sm_members WHERE id = ?', [me]);
      const p = await tx.query('INSERT INTO sm_playlists (owner_id, title, is_public) VALUES (?, ?, 1)', [me, `${m.nickname}의 플레이리스트`]);
      plId = p.insertId;
    } else {
      const pl = await tx.one('SELECT id FROM sm_playlists WHERE id = ? AND owner_id = ? FOR UPDATE', [plId, me]);
      if (!pl) throw new AppError(400, '담을 플레이리스트를 찾을 수 없습니다. 다시 골라 주세요.');
    }
    await tx.query(
      `INSERT INTO sm_playlist_tracks (playlist_id, track_id, position)
       SELECT ?, ?, COALESCE(MAX(position), 0) + 1 FROM sm_playlist_tracks WHERE playlist_id = ?`,
      [plId, r.insertId, plId]
    );
    await tx.query('UPDATE sm_playlists SET updated_at = NOW() WHERE id = ?', [plId]);
    return r.insertId;
  });
  if (dropCover) await files.removeFiles([{ dir: 'images', name: dropCover }]);
  log.info('곡 등록', { uid: me, trackId: id, work: work.work_type, reqId: req.id });
  sendOk(res, { id }, 201);
}));

// GET /api/tracks/:id — 곡 상세(공유 주소 /track/:id)
router.get('/api/tracks/:id', wrap(async (req, res) => {
  const row = await tracks.visibleRow(req.account, idParam(req.params.id));
  if (!row) throw new AppError(404, '곡을 찾을 수 없습니다. 비공개로 바뀌었거나 삭제된 곡입니다.');
  const [view] = await tracks.views(req.account, [row]);
  sendOk(res, view);
}));

// PATCH /api/tracks/:id { title, workType, originalTitle, originalArtist, lyricist, composer, description, genreId, isPublic }
router.patch('/api/tracks/:id', auth.requireMember, wrap(async (req, res) => {
  const t = await ownTrack(req, idParam(req.params.id));
  const b = req.body ?? {};
  const sets = [];
  const params = [];
  if (b.title !== undefined) { sets.push('title = ?'); params.push(v.text(b.title, { label: '곡 제목', max: 100, required: true })); }
  if (['workType', 'originalTitle', 'originalArtist', 'lyricist', 'composer'].some((k) => b[k] !== undefined)) {
    // 보내지 않은 칸은 지금 값으로 채워 함께 검사한다(커버로 바꾸면서 원곡을 빠뜨리지 않게)
    const w = v.workInfo(b, t);
    for (const [col, val] of Object.entries(w)) { sets.push(`${col} = ?`); params.push(val); }
  }
  if (b.description !== undefined) { sets.push('description = ?'); params.push(v.text(b.description, { label: '설명', max: 1000 })); }
  if (b.genreId !== undefined) { sets.push('genre_id = ?'); params.push(await genreRequired(b.genreId)); }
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
  sendOk(res, { coverUrl: null });
}));

// ---- 재생 ----
// POST /api/tracks/:id/play — 재생할 때마다 받는다. 보이는 곡인지 여기서 다시 본다(비공개로 바뀐 곡을 막는다).
router.post('/api/tracks/:id/play', wrap(async (req, res) => {
  const row = await tracks.visibleRow(req.account, idParam(req.params.id));
  if (!row) throw new AppError(404, '재생할 수 없는 곡입니다. 비공개로 바뀌었거나 삭제된 곡입니다.');
  const member = req.account?.status === 'ACTIVE';
  const preview = member ? null : config.previewSeconds;
  if (row.source === 'YOUTUBE' || !row.file_name) {
    throw new AppError(410, '유튜브 링크 곡은 더 이상 재생하지 않습니다. 영상 파일을 올리면 음원으로 바꿔 드려요.');
  }

  const exp = Date.now() + (member ? MEDIA_TTL_MEMBER : MEDIA_TTL_GUEST);
  const token = auth.signer.sign({ t: KIND_MEDIA, f: row.file_name, exp });
  // 예전 영상 곡(변환 전)도 <audio> 가 소리만 재생한다
  sendOk(res, { url: `/media/${token}`, mime: row.file_mime, previewSeconds: preview });
}));

// 같은 사람(비로그인은 IP)이 같은 곡을 30분 안에 다시 들으면 세지 않는다. 메모리라 재기동하면 풀린다.
const playSeen = new Map();
const PLAY_WINDOW = 30 * 60 * 1000;

/* POST /api/tracks/:id/played — 화면이 일정 시간(미리듣기 길이 또는 끝까지) 들은 뒤 부른다.
   누적 재생 수(play_count)와 함께 월별 재생 수(sm_play_stats — 저작권 이용 내역 보고)를 올린다.
   보고에는 곡 정보도 그때 값으로 적어 둔다(곡이 지워지거나 고쳐져도 그 달 보고는 남는다). */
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
  if (r.affectedRows > 0) {
    const preview = req.account?.status === 'ACTIVE' ? 0 : 1;
    await db.query(
      `INSERT INTO sm_play_stats (ym, track_id, plays, preview_plays, owner_id, owner_handle, title, work_type,
                                  original_title, original_artist, lyricist, composer)
       SELECT ?, t.id, ?, ?, t.owner_id, m.handle, t.title, t.work_type, t.original_title, t.original_artist, t.lyricist, t.composer
         FROM sm_tracks t JOIN sm_members m ON m.id = t.owner_id WHERE t.id = ?
       ON DUPLICATE KEY UPDATE plays = plays + VALUES(plays), preview_plays = preview_plays + VALUES(preview_plays),
         owner_handle = VALUES(owner_handle), title = VALUES(title), work_type = VALUES(work_type),
         original_title = VALUES(original_title), original_artist = VALUES(original_artist),
         lyricist = VALUES(lyricist), composer = VALUES(composer)`,
      [monthStart(), 1 - preview, preview, id]
    ).catch((err) => log.error('월별 재생 수 기록 실패', { trackId: id, cause: err.message, reqId: req.id }));
  }
  sendOk(res, { counted: r.affectedRows > 0 });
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
