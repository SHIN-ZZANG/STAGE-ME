/* 안드로이드 앱 APK 배포 — 관리자 화면 앱 탭. 이력은 DB(sm_app_releases · sm_app_release_logs), 파일은 data/app/<이름>.apk.
   - 올리기: 다 받고 형식을 확인한 뒤 새 줄을 만든다. 바로 배포(LIVE)하거나 대기(READY)로 둔다.
     버전(versionName · versionCode)은 사람이 적지 않고 APK 안에서 읽는다 — 앱의 업데이트 알림(public/js/install.js)이 이것으로 견준다.
   - LIVE 는 언제나 하나뿐 — 배포하면 이전 LIVE 는 READY 가 된다. 파일이 남아 있는 아무 버전이나 다시 배포할 수 있다.
   - 파일은 최근 KEEP_FILES 개만 남긴다(LIVE 는 언제나 남는다). 정리한 버전은 이력만 남고 다시 배포할 수 없다.
   - 모든 조작은 sm_app_release_logs 에 남는다. 내려받을 때마다 download_count 를 올린다. */

import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import crypto from 'crypto';

import config from './config.js';
import * as db from './db.js';
import * as files from './files.js';
import { readApkInfo } from './apkinfo.js';
import log from '../logger.js';
import { AppError } from './http-error.js';

const DIR = path.join(config.dataDir, 'app');
const MAX = 150 * 1024 * 1024;
const KEEP_FILES = 5;
const VERSION_RE = /^\d{1,4}(\.\d{1,4}){0,3}$/;
const NAME_RE = /^[a-f0-9]{32}\.apk$/;
const PACKAGE = 'app.stageme';

const filePath = (name) => (NAME_RE.test(String(name)) ? path.join(DIR, name) : null);

const sha256 = (file) => new Promise((resolve, reject) => {
  const h = crypto.createHash('sha256');
  fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
});

/** zip 의 파일 목록(central directory)은 끝에 있다 — 끝 2MB 에서 이름을 찾는다(통째로 읽지 않는다). */
async function tailHas(file, size, name) {
  const len = Math.min(size, 2 * 1024 * 1024);
  const fh = await fsp.open(file, 'r');
  try {
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, size - len);
    return buf.includes(Buffer.from(name));
  } finally {
    await fh.close();
  }
}

const addLog = (q, releaseId, action, detail, actorId) =>
  q.query('INSERT INTO sm_app_release_logs (release_id, action, detail, actor_id) VALUES (?, ?, ?, ?)', [releaseId, action, detail, actorId]);

const view = (r) => r && ({
  id: r.id,
  version: r.version,
  versionCode: r.version_code,
  note: r.note,
  size: Number(r.file_size),
  sha256: r.sha256,
  status: r.status,
  hasFile: !!r.file_name,
  downloads: r.download_count,
  by: r.uploader_handle || null,
  uploadedAt: r.uploaded_at,
  publishedAt: r.published_at,
});

const SELECT = `SELECT r.*, m.handle AS uploader_handle FROM sm_app_releases r LEFT JOIN sm_members m ON m.id = r.uploaded_by`;

/** 지금 나가는 APK 의 줄(없으면 null). */
async function live() {
  return db.one(`${SELECT} WHERE r.platform = 'ANDROID' AND r.status = 'LIVE' LIMIT 1`);
}

/** 내려받기 화면 · 앱 설치 창용 — 지금 버전. */
async function publicInfo() {
  const r = await live();
  return r && r.file_name
    ? { version: r.version, versionCode: r.version_code, note: r.note, size: Number(r.file_size), sha256: r.sha256, updatedAt: r.published_at || r.uploaded_at }
    : null;
}

/** 내려받을 파일 경로(없으면 null). count 면 다운로드 수를 올린다. */
async function liveFile({ count = false } = {}) {
  const r = await live();
  const p = r && filePath(r.file_name);
  if (!p || !fs.existsSync(p)) return null;
  if (count) db.query('UPDATE sm_app_releases SET download_count = download_count + 1 WHERE id = ?', [r.id]).catch(() => {});
  return { path: p, version: r.version };
}

