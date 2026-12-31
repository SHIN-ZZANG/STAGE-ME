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
  channels            VARCHAR(1500) NULL COMMENT '본인 채널 JSON — { instagram: url, youtube: url, … }',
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
-- source: AUDIO(서버에 올린 음원 — 영상 · wav · flac 은 올릴 때 mp3 로 바꿔 둔다).
--         YOUTUBE · VIDEO 는 예전 곡만 남아 있다(2026-12-31 부터 받지 않음 — alter_20261231_audio_only.sql).
-- 저작권 보고용: work_type(자작곡 · 커버), 커버면 원곡 제목 · 원곡 가수(필수) · 작사 · 작곡(선택).
CREATE TABLE IF NOT EXISTS sm_tracks (
  id              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  owner_id        INT UNSIGNED NOT NULL,
  title           VARCHAR(100) NOT NULL,
  work_type       ENUM('ORIGINAL','COVER') NOT NULL DEFAULT 'COVER' COMMENT '자작곡 · 커버',
  original_title  VARCHAR(100) NULL COMMENT '원곡 제목(커버)',
  original_artist VARCHAR(100) NULL COMMENT '원곡 가수(커버)',
  lyricist        VARCHAR(100) NULL COMMENT '원곡 작사(커버, 선택)',
  composer        VARCHAR(100) NULL COMMENT '원곡 작곡(커버, 선택)',
  description     VARCHAR(1000) NULL,
  source          ENUM('YOUTUBE','AUDIO','VIDEO') NOT NULL,
  youtube_id      CHAR(11)     NULL COMMENT '예전 유튜브 곡만',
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
-- 받은 원본은 data/tmp/<id>.src 에 두고 변환 차례를 기다린다(CONVERTING). 다 바꾸면 data/media 에 음원을 두고 READY.
-- 영상이면 장면 한 장, 음원에 앨범 그림이 들어 있으면 그 그림을 표지 후보(cover_file)로 뽑아 둔다.
-- 확정하지 않은 파일은 정리 배치가 2시간 뒤 지운다.
CREATE TABLE IF NOT EXISTS sm_uploads (
  id           CHAR(32)     NOT NULL,
  member_id    INT UNSIGNED NOT NULL,
  kind         ENUM('AUDIO','VIDEO') NOT NULL COMMENT '받은 원본 — 영상이어도 저장은 음원',
  status       ENUM('CONVERTING','READY','FAILED') NOT NULL DEFAULT 'CONVERTING',
  progress     TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '변환 진행률(%)',
  error        VARCHAR(300) NULL,
  file_name    VARCHAR(64)  NULL COMMENT '바꾼 음원(READY 부터)',
  file_mime    VARCHAR(40)  NULL,
  file_size    BIGINT UNSIGNED NOT NULL COMMENT '변환 전에는 원본 크기 — 저장 공간 한도에 함께 센다',
  duration_sec INT UNSIGNED NULL,
  cover_file   VARCHAR(64)  NULL COMMENT '표지 후보(data/images)',
  created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_uploads_member (member_id),
  KEY ix_uploads_time (created_at),
  KEY ix_uploads_status (status),
  CONSTRAINT fk_uploads_member FOREIGN KEY (member_id) REFERENCES sm_members (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 월별 곡별 재생 수 — 음악저작권 단체에 내는 이용 내역 보고용.
-- 곡이 지워져도 보고는 남아야 해서 FK 를 걸지 않고, 곡 정보(제목 · 원곡 · 작사 · 작곡)를 재생할 때마다 함께 적어 둔다.
-- 재생 1회 = 화면이 일정 시간 들은 뒤 부르는 /api/tracks/:id/played(같은 사람이 30분 안에 다시 들으면 세지 않음).
CREATE TABLE IF NOT EXISTS sm_play_stats (
  ym              DATE         NOT NULL COMMENT '그 달 1일(한국 시각)',
  track_id        INT UNSIGNED NOT NULL,
  plays           INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '회원 재생(전곡)',
  preview_plays   INT UNSIGNED NOT NULL DEFAULT 0 COMMENT '비로그인 미리듣기',
  owner_id        INT UNSIGNED NULL,
  owner_handle    VARCHAR(20)  NULL,
  title           VARCHAR(100) NOT NULL,
  work_type       ENUM('ORIGINAL','COVER') NOT NULL,
  original_title  VARCHAR(100) NULL,
  original_artist VARCHAR(100) NULL,
  lyricist        VARCHAR(100) NULL,
  composer        VARCHAR(100) NULL,
  updated_at      DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (ym, track_id),
  KEY ix_play_stats_track (track_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 안드로이드 앱(APK) 배포 이력 — 관리자 화면 앱 탭(src/lib/apk.js). 파일은 data/app/<이름>.apk, 최근 몇 개만 남기고 정리한다.
CREATE TABLE IF NOT EXISTS sm_app_releases (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT,
  platform       ENUM('ANDROID') NOT NULL DEFAULT 'ANDROID',
  version        VARCHAR(20)  NOT NULL COMMENT '표시용 버전(예: 1.0.1) — APK 안의 versionName 을 서버가 읽는다',
  version_code   INT UNSIGNED NULL COMMENT 'APK 안의 versionCode — 앱이 업데이트할지 견준다(예전 줄은 NULL)',
  note           VARCHAR(200) NULL COMMENT '바뀐 내용 한 줄 — 내려받기 화면에 보인다',
  file_name      VARCHAR(64)  NULL COMMENT 'data/app 아래 파일 이름. 오래돼 정리한 파일은 NULL(이력은 남는다)',
  file_size      BIGINT UNSIGNED NOT NULL,
  sha256         CHAR(64)     NOT NULL COMMENT '파일 지문',
  status         ENUM('LIVE','READY') NOT NULL DEFAULT 'READY' COMMENT 'LIVE = 지금 나가는 파일(하나뿐)',
  download_count INT UNSIGNED NOT NULL DEFAULT 0,
  uploaded_by    INT UNSIGNED NULL,
  uploaded_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  published_at   DATETIME     NULL COMMENT '마지막으로 배포(LIVE)한 시각',
  PRIMARY KEY (id),
  KEY ix_app_releases_status (platform, status),
  CONSTRAINT fk_app_releases_by FOREIGN KEY (uploaded_by) REFERENCES sm_members (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sm_app_release_logs (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT,
  release_id INT UNSIGNED NULL,
  action     ENUM('UPLOAD','PUBLISH','UNPUBLISH','PRUNE','DELETE') NOT NULL,
  detail     VARCHAR(300) NULL COMMENT '버전 등 — 줄이 지워져도 무엇이었는지 남긴다',
  actor_id   INT UNSIGNED NULL,
  created_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_app_release_logs_time (created_at),
  CONSTRAINT fk_app_logs_release FOREIGN KEY (release_id) REFERENCES sm_app_releases (id) ON DELETE SET NULL,
  CONSTRAINT fk_app_logs_actor   FOREIGN KEY (actor_id)   REFERENCES sm_members (id)      ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
