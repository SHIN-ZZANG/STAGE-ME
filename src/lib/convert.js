/* 업로드 변환 — sm_uploads(CONVERTING) 를 차례로 음원으로 바꾸고, 예전 영상 곡을 음원으로 옮긴다.
   진행률은 DB 에 적고(화면이 GET /api/uploads/:id 로 본다), 끝나면 READY · FAILED.
   업로드를 지우면(DELETE /api/uploads/:id · 정리 배치) 하던 변환을 멈추고, 이미 끝났으면 결과를 버린다. */

import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';

import * as db from './db.js';
import * as files from './files.js';
import * as media from './media.js';
import log from '../logger.js';

const running = new Map(); // 업로드 id → AbortController

/** 받은 원본 하나를 차례에 올린다. 기다리지 않는다. */
function queueUpload(id) {
  media.enqueue(() => runUpload(id)).catch((err) => {
    log.error('변환 작업 오류', { uploadId: id, cause: err.message });
    log.stack(err);
  });
}

async function runUpload(id) {
  const up = await db.one('SELECT id, member_id, kind FROM sm_uploads WHERE id = ? AND status = ?', [id, 'CONVERTING']);
  const src = files.srcFile(id);
  if (!up) { await fsp.unlink(src).catch(() => {}); return; } // 그새 취소됐다
  const ctl = new AbortController();
  running.set(id, ctl);
  const started = Date.now();
  let lastPct = -1;
  let lastAt = 0;
  try {
    const out = await media.processFile(src, {
      mediaDir: files.DIRS.media,
      imageDir: files.DIRS.images,
      signal: ctl.signal,
      onProgress: (r) => {
        const pct = Math.floor(r * 100);
        const now = Date.now();
        if (pct === lastPct || now - lastAt < 700) return;
        lastPct = pct; lastAt = now;
        db.query("UPDATE sm_uploads SET progress = ? WHERE id = ? AND status = 'CONVERTING'", [pct, id]).catch(() => {});
      },
    });
    const r = await db.query(
      `UPDATE sm_uploads SET status = 'READY', progress = 100, error = NULL, file_name = ?, file_mime = ?, file_size = ?,
              duration_sec = ?, cover_file = ? WHERE id = ? AND status = 'CONVERTING'`,
      [out.name, out.mime, out.size, out.durationSec, out.coverName, id]
    );
    if (!r.affectedRows) {
      // 변환하는 사이에 취소됐다
      await files.removeFiles([{ dir: 'media', name: out.name }, { dir: 'images', name: out.coverName }]);
      return;
    }
    log.info('음원 변환 완료', { uploadId: id, uid: up.member_id, from: up.kind, plan: out.plan, sec: out.durationSec, size: out.size, ms: Date.now() - started });
  } catch (err) {
    if (err.code === 'ABORTED') { log.info('음원 변환 취소', { uploadId: id }); return; }
    const userMsg = err.status ? err.message : '음원으로 바꾸지 못했습니다. 잠시 후 다시 올려 주세요.';
    if (!err.status) { log.error('음원 변환 오류', { uploadId: id, cause: err.message }); log.stack(err); }
    else log.warn('음원 변환 실패', { uploadId: id, uid: up.member_id, why: err.message });
    await db.query("UPDATE sm_uploads SET status = 'FAILED', error = ? WHERE id = ? AND status = 'CONVERTING'", [userMsg.slice(0, 300), id])
      .catch((e) => log.error('변환 실패 기록 못 함', { uploadId: id, cause: e.message }));
  } finally {
    running.delete(id);
    await fsp.unlink(src).catch(() => {});
  }
}

/** 업로드를 지울 때 — 하던 변환을 멈춘다. */
function cancel(id) {
  running.get(id)?.abort();
}

/** 서버가 켜질 때 — 변환 중이던 업로드를 다시 차례에 올린다(원본이 없으면 실패로). */
async function resume() {
  const rows = await db.query("SELECT id FROM sm_uploads WHERE status = 'CONVERTING' ORDER BY created_at");
  for (const { id } of rows) {
    if (fs.existsSync(files.srcFile(id))) queueUpload(id);
    else await db.query("UPDATE sm_uploads SET status = 'FAILED', error = ? WHERE id = ?", ['서버가 다시 시작되어 변환이 끊겼습니다. 파일을 다시 올려 주세요.', id]);
  }
  if (rows.length) log.info('변환 다시 시작', { count: rows.length });
}

/* 예전 곡 옮기기 — 영상 곡(VIDEO)을 음원으로, 길이를 모르는 음원 곡은 길이를 채운다.
   한 번에 하나씩, 새 업로드와 같은 차례를 쓴다(사용자 변환을 오래 막지 않게 곡마다 줄을 다시 선다). */
async function migrateLegacy() {
  const rows = await db.query(
    `SELECT id FROM sm_tracks WHERE file_name IS NOT NULL AND (source = 'VIDEO' OR (source = 'AUDIO' AND duration_sec IS NULL)) ORDER BY id`
  );
  if (!rows.length) return;
  log.info('예전 곡 음원 옮기기 시작', { count: rows.length });
  let ok = 0;
  for (const { id } of rows) {
    try {
      if (await media.enqueue(() => migrateOne(id))) ok += 1;
    } catch (err) {
      log.error('예전 곡 옮기기 실패', { trackId: id, cause: err.message, detail: err.stderr });
    }
  }
  log.info('예전 곡 음원 옮기기 끝', { count: rows.length, ok });
}

async function migrateOne(id) {
  const t = await db.one('SELECT id, source, file_name, cover_file, duration_sec FROM sm_tracks WHERE id = ?', [id]);
  if (!t || !files.isFileName(t.file_name)) return false;
  const src = path.join(files.DIRS.media, t.file_name);
  if (!fs.existsSync(src)) { log.warn('예전 곡 파일 없음', { trackId: id, file: t.file_name }); return false; }

  if (t.source === 'AUDIO') {
    // 음원은 그대로 두고 길이만
    const a = await media.probe(src);
    if (a.durationSec) await db.query('UPDATE sm_tracks SET duration_sec = ? WHERE id = ? AND duration_sec IS NULL', [Math.round(a.durationSec), id]);
    return true;
  }
  const out = await media.processFile(src, { mediaDir: files.DIRS.media, imageDir: files.DIRS.images });
  const useCover = !t.cover_file && out.coverName;
  const r = await db.query(
    `UPDATE sm_tracks SET source = 'AUDIO', file_name = ?, file_mime = ?, file_size = ?, duration_sec = COALESCE(duration_sec, ?),
            cover_file = COALESCE(cover_file, ?) WHERE id = ? AND file_name = ?`,
    [out.name, out.mime, out.size, out.durationSec, useCover ? out.coverName : null, id, t.file_name]
  );
  if (!r.affectedRows) {
    await files.removeFiles([{ dir: 'media', name: out.name }, { dir: 'images', name: out.coverName }]);
    return false;
  }
  await files.removeFiles([{ dir: 'media', name: t.file_name }, ...(useCover ? [] : [{ dir: 'images', name: out.coverName }])]);
  log.info('예전 영상 곡을 음원으로', { trackId: id, size: out.size });
  return true;
}

export { queueUpload, cancel, resume, migrateLegacy };