/** 관리자 화면 — 이력 · 조작 기록. */
async function adminInfo() {
  const releases = await db.query(`${SELECT} WHERE r.platform = 'ANDROID' ORDER BY r.id DESC LIMIT 50`);
  const logs = await db.query(
    `SELECT l.id, l.release_id, l.action, l.detail, l.created_at, m.handle AS actor
       FROM sm_app_release_logs l LEFT JOIN sm_members m ON m.id = l.actor_id ORDER BY l.id DESC LIMIT 30`
  );
  return {
    live: view(releases.find((r) => r.status === 'LIVE')) || null,
    releases: releases.map(view),
    logs: logs.map((l) => ({ id: l.id, releaseId: l.release_id, action: l.action, detail: l.detail, at: l.created_at, by: l.actor })),
    keepFiles: KEEP_FILES,
  };
}

/** 새 APK 받기 — 본문은 파일 바이트 그대로. publish 면 바로 배포. 버전은 APK 안에서 읽는다. */
async function upload(req, { note, publish, actorId }) {
  const memo = String(note ?? '').trim().slice(0, 200) || null;
  fs.mkdirSync(DIR, { recursive: true });
  const got = await files.receive(req, MAX);
  // APK 는 zip(앞 4바이트 PK\x03\x04)이고 안에 AndroidManifest.xml 이 있다.
  if (got.head.length < 4 || got.head.readUInt32LE(0) !== 0x04034b50 || !(await tailHas(got.tmpPath, got.size, 'AndroidManifest.xml'))) {
    await files.discard(got.tmpPath);
    throw new AppError(415, 'APK 파일이 아닙니다. 빌드한 app-release.apk 를 골라 주세요.');
  }
  const reject = async (status, msg) => {
    await files.discard(got.tmpPath);
    throw new AppError(status, msg);
  };
  let info;
  try {
    info = await readApkInfo(got.tmpPath);
  } catch (err) {
    await reject(415, `APK 안의 앱 정보를 읽지 못했습니다(${err.message}).`);
  }
  const version = String(info.versionName || '');
  const code = Number(info.versionCode);
  if (info.package !== PACKAGE) await reject(415, `다른 앱의 APK 입니다(${info.package || '알 수 없음'}). STAGE-ME 앱(${PACKAGE})을 올려 주세요.`);
  if (!VERSION_RE.test(version)) await reject(400, `APK 의 versionName(${version || '없음'})이 1.0.1 꼴이 아닙니다. build.gradle 을 고쳐 다시 빌드해 주세요.`);
  if (!Number.isInteger(code) || code < 1) await reject(400, 'APK 의 versionCode 를 읽지 못했습니다.');
  // versionCode 가 낮으면 이미 깔린 앱 위에 설치되지 않는다(같은 값은 다시 올리기로 허용)
  const top = await db.one("SELECT MAX(version_code) AS c FROM sm_app_releases WHERE platform = 'ANDROID'");
  if (top?.c && code < top.c) {
    await reject(409, `versionCode ${code} 은 이미 올린 버전(${top.c})보다 낮아 기존 앱 위에 설치되지 않습니다. build.gradle 의 versionCode 를 올려 다시 빌드해 주세요.`);
  }
  const hash = await sha256(got.tmpPath);
  const name = `${crypto.randomBytes(16).toString('hex')}.apk`;
  await fsp.rename(got.tmpPath, path.join(DIR, name));
  let id;
  try {
    id = await db.transaction(async (tx) => {
      const r = await tx.query(
        'INSERT INTO sm_app_releases (version, version_code, note, file_name, file_size, sha256, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [version, code, memo, name, got.size, hash, actorId]
      );
      await addLog(tx, r.insertId, 'UPLOAD', `v${version} (코드 ${code}) · ${(got.size / 1048576).toFixed(1)}MB`, actorId);
      if (publish) await setLive(tx, r.insertId, version, actorId);
      return r.insertId;
    });
  } catch (err) {
    await fsp.rm(path.join(DIR, name), { force: true });
    throw err;
  }
  await prune(actorId);
  return { id, version, versionCode: code };
}

