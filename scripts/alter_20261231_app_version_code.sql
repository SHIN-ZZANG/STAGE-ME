-- 2026-12-31 앱 업데이트 알림 — APK 안의 versionCode 를 저장해 앱이 새 버전인지 견준다(src/lib/apk.js · public/js/install.js)
--   version_code  올릴 때 서버가 APK 에서 읽는다. 이 컬럼을 만들기 전에 올린 줄은 NULL(버전 이름으로 견준다).
-- 컬럼 하나만 더한다 — 기존 데이터에 영향 없음. alter_20261231_app_releases.sql 을 먼저 실행한 DB 에서.
-- 실행: mysql -u <계정> -p <DB이름> < scripts/alter_20261231_app_version_code.sql   (배포 전에 개발 · 운영 DB 둘 다)

ALTER TABLE sm_app_releases
  MODIFY COLUMN version VARCHAR(20) NOT NULL COMMENT '표시용 버전(예: 1.0.1) — APK 안의 versionName 을 서버가 읽는다',
  ADD COLUMN version_code INT UNSIGNED NULL COMMENT 'APK 안의 versionCode — 앱이 업데이트할지 견준다(예전 줄은 NULL)' AFTER version;
