-- STAGE-ME 스키마 (MySQL 8.0+ / MariaDB 10.5+)
-- 구조는 이 파일 하나로 관리한다. 운영 DB 에 바뀐 점을 반영할 때는 alter_YYYYMMDD_*.sql 을 따로 둔다.
-- 실행: mysql -u root -p <DB이름> < scripts/01_ddl.sql   (DB 는 먼저 만든다 — 운영 stageme · 개발 stageme_dev)
--   CREATE DATABASE stageme DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- 회원. 카카오 로그인만 있다. 첫 로그인은 ONBOARDING 으로 만들고 추가 정보(계정명 · 닉네임 · 장르)를 받으면 ACTIVE.
-- 계정명(handle)은 주소(/@handle)라 바꾸지 않는다. 닉네임은 30일에 한 번 바꾼다.
-- 중복 판정은 *_key 칸의 UNIQUE 가 마지막 방어선이다 — 화면의 중복 확인과 저장 사이에 남이 가져갈 수 있다.
CREATE TABLE IF NOT EXISTS sm_members (
  id                  INT UNSIGNED NOT NULL AUTO_INCREMENT,
  kakao_id            VARCHAR(32)  NOT NULL,
  handle              VARCHAR(20)  NULL COMMENT '계정명 — 소문자로 저장, 주소 /@handle',
  nickname            VARCHAR(12)  NULL COMMENT '화면에 보이는 이름',
  nickname_key        VARCHAR(40)  NULL COMMENT '중복 판정용 — 공백 제거 · 소문자 · NFC',
  bio                 VARCHAR(300) NULL,
  avatar_file         VARCHAR(64)  NULL COMMENT 'data/images 아래 파일 이름',
  is_private          TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '계정 비공개 — 검색 · 프로필 · 곡 · 플레이리스트 모두 남에게 안 보인다',
  role                ENUM('USER','ADMIN') NOT NULL DEFAULT 'USER' COMMENT 'ADMIN 은 SQL 로만 정한다',
  status              ENUM('ONBOARDING','ACTIVE','SUSPENDED') NOT NULL DEFAULT 'ONBOARDING',
  suspend_reason      VARCHAR(300) NULL,
  terms_agreed_at     DATETIME     NULL,
  nickname_changed_at DATETIME     NULL,
  created_at          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  activated_at        DATETIME     NULL,
  last_login_at       DATETIME     NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_members_kakao (kakao_id),
  UNIQUE KEY uk_members_handle (handle),
  UNIQUE KEY uk_members_nickname (nickname_key),
  KEY ix_members_status (status, is_private)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 장르. 관리자 화면에서 관리한다. 회원은 최대 5개.
CREATE TABLE IF NOT EXISTS sm_genres (
  id         SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name       VARCHAR(30) NOT NULL,
  sort_order SMALLINT    NOT NULL DEFAULT 0,
  is_active  TINYINT(1)  NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  UNIQUE KEY uk_genres_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sm_member_genres (
  member_id INT UNSIGNED      NOT NULL,
  genre_id  SMALLINT UNSIGNED NOT NULL,
  PRIMARY KEY (member_id, genre_id),
  KEY ix_member_genres_genre (genre_id),
  CONSTRAINT fk_mg_member FOREIGN KEY (member_id) REFERENCES sm_members (id) ON DELETE CASCADE,
  CONSTRAINT fk_mg_genre  FOREIGN KEY (genre_id)  REFERENCES sm_genres (id)  ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 곡. 공개 여부는 곡마다다(플레이리스트 공개와 별개). 남의 플레이리스트에는 공개 곡만 담긴다.
-- source: YOUTUBE(영상 ID 만 저장, 공식 플레이어로 재생) · AUDIO · VIDEO(서버에 올린 파일)
CREATE TABLE IF NOT EXISTS sm_tracks (
  id              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  owner_id        INT UNSIGNED NOT NULL,
  title           VARCHAR(100) NOT NULL,
  original_artist VARCHAR(100) NULL COMMENT '원곡 가수',
  description     VARCHAR(1000) NULL,
  source          ENUM('YOUTUBE','AUDIO','VIDEO') NOT NULL,
  youtube_id      CHAR(11)     NULL,
  file_name       VARCHAR(64)  NULL COMMENT 'data/media 아래 파일 이름 — 정적 서빙하지 않는다',
  file_mime       VARCHAR(40)  NULL,
  file_size       BIGINT UNSIGNED NOT NULL DEFAULT 0,
  duration_sec    INT UNSIGNED NULL,
  cover_file      VARCHAR(64)  NULL COMMENT 'data/images 아래 파일 이름',
  genre_id        SMALLINT UNSIGNED NULL,
  is_public       TINYINT(1)   NOT NULL DEFAULT 1,
  is_hidden       TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '운영자가 가림(신고 처리) — 주인에게만 가림 표시로 보인다',
  hidden_reason   VARCHAR(300) NULL,
  like_count      INT UNSIGNED NOT NULL DEFAULT 0,
  play_count      INT UNSIGNED NOT NULL DEFAULT 0,
  created_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_tracks_owner (owner_id, created_at),
  KEY ix_tracks_public (is_public, is_hidden, created_at),
  KEY ix_tracks_genre (genre_id),
  CONSTRAINT fk_tracks_owner FOREIGN KEY (owner_id) REFERENCES sm_members (id) ON DELETE CASCADE,
  CONSTRAINT fk_tracks_genre FOREIGN KEY (genre_id) REFERENCES sm_genres (id)  ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 플레이리스트. 공개 여부는 목록이 보이는지만 정한다 — 안의 곡이 보이는지는 곡이 정한다.
CREATE TABLE IF NOT EXISTS sm_playlists (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  owner_id    INT UNSIGNED NOT NULL,
  title       VARCHAR(60)  NOT NULL,
  description VARCHAR(500) NULL,
  cover_file  VARCHAR(64)  NULL,
  is_public   TINYINT(1)   NOT NULL DEFAULT 1,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_playlists_owner (owner_id, created_at),
  KEY ix_playlists_public (is_public, updated_at),
  CONSTRAINT fk_playlists_owner FOREIGN KEY (owner_id) REFERENCES sm_members (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 플레이리스트에 담긴 곡(N:M). 곡을 지우면 담긴 줄도 지워진다.
CREATE TABLE IF NOT EXISTS sm_playlist_tracks (
  playlist_id INT UNSIGNED NOT NULL,
  track_id    INT UNSIGNED NOT NULL,
  position    INT UNSIGNED NOT NULL,
  added_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (playlist_id, track_id),
  KEY ix_pt_order (playlist_id, position),
  KEY ix_pt_track (track_id),
  CONSTRAINT fk_pt_playlist FOREIGN KEY (playlist_id) REFERENCES sm_playlists (id) ON DELETE CASCADE,
  CONSTRAINT fk_pt_track    FOREIGN KEY (track_id)    REFERENCES sm_tracks (id)    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 곡 좋아요. sm_tracks.like_count 는 같은 트랜잭션에서 맞춘다.
CREATE TABLE IF NOT EXISTS sm_track_likes (
  member_id  INT UNSIGNED NOT NULL,
  track_id   INT UNSIGNED NOT NULL,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (member_id, track_id),
  KEY ix_likes_track (track_id),
  KEY ix_likes_member_time (member_id, created_at),
  CONSTRAINT fk_likes_member FOREIGN KEY (member_id) REFERENCES sm_members (id) ON DELETE CASCADE,
  CONSTRAINT fk_likes_track  FOREIGN KEY (track_id)  REFERENCES sm_tracks (id)  ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 팔로우.
CREATE TABLE IF NOT EXISTS sm_follows (
  follower_id INT UNSIGNED NOT NULL,
  followee_id INT UNSIGNED NOT NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (follower_id, followee_id),
  KEY ix_follows_followee (followee_id),
  CONSTRAINT fk_follows_follower FOREIGN KEY (follower_id) REFERENCES sm_members (id) ON DELETE CASCADE,
  CONSTRAINT fk_follows_followee FOREIGN KEY (followee_id) REFERENCES sm_members (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 신고(저작권 · 부적절 · 스팸). 비로그인도 저작권 신고는 낸다(권리자가 회원이 아닐 수 있다).
CREATE TABLE IF NOT EXISTS sm_reports (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  reporter_id INT UNSIGNED NULL,
  target_type ENUM('TRACK','PLAYLIST','MEMBER') NOT NULL,
  target_id   INT UNSIGNED NOT NULL,
  reason      ENUM('COPYRIGHT','ABUSE','SPAM','ETC') NOT NULL,
  detail      VARCHAR(2000) NULL,
  contact     VARCHAR(200)  NULL COMMENT '신고자 연락처(저작권 신고)',
  status      ENUM('OPEN','DONE','REJECTED') NOT NULL DEFAULT 'OPEN',
  admin_note  VARCHAR(500)  NULL,
  handled_by  INT UNSIGNED  NULL,
  handled_at  DATETIME      NULL,
  created_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_reports_status (status, created_at),
  KEY ix_reports_target (target_type, target_id),
  CONSTRAINT fk_reports_reporter FOREIGN KEY (reporter_id) REFERENCES sm_members (id) ON DELETE SET NULL,
  CONSTRAINT fk_reports_handler  FOREIGN KEY (handled_by)  REFERENCES sm_members (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 업로드 대기 파일 — 파일을 먼저 올리고(POST /api/uploads) 곡 정보와 함께 확정한다(POST /api/tracks).
-- 확정하지 않은 파일은 정리 배치가 2시간 뒤 지운다.
CREATE TABLE IF NOT EXISTS sm_uploads (
  id         CHAR(32)     NOT NULL,
  member_id  INT UNSIGNED NOT NULL,
  kind       ENUM('AUDIO','VIDEO') NOT NULL,
  file_name  VARCHAR(64)  NOT NULL,
  file_mime  VARCHAR(40)  NOT NULL,
  file_size  BIGINT UNSIGNED NOT NULL,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_uploads_member (member_id),
  KEY ix_uploads_time (created_at),
  CONSTRAINT fk_uploads_member FOREIGN KEY (member_id) REFERENCES sm_members (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