async function setLive(tx, id, version, actorId) {
  await tx.query("UPDATE sm_app_releases SET status = 'READY' WHERE platform = 'ANDROID' AND status = 'LIVE'");
  await tx.query("UPDATE sm_app_releases SET status = 'LIVE', published_at = NOW() WHERE id = ?", [id]);
  await addLog(tx, id, 'PUBLISH', `v${version}`, actorId);
}

/** 이 버전을 배포 — 파일이 남아 있어야 한다. */
async function publish(id, actorId) {
  await db.transaction(async (tx) => {
    const r = await tx.one('SELECT id, version, file_name, status FROM sm_app_releases WHERE id = ? FOR UPDATE', [id]);
    if (!r) throw new AppError(404, '없는 버전입니다.');
    if (r.status === 'LIVE') return;
    const p = filePath(r.file_name);
    if (!p || !fs.existsSync(p)) throw new AppError(409, '파일을 정리한 버전이라 배포할 수 없습니다. APK 를 다시 올려 주세요.');
    await setLive(tx, r.id, r.version, actorId);
  });
}

/** 내리기 — 나가는 파일이 없어진다(다운받기 "준비 중"). 이력 · 파일은 남는다. */
async function unpublish(actorId) {
  await db.transaction(async (tx) => {
    const r = await tx.one("SELECT id, version FROM sm_app_releases WHERE platform = 'ANDROID' AND status = 'LIVE' FOR UPDATE");
    if (!r) throw new AppError(409, '나가고 있는 APK 가 없습니다.');
    await tx.query("UPDATE sm_app_releases SET status = 'READY' WHERE id = ?", [r.id]);
    await addLog(tx, r.id, 'UNPUBLISH', `v${r.version}`, actorId);
  });
}

/** 잘못 올린 버전 지우기 — 배포 중인 것은 못 지운다. 기록에는 무엇을 지웠는지 남는다. */
async function remove(id, actorId) {
  const r = await db.one('SELECT id, version, file_name, status FROM sm_app_releases WHERE id = ?', [id]);
  if (!r) throw new AppError(404, '없는 버전입니다.');
  if (r.status === 'LIVE') throw new AppError(409, '배포 중인 버전은 지울 수 없습니다. 먼저 다른 버전을 배포하거나 내려 주세요.');
  await db.transaction(async (tx) => {
    await addLog(tx, r.id, 'DELETE', `v${r.version}`, actorId);
    await tx.query('DELETE FROM sm_app_releases WHERE id = ?', [r.id]);
  });
  const p = filePath(r.file_name);
  if (p) await fsp.rm(p, { force: true });
}

/** 오래된 파일 정리 — 최근 KEEP_FILES 개(그리고 LIVE)만 남긴다. 이력 줄은 남는다. */
async function prune(actorId) {
  const rows = await db.query("SELECT id, version, file_name, status FROM sm_app_releases WHERE platform = 'ANDROID' AND file_name IS NOT NULL ORDER BY id DESC");
  const old = rows.slice(KEEP_FILES).filter((r) => r.status !== 'LIVE');
  for (const r of old) {
    const p = filePath(r.file_name);
    try {
      if (p) await fsp.rm(p, { force: true });
      await db.query('UPDATE sm_app_releases SET file_name = NULL WHERE id = ?', [r.id]);
      await addLog(db, r.id, 'PRUNE', `v${r.version} 파일 정리(최근 ${KEEP_FILES}개만 보관)`, actorId);
    } catch (err) {
      log.warn('오래된 APK 정리 실패', { id: r.id, cause: err.message });
    }
  }
}

export { publicInfo, liveFile, adminInfo, upload, publish, unpublish, remove, KEEP_FILES };
