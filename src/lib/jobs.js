/* 정리 배치 — 확정하지 않은 업로드(sm_uploads, 2시간) · 끊긴 업로드 조각(data/tmp). 30분마다.
   켜질 때 한 번: 변환 중이던 업로드 다시 세우기 · 예전 영상 곡을 음원으로 옮기기(convert.js). */

import fsp from 'fs/promises';

import * as db from './db.js';
import * as files from './files.js';
import * as convert from './convert.js';
import log from '../logger.js';

const EVERY_MS = 30 * 60 * 1000;
let timer = null;

async function sweep() {
  try {
    const old = await db.query('SELECT id, file_name, cover_file FROM sm_uploads WHERE created_at < NOW() - INTERVAL 2 HOUR LIMIT 500');
    if (old.length) {
      await db.query(`DELETE FROM sm_uploads WHERE id IN (${old.map(() => '?').join(',')})`, old.map((r) => r.id));
      for (const r of old) {
        convert.cancel(r.id);
        await fsp.unlink(files.srcFile(r.id)).catch(() => {});
      }
      await files.removeFiles(old.flatMap((r) => [{ dir: 'media', name: r.file_name }, { dir: 'images', name: r.cover_file }]));
      log.info('확정하지 않은 업로드 정리', { count: old.length });
    }
    await files.sweepTmp();
  } catch (err) {
    log.error('정리 배치 실패', { cause: err.message });
    log.stack(err);
  }
}

async function onBoot() {
  try {
    await convert.resume();
    await convert.migrateLegacy();
  } catch (err) {
    log.error('시작 작업 실패(변환 다시 세우기 · 예전 곡 옮기기)', { cause: err.message });
    log.stack(err);
  }
}

function start() {
  if (timer) return;
  setTimeout(onBoot, 3_000).unref();
  setTimeout(sweep, 60_000).unref();
  timer = setInterval(sweep, EVERY_MS);
  timer.unref();
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}

export { start, stop, sweep };
