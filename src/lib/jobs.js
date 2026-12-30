/* 정리 배치 — 확정하지 않은 업로드(sm_uploads, 2시간) · 끊긴 업로드 조각(data/tmp). 30분마다. */

import * as db from './db.js';
import * as files from './files.js';
import log from '../logger.js';

const EVERY_MS = 30 * 60 * 1000;
let timer = null;

async function sweep() {
  try {
    const old = await db.query('SELECT id, file_name FROM sm_uploads WHERE created_at < NOW() - INTERVAL 2 HOUR LIMIT 500');
    if (old.length) {
      await db.query(`DELETE FROM sm_uploads WHERE id IN (${old.map(() => '?').join(',')})`, old.map((r) => r.id));
      await files.removeFiles(old.map((r) => ({ dir: 'media', name: r.file_name })));
      log.info('확정하지 않은 업로드 정리', { count: old.length });
    }
    await files.sweepTmp();
  } catch (err) {
    log.error('정리 배치 실패', { cause: err.message });
    log.stack(err);
  }
}

function start() {
  if (timer) return;
  setTimeout(sweep, 60_000).unref();
  timer = setInterval(sweep, EVERY_MS);
  timer.unref();
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}

export { start, stop, sweep };
