-- 2026-12-31 회원의 본인 채널(인스타그램 · 유튜브 · 틱톡 · 사운드클라우드) — src/lib/channels.js
-- 컬럼 하나만 더한다 — 기존 데이터에 영향 없음.
-- **배포(푸시) 전에** 실행한다. 새 코드는 로그인 확인 때 이 컬럼을 읽어서, 없으면 로그인한 사람의 화면이 모두 오류가 난다.
-- 실행: mysql -u <계정> -p <DB이름> < scripts/alter_20261231_member_channels.sql   (개발 · 운영 DB 둘 다)

ALTER TABLE sm_members ADD COLUMN channels VARCHAR(1500) NULL COMMENT '본인 채널 JSON — { instagram: url, youtube: url, … }' AFTER bio;
