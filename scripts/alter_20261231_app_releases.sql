-- 2026-12-31 안드로이드 앱(APK) 배포 이력 — 관리자 화면 앱 탭(src/lib/apk.js)
--   sm_app_releases     올린 APK 마다 한 줄(버전 · 바뀐 내용 · 지문 · 다운로드 수 · 배포 상태)
--   sm_app_release_logs 올림 · 배포 · 내림 · 정리 · 삭제 기록(누가 · 언제)
-- 새 테이블만 만든다 — 기존 데이터에 영향 없음.
-- 실행: mysql -u <계정> -p <DB이름> < scripts/alter_20261231_app_releases.sql   (배포 전에 개발 · 운영 DB 둘 다)

CREATE TABLE IF NOT EXISTS sm_app_releases (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT,
  platform       ENUM('ANDROID') NOT NULL DEFAULT 'ANDROID',
  version        VARCHAR(20)  NOT NULL COMMENT '표시용 버전(예: 1.0.1) — 앱의 versionName 과 맞춘다',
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
