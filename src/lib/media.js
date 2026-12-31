/* 음원 변환 — ffprobe 로 들여다보고 ffmpeg 로 mp3 를 만든다. DB 는 모른다(convert.js 가 부른다).
   - 영상(mp4 · mov · webm …), wav · flac · ogg · aiff → mp3(CBR, config.media.bitrate). 영상은 소리만 남긴다.
   - 이미 mp3 · AAC(m4a)인 음원은 다시 압축하지 않고 그대로 둔다(음질이 더 나빠지기만 한다).
   - 표지 후보: 영상은 30% 지점 장면, 음원은 들어 있는 앨범 그림. 정사각형 800px JPEG. 못 뽑아도 실패가 아니다.
   - 메타데이터(촬영 위치 · 기기 정보)는 지운다 — 아이폰 영상에는 GPS 위치가 들어 있다. */

import fsp from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import { spawn } from 'child_process';

import config from './config.js';
import log from '../logger.js';
import { AppError } from './http-error.js';
import { analyze, plan } from './filetype.js';

const newName = (ext) => `${crypto.randomBytes(16).toString('hex')}.${ext}`;

/** 사용자에게 그대로 보여 줄 실패 이유. */
class ConvertError extends AppError {
  constructor(message) { super(422, message); this.name = 'ConvertError'; }
}

/** 명령 실행 — 표준 출력 줄마다 onLine. signal 로 멈춘다. 시간을 넘기면 죽인다. */
function run(cmd, args, { timeoutMs = 15 * 60 * 1000, onLine, signal } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      reject(err);
      return;
    }
    let out = '';
    let err = '';
    let buf = '';
    child.stdout.on('data', (d) => {
      const s = d.toString();
      if (!onLine) { out += s; return; }
      buf += s;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) { onLine(buf.slice(0, i).trim()); buf = buf.slice(i + 1); }
    });
    // 오류 메시지는 끝부분만 남긴다(긴 영상은 수 MB 가 된다)
    child.stderr.on('data', (d) => { err = (err + d.toString()).slice(-4000); });
    const timer = setTimeout(() => { child.kill('SIGKILL'); }, timeoutMs);
    const onAbort = () => child.kill('SIGKILL');
    signal?.addEventListener('abort', onAbort, { once: true });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code, sig) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (signal?.aborted) return reject(Object.assign(new Error('취소됨'), { code: 'ABORTED' }));
      if (code === 0) return resolve({ out, err });
      reject(Object.assign(new Error(`${path.basename(cmd)} 종료 코드 ${code ?? sig}`), { stderr: err.trim().split('\n').slice(-3).join(' | ') }));
    });
  });
}

/** 변환 도구가 없으면 사용자 탓이 아니다 — 운영자가 볼 수 있게 크게 남긴다. */
function toolMissing(err, tool) {
  if (err.code !== 'ENOENT') return null;
  log.error(`${tool} 를 찾지 못했습니다 — 서버에 ffmpeg 를 설치하거나 FFMPEG_PATH · FFPROBE_PATH 를 정해 주세요.`, { cmd: tool });
  return new AppError(503, '서버에서 음원 변환 도구를 찾지 못했습니다. 운영자에게 알려 주세요.');
}

/** 파일 들여다보기 → { durationSec, audio, video, picture, format } */
async function probe(file) {
  let res;
  try {
    res = await run(config.media.ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], { timeoutMs: 60_000 });
  } catch (err) {
    throw toolMissing(err, config.media.ffprobe)
      || new ConvertError('음원 · 영상 파일로 읽을 수 없습니다. 파일이 깨졌거나 지원하지 않는 형식입니다.');
  }
  let info;
  try { info = JSON.parse(res.out); } catch { throw new ConvertError('파일 정보를 읽지 못했습니다.'); }
  return analyze(info);
}

/**
 * 원본 하나 → data/media 의 음원(+ data/images 의 표지 후보). 원본은 지우지 않는다(부른 쪽 몫).
 * onProgress(0~1) 는 다시 압축할 때만 불린다.
 * 돌려주는 것: { name, mime, size, durationSec, coverName, plan }
 */
