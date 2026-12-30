-- STAGE-ME 기본 데이터
-- 실행: mysql -u root -p <DB이름> < scripts/02_dml.sql   (여러 번 실행해도 같은 결과)

INSERT INTO sm_genres (name, sort_order) VALUES
  ('발라드', 10), ('댄스', 20), ('R&B · 소울', 30), ('힙합', 40), ('인디', 50),
  ('록 · 밴드', 60), ('어쿠스틱', 70), ('포크', 80), ('트로트', 90), ('OST', 100),
  ('뮤지컬', 110), ('재즈', 120), ('클래식', 130), ('동요', 140), ('J-POP', 150),
  ('POP', 160), ('CCM', 170), ('국악', 180), ('아카펠라', 190), ('기타', 999)
ON DUPLICATE KEY UPDATE sort_order = VALUES(sort_order);

-- 서비스관리자는 SQL 로만 정한다. 카카오로 가입한 뒤 계정명으로 찾아 올린다.
-- UPDATE sm_members SET role = 'ADMIN' WHERE handle = '계정명';
