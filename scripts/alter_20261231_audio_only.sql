-- 2026-12-31 음원 전용 전환 + 저작권 보고 준비
--   1) 곡: 자작곡 · 커버, 원곡 제목 · 작사 · 작곡
--   2) 업로드: 변환 상태(영상 · wav · flac → mp3)와 표지 후보
--   3) 월별 곡별 재생 수(sm_play_stats)
--   4) 유튜브 링크 곡은 더 이상 재생하지 않는다 — 주인에게만 가림 표시로 남긴다
-- 예전 영상 곡(source = 'VIDEO')은 서버가 켜질 때 스스로 음원으로 바꾼다(src/lib/jobs.js). SQL 로 할 일은 없다.
-- 실행: mysql -u <계정> -p <DB이름> < scripts/alter_20261231_audio_only.sql   (배포 전에 한 번)

ALTER TABLE sm_tracks
  ADD COLUMN work_type ENUM('ORIGINAL','COVER') NOT NULL DEFAULT 'COVER' COMMENT '자작곡 · 커버' AFTER title,
  ADD COLUMN original_title VARCHAR(100) NULL COMMENT '원곡 제목(커버)' AFTER work_type,
  MODIFY COLUMN original_artist VARCHAR(100) NULL COMMENT '원곡 가수(커버)' AFTER original_title,
  ADD COLUMN lyricist VARCHAR(100) NULL COMMENT '원곡 작사(커버, 선택)' AFTER original_artist,
  ADD COLUMN composer VARCHAR(100) NULL COMMENT '원곡 작곡(커버, 선택)' AFTER lyricist,
  MODIFY COLUMN youtube_id CHAR(11) NULL COMMENT '예전 유튜브 곡만';

-- 확정하지 않은 업로드는 버린다(새 칸 없이 올라온 것들 — 많아야 2시간 치)
DELETE FROM sm_uploads;
ALTER TABLE sm_uploads
  MODIFY COLUMN kind ENUM('AUDIO','VIDEO') NOT NULL COMMENT '받은 원본 — 영상이어도 저장은 음원',
  ADD COLUMN status ENUM('CONVERTING','READY','FAILED') NOT NULL DEFAULT 'CONVERTING' AFTER kind,
  ADD COLUMN progress TINYINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '변환 진행률(%)' AFTER status,
  ADD COLUMN error VARCHAR(300) NULL AFTER progress,
  MODIFY COLUMN file_name VARCHAR(64) NULL COMMENT '바꾼 음원(READY 부터)',
  MODIFY COLUMN file_mime VARCHAR(40) NULL,
  MODIFY COLUMN file_size BIGINT UNSIGNED NOT NULL COMMENT '변환 전에는 원본 크기 — 저장 공간 한도에 함께 센다',
  ADD COLUMN duration_sec INT UNSIGNED NULL AFTER file_size,
  ADD COLUMN cover_file VARCHAR(64) NULL COMMENT '표지 후보(data/images)' AFTER duration_sec,
  ADD KEY ix_uploads_status (status);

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

UPDATE sm_tracks
   SET is_hidden = 1,
       hidden_reason = '유튜브 링크 곡은 더 이상 재생하지 않습니다. 영상 파일을 올리면 음원으로 바꿔 드려요.'
 WHERE source = 'YOUTUBE' AND is_hidden = 0;
