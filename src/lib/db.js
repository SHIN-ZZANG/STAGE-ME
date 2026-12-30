import mysql from 'mysql2/promise';
import config from './config.js';

// 시각대를 고정한다 — 드라이버와 DB 의 시각이 다르면 "30일에 한 번" 같은 판정이 조용히 어긋난다.
const pool = mysql.createPool({
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  database: config.db.database,
  waitForConnections: true,
  connectionLimit: config.db.connectionLimit,
  // DB 서버의 max_connections 는 같은 서버를 쓰는 서비스(stage-q 등)가 나눠 쓴다 — 쉬는 연결을 쥐고 있지 않는다.
  maxIdle: Math.min(config.db.maxIdle, config.db.connectionLimit - 1),
  idleTimeout: config.db.idleTimeout,
  connectTimeout: config.db.connectTimeout,
  timezone: '+09:00',
  charset: 'utf8mb4_unicode_ci',
  dateStrings: true,
});

// 나온 자리에서 표시하고 http.js 는 이 표식만 본다(→ 503).
function markDbError(err) {
  err.isDbError = true;
  return err;
}

// 맥 · iOS 에서 온 한글은 풀어 쓴 자모(NFD)일 수 있다 — 저장 값과 찾는 값을 NFC 로 맞춘다.
const nfc = (params) => (params ?? []).map((v) => (typeof v === 'string' ? v.normalize('NFC') : v));

/* execute(준비된 문장)는 LIMIT ? 에 숫자를 넘기면 MySQL 8 에서 오류가 나는 일이 있어 query 를 쓴다.
   값은 여전히 자리표시자로 넘겨 드라이버가 이스케이프한다. */
async function run(conn, sql, params) {
  try {
    const [rows] = await conn.query({ sql, timeout: config.db.queryTimeout }, nfc(params));
    return rows;
  } catch (err) {
    if (err.code === 'PROTOCOL_SEQUENCE_TIMEOUT') conn.destroy();
    if (err.code === 'ER_DUP_ENTRY') throw err; // 중복은 부르는 쪽이 409 로 바꾼다
    throw markDbError(err);
  }
}

async function getConn() {
  try {
    return await pool.getConnection();
  } catch (err) {
    throw markDbError(err);
  }
}

async function query(sql, params) {
  const conn = await getConn();
  try {
    return await run(conn, sql, params);
  } finally {
    conn.release();
  }
}

async function one(sql, params) {
  const rows = await query(sql, params);
  return rows[0] ?? null;
}

// 여러 행을 함께 바꾸는 일은 반드시 이 안에서 — 반쪽만 성공하면 좋아요 수 · 순서가 어긋난다.
async function transaction(fn) {
  const conn = await getConn();
  try {
    await conn.beginTransaction();
    const result = await fn({
      query: (sql, params) => run(conn, sql, params),
      one: async (sql, params) => (await run(conn, sql, params))[0] ?? null,
    });
    await conn.commit();
    return result;
  } catch (err) {
    try { await conn.rollback(); } catch { /* 연결이 이미 끊긴 경우 */ }
    throw err;
  } finally {
    conn.release();
  }
}

async function ping() {
  const conn = await getConn();
  try {
    await conn.ping();
  } catch (err) {
    throw markDbError(err);
  } finally {
    conn.release();
  }
}

export { pool, query, one, transaction, ping };
