/* 설정은 여기 한 곳에서 읽고 검사한다. 잘못된 값은 기본값으로 조용히 넘어가지 않고 기동을 멈춘다.
   .env → config/<APP_ENV>/<이름>.conf 순서로 읽는다. 셸에서 준 값이 가장 이긴다. */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import log from '../logger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// process.cwd() 를 기준으로 두면 어디서 실행했느냐에 따라 .env · public · data 를 못 찾는다.
const ROOT = path.join(__dirname, '..', '..');

// 의존성을 늘리지 않으려고 직접 파싱한다 — KEY=VALUE 한 줄씩, 따옴표와 # 주석만 처리한다.
function loadEnvFile(file) {
  if (!fs.existsSync(file)) return false;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq === -1) continue;
    const key = t.slice(0, eq).trim();
    let value = t.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
  return true;
}
loadEnvFile(path.join(ROOT, '.env'));

function fail(msg, hint) {
  log.error(msg);
  if (hint) log.hint(`  ${hint}`);
  process.exit(1);
}

const APP_ENVS = ['dev', 'prod', 'local'];
const APP_ENV = process.env.APP_ENV || '';
if (APP_ENV && !APP_ENVS.includes(APP_ENV)) fail(`APP_ENV 값이 잘못되었습니다: ${APP_ENV}`, `${APP_ENVS.join(' · ')} 중 하나를 주세요.`);
const CONF_DIR = APP_ENV ? path.join('config', APP_ENV) : '';
const CONF_FILES = ['DB_CONF', 'KAKAO_CONF']
  .map((key) => {
    const rel = process.env[key] || (CONF_DIR && path.join(CONF_DIR, `${key.replace('_CONF', '').toLowerCase()}.conf`));
    return rel && { key, rel, file: path.resolve(ROOT, rel), explicit: !!process.env[key] };
  })
  .filter(Boolean)
  .map((c) => ({ ...c, ok: loadEnvFile(c.file) }));
for (const c of CONF_FILES.filter((x) => !x.ok)) log.warn('설정 파일이 없습니다 — 그 모듈은 꺼진 채로 뜹니다', { key: c.key, file: c.file });

// 포트: CLI 인자(--port) > 환경변수(PORT) > 기본값(3000). 출처를 기동 로그에 남긴다.
function resolvePort() {
  const a = process.argv.slice(2);
  const i = a.indexOf('--port');
  if (i !== -1) return { raw: a[i + 1] ?? '', from: 'CLI 인자(--port)' };
  const eq = a.find((x) => x.startsWith('--port='));
  if (eq) return { raw: eq.slice('--port='.length), from: 'CLI 인자(--port=)' };
  if (a.length && /^\d+$/.test(a[0])) return { raw: a[0], from: 'CLI 인자' };
  if (process.env.PORT !== undefined && process.env.PORT !== '') return { raw: process.env.PORT, from: '환경변수(PORT)' };
  return { raw: '3000', from: '기본값' };
}
const { raw: RAW_PORT, from: PORT_SOURCE } = resolvePort();
const PORT = Number(RAW_PORT);
if (!/^\d+$/.test(String(RAW_PORT)) || PORT < 1 || PORT > 65535) {
  fail(`포트 값이 올바르지 않습니다: ${JSON.stringify(RAW_PORT)} (${PORT_SOURCE})`, '1~65535 사이의 숫자를 주세요. 예: npm start -- --port 3000');
}

/** 정수 환경변수. 비면 기본값, 범위를 벗어나면 기동 중단. */
function intEnv(key, def, min, max) {
  const raw = process.env[key];
  if (raw === undefined || raw.trim() === '') return def;
  const n = Number(raw.trim());
  if (!Number.isInteger(n) || n < min || n > max) fail(`${key} 값이 올바르지 않습니다: ${JSON.stringify(raw)}`, `${min}~${max} 사이의 정수를 주세요.`);
  return n;
}

const sessionSecret = process.env.SESSION_SECRET || '';
if (sessionSecret.length < 32) {
  fail('SESSION_SECRET 이 없거나 너무 짧습니다(32자 이상).',
    "생성: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\" 결과를 .env 에 넣으세요.");
}

