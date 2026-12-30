/* DB 행 → 화면에 보낼 모양. 민감 값(kakao_id · 파일 이름)은 여기서 빠진다. */

import { thumbUrl } from './youtube.js';

const img = (name) => (name ? `/img/${name}` : null);

// 곡 목록 쿼리가 함께 읽는 칸 — 주인(m) 을 JOIN 한 상태여야 한다.
const TRACK_COLS = `t.id, t.owner_id, t.title, t.original_artist, t.description, t.source, t.youtube_id, t.file_mime,
  t.file_size, t.duration_sec, t.cover_file, t.genre_id, t.is_public, t.is_hidden, t.hidden_reason, t.like_count, t.play_count,
  t.created_at, m.handle AS owner_handle, m.nickname AS owner_nickname, m.avatar_file AS owner_avatar`;

function trackView(r, { likedSet, me } = {}) {
  return {
    id: r.id,
    title: r.title,
    originalArtist: r.original_artist,
    description: r.description,
    source: r.source,
    youtubeId: r.source === 'YOUTUBE' ? r.youtube_id : null,
    durationSec: r.duration_sec,
    coverUrl: img(r.cover_file) || (r.source === 'YOUTUBE' ? thumbUrl(r.youtube_id) : null),
    genreId: r.genre_id,
    isPublic: !!r.is_public,
    isHidden: !!r.is_hidden,
    // 가린 사유는 주인에게만
    hiddenReason: me && me === r.owner_id ? r.hidden_reason : undefined,
    likeCount: r.like_count,
    playCount: r.play_count,
    liked: likedSet ? likedSet.has(r.id) : false,
    isMine: !!me && me === r.owner_id,
    createdAt: r.created_at,
    owner: { id: r.owner_id, handle: r.owner_handle, nickname: r.owner_nickname, avatarUrl: img(r.owner_avatar) },
  };
}

function memberCard(r) {
  return {
    id: r.id,
    handle: r.handle,
    nickname: r.nickname,
    avatarUrl: img(r.avatar_file),
    bio: r.bio ?? null,
    trackCount: r.track_count ?? undefined,
    followerCount: r.follower_count ?? undefined,
  };
}

function playlistCard(r) {
  return {
    id: r.id,
    title: r.title,
    description: r.description ?? null,
    coverUrl: img(r.cover_file) || r.first_cover || null,
    isPublic: !!r.is_public,
    trackCount: r.track_count ?? 0,
    updatedAt: r.updated_at,
    owner: r.owner_handle ? { id: r.owner_id, handle: r.owner_handle, nickname: r.owner_nickname, avatarUrl: img(r.owner_avatar) } : undefined,
  };
}

/** 표지 없는 플레이리스트는 첫 곡의 표지를 빌린다(곡 cover_file 또는 유튜브 썸네일). */
function firstCover(coverFile, source, youtubeId) {
  if (coverFile) return img(coverFile);
  if (source === 'YOUTUBE' && youtubeId) return thumbUrl(youtubeId);
  return null;
}

export { img, TRACK_COLS, trackView, memberCard, playlistCard, firstCover };
