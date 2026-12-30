/* 서버 코드는 console 을 직접 부르지 않고 여기만 쓴다 — 형식이 갈리면 grep 할 수 없다.
   info 이하는 stdout, warn · error 는 stderr. 같은 줄을 날짜별 파일(LOG_DIR/app-YYYY-MM-DD.log)에도 남긴다. */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const LEVELS = { error: 0, warn: 1, info: 2, debug: 3 };
const DEFAULT_LEVEL = 'info';

// 레벨은 처음 찍을 때 정한다 — .env 는 config 가 읽어서, 불러오는 순간 굳히면 LOG_LEVEL 이 아직 없다.
let current = null;
let levelName = DEFAULT_LEVEL;

function resolveLevel() {
  if (current !== null) return;
  const raw = (process.env.LOG_LEVEL ?? DEFAULT_LEVEL).trim().toLowerCase();
  levelName = raw in LEVELS ? raw : DEFAULT_LEVEL;
  current = LEVELS[levelName];
  if (!(raw in LEVELS)) {
    console.error(`${stamp()} [WARN ] LOG_LEVEL 값이 올바르지 않아 ${DEFAULT_LEVEL} 로 둡니다`
      + ` value=${JSON.stringify(process.env.LOG_LEVEL)} allowed=${Object.keys(LEVELS).join('|')}`);
  }
}

// 새어 나갈 자리를 한 곳에서 막는다 — 이 이름의 값은 어떤 레벨에서도 *** 로 찍힌다.
const SECRET_KEYS = /^(password|token|secret|session|cookie|authorization|apiKey|code|accessToken|state)$/i;

// 사용자 값(경로 · User-Agent)에 줄바꿈이 섞이면 가짜 로그 줄을 심을 수 있다.
const oneLine = (v) => String(v).replace(/[\r\n]+/g, ' ');

function fmtExtra(extra) {
  if (!extra) return '';
  const parts = [];
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined || v === null) continue;
    parts.push(`${k}=${SECRET_KEYS.test(k) ? '***' : oneLine(v)}`);
  }
  return parts.length ? ' ' + parts.join(' ') : '';
}

const z = (n, w = 2) => String(n).padStart(w, '0');
const localDay = (d) => `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;

// ISO 8601 · 밀리초 · 서버 시각대(도커는 Asia/Seoul) — UTC 로 적으면 볼 때마다 9시간을 더해야 한다.
function stamp(d = new Date()) {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const tz = `${sign}${z(Math.floor(Math.abs(off) / 60))}:${z(Math.abs(off) % 60)}`;
  return `${localDay(d)}T${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}.${z(d.getMilliseconds(), 3)}${tz}`;
}

const DEFAULT_KEEP_DAYS = 30;
let file = null; // { dir, keepDays } · 끄면 false
let fd = null;
let fdDay = null;
let retryAt = 0;

function resolveFile() {
  if (file !== null) return;
  const dir = (process.env.LOG_DIR ?? 'logs').trim();
  if (!dir) { file = false; return; }
  let keepDays = Number((process.env.LOG_KEEP_DAYS ?? String(DEFAULT_KEEP_DAYS)).trim());
  if (!Number.isInteger(keepDays) || keepDays < 1 || keepDays > 3650) {
    console.error(`${stamp()} [WARN ] LOG_KEEP_DAYS 값이 올바르지 않아 ${DEFAULT_KEEP_DAYS} 로 둡니다`);
    keepDays = DEFAULT_KEEP_DAYS;
  }
  file = { dir: path.resolve(ROOT, dir), keepDays };
}

function prune(now) {
  const cutoff = localDay(new Date(now.getTime() - (file.keepDays - 1) * 864e5));
  for (const name of fs.readdirSync(file.dir)) {
    const m = /^app-(\d{4}-\d{2}-\d{2})\.log$/.exec(name);
    if (m && m[1] < cutoff) fs.unlinkSync(path.join(file.dir, name));
  }
}

// 쓰기는 동기다 — 비동기면 process.exit 직전의 오류 줄이 파일에 닿지 못한다.
function toFile(text) {
  resolveFile();
  if (!file) return;
  const now = new Date();
  const day = localDay(now);
  if (fd !== null && fdDay !== day) {
    try { fs.closeSync(fd); } catch { /* 새 파일을 여는 데 지장이 없다 */ }
    fd = null;
  }
  if (fd === null) {
    if (Date.now() < retryAt) return;
    try {
      fs.mkdirSync(file.dir, { recursive: true });
      fd = fs.openSync(path.join(file.dir, `app-${day}.log`), 'a');
      fdDay = day;
      prune(now);
    } catch (err) {
      retryAt = Date.now() + 60_000;
      console.error(`${stamp()} [WARN ] 로그 파일을 열지 못했습니다 — 1분 동안 화면에만 남깁니다 dir=${file.dir} cause=${oneLine(err.message)}`);
      return;
    }
  }
  try {
    fs.writeSync(fd, text + '\n');
  } catch (err) {
    try { fs.closeSync(fd); } catch { /* 이미 망가진 핸들 */ }
    fd = null;
    retryAt = Date.now() + 60_000;
    console.error(`${stamp()} [WARN ] 로그 파일에 쓰지 못했습니다 cause=${oneLine(err.message)}`);
  }
}

function write(level, msg, extra) {
  resolveLevel();
  if (LEVELS[level] > current) return;
  const line = `${stamp()} [${level.toUpperCase().padEnd(5)}] ${oneLine(msg)}${fmtExtra(extra)}`;
  if (level === 'error' || level === 'warn') console.error(line);
  else console.log(line);
  toFile(line);
}

const log = {
  error: (msg, extra) => write('error', msg, extra),
  warn: (msg, extra) => write('warn', msg, extra),
  info: (msg, extra) => write('info', msg, extra),
  debug: (msg, extra) => write('debug', msg, extra),
  // 기동 배너 — 주소를 그대로 복사하게 시각 · 레벨을 달지 않는다.
  plain: (msg = '') => { console.log(msg); toFile(msg); },
  // 오류에 딸린 안내 — 오류와 같은 stderr 로.
  hint: (msg = '') => { console.error(msg); toFile(msg); },
  // 여러 줄 스택은 한 줄 형식에 넣지 않고 그대로 — 오류 줄 바로 뒤에 부른다.
  stack: (err) => { if (err && err.stack) { console.error(err.stack); toFile(err.stack); } },
  get level() { resolveLevel(); return levelName; },
  get file() { resolveFile(); return file ? `${file.dir} (${file.keepDays}일 보관)` : 'off(LOG_DIR 비움)'; },
  enabled: (level) => { resolveLevel(); return LEVELS[level] <= current; },
};

export default log;