const publicUrl = (process.env.PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');

const db = {
  host: process.env.DB_HOST || '127.0.0.1',
  port: intEnv('DB_PORT', 3306, 1, 65535),
  user: process.env.DB_USER || 'stageme',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'stageme',
  connectTimeout: intEnv('DB_CONNECT_TIMEOUT', 5000, 500, 60000),
  connectionLimit: intEnv('DB_POOL', 10, 2, 200),
  idleTimeout: intEnv('DB_IDLE_TIMEOUT', 60000, 1000, 3600000),
  maxIdle: intEnv('DB_MAX_IDLE', 2, 0, 200),
  queryTimeout: intEnv('DB_QUERY_TIMEOUT', 10000, 500, 600000),
};

const kakaoMissing = ['KAKAO_REST_API_KEY', 'KAKAO_REDIRECT_URI'].filter((k) => !process.env[k]);
const kakao = {
  enabled: kakaoMissing.length === 0,
  missing: kakaoMissing,
  restApiKey: process.env.KAKAO_REST_API_KEY || '',
  jsKey: process.env.KAKAO_JS_KEY || '',
  clientSecret: process.env.KAKAO_CLIENT_SECRET || '',
  redirectUri: process.env.KAKAO_REDIRECT_URI || '',
  adminKey: process.env.KAKAO_ADMIN_KEY || '',
};
kakao.easyEnabled = kakao.enabled && !!kakao.jsKey;

const MB = 1024 * 1024;
const upload = {
  // 음원이든 영상이든 한도 하나 — 영상은 소리만 남기고 버리므로 저장 공간은 음원 크기만 쓴다.
  // 예전 이름(UPLOAD_VIDEO_MB)도 읽는다.
  mediaMax: intEnv(process.env.UPLOAD_MEDIA_MB !== undefined ? 'UPLOAD_MEDIA_MB' : 'UPLOAD_VIDEO_MB', 400, 1, 4096) * MB,
  imageMax: 3 * MB,
  quota: intEnv('STORAGE_QUOTA_MB', 2048, 10, 1024 * 1024) * MB,
};

// 변환(ffmpeg) — 영상 · wav · flac 등을 mp3 로. 도커 이미지에는 ffmpeg 가 들어 있다(Dockerfile).
const media = {
  ffmpeg: process.env.FFMPEG_PATH || 'ffmpeg',
  ffprobe: process.env.FFPROBE_PATH || 'ffprobe',
  bitrate: `${intEnv('CONVERT_BITRATE_K', 192, 64, 320)}k`,
  // 한 번에 몇 개씩 바꿀지 — CPU 를 많이 쓴다. 작은 서버는 1.
  concurrency: intEnv('CONVERT_CONCURRENCY', 1, 1, 8),
  maxSec: intEnv('MAX_TRACK_MINUTES', 30, 1, 600) * 60,
};

// 운영자 알림(디스코드 웹훅) — 비우면 알림 없이 돈다.
const reportWebhook = (process.env.REPORT_WEBHOOK_URL || '').trim();
// 로컬 시험용으로 http://localhost 만 허용한다
if (reportWebhook && !/^https:\/\/\S+$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(reportWebhook)) fail('REPORT_WEBHOOK_URL 은 https:// 로 시작하는 주소여야 합니다.', '디스코드 채널 설정 → 연동 → 웹후크 에서 주소를 복사해 넣으세요.');
const notify = { reportWebhook };

const config = {
  ROOT,
  PORT,
  PORT_SOURCE,
  HOST: process.env.HOST || '0.0.0.0',
  appEnv: APP_ENV,
  confDir: CONF_DIR,
  confFiles: CONF_FILES,
  publicUrl,
  publicDir: path.join(ROOT, 'public'),
  dataDir: path.join(ROOT, 'data'),
  LOG_REQUESTS: (process.env.LOG_REQUESTS ?? '1') !== '0',
  sessionSecret,
  sessionDays: intEnv('SESSION_DAYS', 30, 1, 365),
  previewSeconds: intEnv('PREVIEW_SECONDS', 30, 5, 600),
  db,
  kakao,
  upload,
  media,
  notify,
};

export default config;