async function processFile(src, { mediaDir, imageDir, onProgress, signal } = {}) {
  const a = await probe(src);
  if (!a.audio) throw new ConvertError('소리가 들어 있지 않은 파일입니다.');
  if (!a.durationSec) throw new ConvertError('곡 길이를 알 수 없는 파일입니다. 다른 형식으로 저장해 다시 올려 주세요.');
  if (a.durationSec > config.media.maxSec) throw new ConvertError(`곡 길이는 ${Math.floor(config.media.maxSec / 60)}분까지 올릴 수 있습니다.`);
  if (a.durationSec < 1) throw new ConvertError('1초보다 짧은 파일은 올릴 수 없습니다.');

  const how = plan(a);
  const ext = how === 'keep-m4a' ? 'm4a' : 'mp3';
  const name = newName(ext);
  const dest = path.join(mediaDir, name);
  try {
    if (how === 'mp3') {
      await run(config.media.ffmpeg, [
        '-hide_banner', '-nostdin', '-y', '-i', src,
        '-map', '0:a:0', '-vn', '-map_metadata', '-1',
        '-c:a', 'libmp3lame', '-b:a', config.media.bitrate, '-ar', '44100',
        '-progress', 'pipe:1', '-nostats', '-f', 'mp3', dest,
      ], {
        signal,
        onLine: (line) => {
          const m = /^out_time_(?:us|ms)=(\d+)/.exec(line);
          if (m && onProgress) onProgress(Math.min(0.99, Number(m[1]) / 1e6 / a.durationSec));
        },
      });
    } else {
      // 그대로 두되 다른 이름으로 복사 — 원본(업로드 임시 파일 · 예전 곡 파일)은 부른 쪽이 정리한다.
      await fsp.copyFile(src, dest);
    }
  } catch (err) {
    await fsp.unlink(dest).catch(() => {});
    if (err.code === 'ABORTED') throw err;
    throw toolMissing(err, config.media.ffmpeg)
      || (log.warn('음원 변환 실패', { cause: err.message, detail: err.stderr }), new ConvertError('음원으로 바꾸지 못했습니다. 파일이 깨졌거나 지원하지 않는 형식입니다.'));
  }
  const size = (await fsp.stat(dest)).size;

  let coverName = null;
  if (a.video || a.picture) coverName = await grabCover(src, imageDir, a, signal);

  return { name, mime: ext === 'm4a' ? 'audio/mp4' : 'audio/mpeg', size, durationSec: Math.round(a.durationSec), coverName, plan: how };
}

/** 표지 후보 — 실패하면 null(곡은 표지 없이도 올라간다). */
async function grabCover(src, imageDir, a, signal) {
  const name = newName('jpg');
  const dest = path.join(imageDir, name);
  const at = a.video ? Math.max(0, Math.min(a.durationSec * 0.3, a.durationSec - 1)) : 0;
  const args = ['-hide_banner', '-nostdin', '-y'];
  if (a.video) args.push('-ss', at.toFixed(2));
  args.push('-i', src, '-map', '0:v:0', '-frames:v', '1',
    // 가운데를 정사각형으로 잘라 800px — 쉼표는 필터 구분자라 식 안에서는 \, 로 적는다
    '-vf', 'crop=min(iw\\,ih):min(iw\\,ih),scale=800:800:flags=lanczos', '-q:v', '3', '-f', 'image2', dest);
  try {
    await run(config.media.ffmpeg, args, { timeoutMs: 60_000, signal });
    const st = await fsp.stat(dest);
    if (st.size > 0) return name;
  } catch (err) {
    if (err.code !== 'ABORTED') log.warn('표지 후보를 뽑지 못했습니다', { cause: err.message, detail: err.stderr });
  }
  await fsp.unlink(dest).catch(() => {});
  return null;
}

// ---- 차례 ----
/* 변환은 CPU 를 많이 쓴다 — 한 번에 config.media.concurrency 개만. 나머지는 줄을 선다. 메모리 줄이라 재기동하면
   convert.js 의 resume() 이 DB 에서 다시 세운다. */
const waiting = [];
let running = 0;

function enqueue(job) {
  return new Promise((resolve, reject) => {
    waiting.push({ job, resolve, reject });
    pump();
  });
}
function pump() {
  while (running < config.media.concurrency && waiting.length) {
    const { job, resolve, reject } = waiting.shift();
    running += 1;
    Promise.resolve().then(job).then(resolve, reject).finally(() => { running -= 1; pump(); });
  }
}
const queueSize = () => ({ running, waiting: waiting.length });

export { ConvertError, probe, processFile, enqueue, queueSize };
