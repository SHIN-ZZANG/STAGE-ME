/* 업로드 파일 저장소.
   data/images — 프로필 · 표지 이미지. 이름이 무작위라 /img/ 로 바로 내보낸다.
   data/media  — 음원(예전 곡은 영상도). 정적 서빙하지 않는다 — 서명된 재생 주소(/media/<토큰>)로만 나간다(비공개 곡 보호).
   data/tmp    — 받는 중인 파일(.part) · 변환을 기다리는 원본(<업로드 id>.src). */

import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import crypto from 'crypto';

import config from './config.js';
import log from '../logger.js';
import { AppError } from './http-error.js';
import { detectImage, detectMedia } from './filetype.js';

const DIRS = {
  images: path.join(config.dataDir, 'images'),
  media: path.join(config.dataDir, 'media'),
  tmp: path.join(config.dataDir, 'tmp'),
};

function ensureDirs() {
  for (const d of Object.values(DIRS)) fs.mkdirSync(d, { recursive: true });
}

// 저장 이름 — 32자 16진수 + 확장자. 이 모양만 받으므로 경로 탈출(../)이 끼어들 수 없다.
const FILE_RE = /^[a-f0-9]{32}\.(jpg|png|webp|mp3|m4a|wav|mp4|mov)$/;
const newName = (ext) => `${crypto.randomBytes(16).toString('hex')}.${ext}`;
const isFileName = (n) => typeof n === 'string' && FILE_RE.test(n);

/**
 * 요청 본문을 그대로(raw) tmp 파일로 받는다. 한도를 넘으면 받는 도중 끊는다.
 * 돌려주는 것: { tmpPath, size, head } — head 는 앞 64바이트(형식 판정용).
 */
function receive(req, maxBytes) {
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > maxBytes) {
    return Promise.reject(new AppError(413, `파일이 너무 큽니다. ${Math.floor(maxBytes / 1024 / 1024)}MB 까지 올릴 수 있습니다.`));
  }
  const tmpPath = path.join(DIRS.tmp, `${crypto.randomBytes(16).toString('hex')}.part`);
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(tmpPath);
    let size = 0;
    const headParts = [];
    let headLen = 0;
    let failed = false;

    const fail = (err) => {
      if (failed) return;
      failed = true;
      req.unpipe(out);
      out.destroy();
      fsp.unlink(tmpPath).catch(() => {});
      reject(err);
    };

    req.on('data', (chunk) => {
      size += chunk.length;
      if (headLen < 64) { headParts.push(chunk.subarray(0, 64 - headLen)); headLen += Math.min(chunk.length, 64 - headLen); }
      if (size > maxBytes) {
        fail(new AppError(413, `파일이 너무 큽니다. ${Math.floor(maxBytes / 1024 / 1024)}MB 까지 올릴 수 있습니다.`));
        req.resume();
      }
    });
    req.on('aborted', () => fail(new AppError(400, '업로드가 중간에 끊겼습니다.')));
    req.on('error', fail);
    out.on('error', (err) => { log.error('업로드 파일 쓰기 실패', { cause: err.message, reqId: req.id }); fail(err); });
    out.on('finish', () => {
      if (failed) return;
      if (size === 0) { fsp.unlink(tmpPath).catch(() => {}); return reject(new AppError(400, '파일이 비어 있습니다.')); }
      resolve({ tmpPath, size, head: Buffer.concat(headParts) });
    });
    req.pipe(out);
  });
}

async function discard(tmpPath) {
  await fsp.unlink(tmpPath).catch(() => {});
}

/** 이미지 한 장을 받아 data/images 에 두고 파일 이름을 돌려준다. */
async function saveImage(req) {
  const got = await receive(req, config.upload.imageMax);
  const type = detectImage(got.head);
  if (!type) {
    await discard(got.tmpPath);
    throw new AppError(415, 'jpg · png · webp 이미지만 올릴 수 있습니다.');
  }
  const name = newName(type.ext);
  await fsp.rename(got.tmpPath, path.join(DIRS.images, name));
  return name;
}

/**
 * 음원 · 영상 원본 하나를 받아 data/tmp/<id>.src 에 둔다 — 변환(convert.js)이 data/media 의 음원으로 바꾼다.
 * 돌려주는 것: { id, srcPath, size, kind }
 */
async function saveRaw(req) {
  const got = await receive(req, config.upload.mediaMax);
  const type = detectMedia(got.head);
  if (!type) {
    await discard(got.tmpPath);
    throw new AppError(415, '음원 · 영상 파일만 올릴 수 있습니다. (mp3 · m4a · wav · flac · mp4 · mov 등)');
  }
  const id = crypto.randomBytes(16).toString('hex');
  const srcPath = srcFile(id);
  await fsp.rename(got.tmpPath, srcPath);
  return { id, srcPath, size: got.size, kind: type.kind };
}

/** 업로드 원본 자리(변환 전). id 는 32자 16진수만. */
const srcFile = (id) => {
  if (!/^[a-f0-9]{32}$/.test(String(id))) throw new Error('잘못된 업로드 id');
  return path.join(DIRS.tmp, `${id}.src`);
};

/** 지우기 — 없으면 조용히 넘어간다(이미 지워진 것과 같다). DB 커밋 뒤에 부른다. */
async function removeFiles(list) {
  for (const { dir, name } of list) {
    if (!isFileName(name)) continue;
    try {
      await fsp.unlink(path.join(DIRS[dir], name));
    } catch (err) {
      if (err.code !== 'ENOENT') log.warn('파일을 지우지 못했습니다', { dir, name, cause: err.message });
    }
  }
}

/** 오래된 받는 중 파일(.part) · 버려진 원본(.src) 정리. 변환을 기다리는 원본이 지워지지 않게 넉넉히 6시간. */
async function sweepTmp(maxAgeMs = 6 * 3600 * 1000) {
  const now = Date.now();
  for (const name of await fsp.readdir(DIRS.tmp).catch(() => [])) {
    const p = path.join(DIRS.tmp, name);
    try {
      const st = await fsp.stat(p);
      if (now - st.mtimeMs > maxAgeMs) await fsp.unlink(p);
    } catch { /* 그새 지워졌다 */ }
  }
}

export { DIRS, ensureDirs, isFileName, receive, discard, saveImage, saveRaw, srcFile, removeFiles, sweepTmp };
