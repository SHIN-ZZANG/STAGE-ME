/* 프로세스 수준의 일만 둔다(리스닝 · 종료 신호 · 마지막 방어선). 미들웨어 · 라우터는 app.js 에. */

import os from 'os';
import { execFileSync } from 'child_process';

import config from './lib/config.js';
import app from './app.js';
import * as db from './lib/db.js';
import * as jobs from './lib/jobs.js';
import log from './logger.js';

/** ffmpeg 버전 한 줄 — 없으면 null. 기동 로그에 남긴다(업로드 변환이 이것에 기댄다). */
function probeFfmpeg() {
  try {
    const out = execFileSync(config.media.ffmpeg, ['-hide_banner', '-version'], { timeout: 5000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).toString();
    const ver = /ffmpeg version (\S+)/.exec(out)?.[1];
    return ver ? `ffmpeg ${ver}` : 'ffmpeg';
  } catch {
    return null;
  }
}
const ffmpegVersion = probeFfmpeg();

function lanAddresses() {
  return Object.values(os.networkInterfaces()).flat()
    .filter((n) => n && n.family === 'IPv4' && !n.internal)
    .map((n) => n.address);
}

async function main() {
  // DB 가 안 되는데 포트만 열려 있으면 모든 요청이 실패하고 원인은 로그 깊은 곳에 묻힌다.
  try {
    await db.ping();
  } catch (err) {
    log.error('데이터베이스에 연결하지 못했습니다.', {
      dsn: `${config.db.user}@${config.db.host}:${config.db.port}/${config.db.database}`, cause: err.message,
    });
    log.hint('  config/<APP_ENV>/db.conf 설정과 MySQL 기동 상태를 확인하세요.');
    log.hint('  스키마가 없다면: mysql -u root -p <DB이름> < scripts/01_ddl.sql 후 02_dml.sql');
    process.exit(1);
  }

  const server = app.listen(config.PORT, config.HOST);
  // 영상 업로드는 오래 걸린다 — 기본 요청 시간 제한(5분)에 큰 파일이 끊기지 않게 늘린다.
  server.requestTimeout = 30 * 60 * 1000;

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      log.error(`포트 ${config.PORT} 이(가) 이미 사용 중입니다.`, { source: config.PORT_SOURCE });
      log.hint('  다른 프로세스를 끄거나 다른 포트로 띄우세요: npm start -- --port <포트번호>');
    } else if (err.code === 'EACCES') {
      log.error(`포트 ${config.PORT} 에 바인딩할 권한이 없습니다.`, { source: config.PORT_SOURCE });
      log.hint('  1024 미만 포트는 관리자 권한이 필요합니다. 3000 같은 높은 포트를 쓰세요.');
    } else {
      log.error('서버를 시작하지 못했습니다.', { code: err.code, cause: err.message });
    }
    process.exit(1);
  });

  server.on('listening', () => {
    const base = `http://localhost:${config.PORT}`;
    log.plain('');
    log.plain('  STAGE-ME 가 실행되었습니다.');
    log.plain('');
    log.plain(`    화면    ${base}/`);
    log.plain(`    관리자  ${base}/admin/`);
    if (config.HOST === '0.0.0.0') for (const ip of lanAddresses()) log.plain(`    사내망  http://${ip}:${config.PORT}/`);
    log.plain('');
    const rows = [
      ['env', config.appEnv ? `${config.appEnv} — 설정 ${config.confDir.replace(/\\/g, '/')}` : '미설정 — .env 의 *_CONF 경로만'],
      ['port', `${config.PORT} (${config.PORT_SOURCE})`],
      ['host', `${config.HOST}${config.HOST === '127.0.0.1' ? ' — 이 컴퓨터에서만 접속됩니다' : ''}`],
      ['node', `${process.version} (NODE_ENV ${process.env.NODE_ENV || '미설정'})`],
      ['log', `${log.level} · 요청 로그 ${config.LOG_REQUESTS ? '켬' : '끔'} · 파일 ${log.file}`],
      ['public', config.publicDir],
      ['data', config.dataDir],
      ['url', config.publicUrl],
      ['conf', config.confFiles.map((c) => `${c.key.replace('_CONF', '').toLowerCase()} ${c.ok ? 'ok' : '없음'}`).join(' · ') || '(없음)'],
      ['db', `${config.db.user}@${config.db.host}:${config.db.port}/${config.db.database} · 풀 ${config.db.connectionLimit}`],
      ['kakao', config.kakao.enabled ? `on · 간편로그인(앱) ${config.kakao.easyEnabled ? 'on' : 'off (KAKAO_JS_KEY 없음)'} · 탈퇴 연결끊기 ${config.kakao.adminKey ? 'on' : 'off'}`
        : `off — 로그인 불가 (없음: ${config.kakao.missing.join(', ')})`],
      ['upload', `파일 ${config.upload.mediaMax / 1048576}MB · 곡 ${config.media.maxSec / 60}분 · 1인 ${config.upload.quota / 1048576}MB · 미리듣기 ${config.previewSeconds}초`],
      ['convert', `${ffmpegVersion || `없음 — 파일을 올릴 수 없습니다 (${config.media.ffmpeg})`} · mp3 ${config.media.bitrate} · 동시 ${config.media.concurrency}`],
    ];
    log.info('서버 기동');
    if (!ffmpegVersion) log.error('ffmpeg 를 찾지 못했습니다 — 곡 파일을 올리면 변환에 실패합니다. 설치하거나 FFMPEG_PATH · FFPROBE_PATH 를 정해 주세요.', { cmd: config.media.ffmpeg });
    const width = Math.max(...rows.map(([k]) => k.length));
    for (const [k, v] of rows) log.plain(`    ${k.padEnd(width)}  ${v}`);
    log.plain('');
    jobs.start();
  });

  const shutdown = (signal) => {
    log.info('종료 신호를 받았습니다.', { signal });
    jobs.stop();
    server.close(() => db.pool.end().then(() => process.exit(0)));
    setTimeout(() => process.exit(0), 10000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

// 조용히 삼키면 반쯤 죽은 프로세스가 계속 요청을 받는다 — 기록하고 종료한다(도커가 다시 띄운다).
process.on('unhandledRejection', (reason) => {
  log.error('처리되지 않은 Promise 거부', { cause: reason?.message ?? String(reason) });
  log.stack(reason);
  process.exit(1);
});
process.on('uncaughtException', (err) => {
  log.error('잡히지 않은 예외', { cause: err.message });
  log.stack(err);
  process.exit(1);
});

main();
