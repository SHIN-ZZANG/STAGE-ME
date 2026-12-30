/* 곡 조회 공용 — 목록마다 같은 JOIN · 공개 판정 · 좋아요 표시를 쓴다. */

import * as db from './db.js';
import { trackSql, vid } from './visibility.js';
import { TRACK_COLS, trackView } from './views.js';

/** viewer 가 좋아요한 곡 id 집합(보여 줄 곡들 중에서만). */
async function likedSet(viewer, ids) {
  const v = vid(viewer);
  if (!v || !ids.length) return new Set();
  const rows = await db.query(
    `SELECT track_id FROM sm_track_likes WHERE member_id = ? AND track_id IN (${ids.map(() => '?').join(',')})`,
    [v, ...ids]
  );
  return new Set(rows.map((r) => r.track_id));
}

/** 행 목록 → 화면 모양(좋아요 표시 포함). */
async function views(viewer, rows) {
  const set = await likedSet(viewer, rows.map((r) => r.id));
  const me = vid(viewer);
  return rows.map((r) => trackView(r, { likedSet: set, me }));
}

/**
 * 보이는 곡 목록. where 는 추가 조건(t · m 별칭), order 는 ORDER BY 절.
 * 예) list(viewer, { where: 't.owner_id = ?', params: [id], order: 't.created_at DESC', limit: 50 })
 */
async function list(viewer, { where = '1=1', params = [], order = 't.created_at DESC', limit = 50, offset = 0 } = {}) {
  const rows = await db.query(
    `SELECT ${TRACK_COLS}
       FROM sm_tracks t JOIN sm_members m ON m.id = t.owner_id
      WHERE ${trackSql('t', 'm', viewer)} AND (${where})
      ORDER BY ${order}
      LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  return views(viewer, rows);
}

/** 보이는 곡 한 개(행) — 없거나 안 보이면 null. */
async function visibleRow(viewer, id) {
  return db.one(
    `SELECT ${TRACK_COLS}, t.file_name
       FROM sm_tracks t JOIN sm_members m ON m.id = t.owner_id
      WHERE t.id = ? AND ${trackSql('t', 'm', viewer)}`,
    [id]
  );
}

export { likedSet, views, list, visibleRow };
