# STAGE-ME

내가 부른 노래로 만드는 나만의 음악앱 — https://stage-me.app

카카오로 로그인하고 계정명 · 닉네임 · 장르를 정하면 `stage-me.app/@계정명` 이 나만의 음악앱이 됩니다.
직접 부른 노래를 파일로 올리고(영상을 올리면 음원으로 바꿔 저장), 멜론처럼 플레이리스트를 여러 개 만들어 들을 수 있습니다.

- 설계 · 규칙: [docs/design.md](docs/design.md)
- 서버 Nginx 견본: [docs/nginx.stage-me.conf](docs/nginx.stage-me.conf)

## 기술 스택

stage-q 와 같습니다 — Node.js 20+(ESM) · Express 4 · MySQL 8 (`mysql2`, ORM 없음) · 빌드 없는 정적 화면(ES 모듈) · Docker 단일 컨테이너.
의존성은 `express`, `mysql2` 둘뿐입니다.

## 처음 실행

```bash
npm install
# ffmpeg 도 필요합니다(올린 영상 · wav 를 mp3 로 바꿉니다). 도커 이미지에는 들어 있습니다.
#   Windows: winget install Gyan.FFmpeg   macOS: brew install ffmpeg   Ubuntu: apt install ffmpeg

# 1) DB
mysql -u root -p -e "CREATE DATABASE stageme DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
mysql -u root -p stageme < scripts/01_ddl.sql
mysql -u root -p stageme < scripts/02_dml.sql

# 2) 설정
cp .env.example .env                       # SESSION_SECRET 을 채운다
mkdir -p config/local
cp config.example/db.conf config/local/    # DB 접속 값
cp config.example/kakao.conf config/local/ # 카카오 키(없으면 로그인만 꺼진다)

# 3) 실행
npm run dev        # 개발(파일 변경 감지) — LOG_LEVEL=debug 권장
npm start          # 기본
npm test           # 규칙 단위 테스트(DB 없이)
```

포트는 `--port` 인자 > `PORT` > 3000 순서입니다. 기동 로그에 어디서 정해졌는지 찍힙니다.

### 서비스관리자 지정

카카오로 가입한 뒤 SQL 로만 올립니다.

```sql
UPDATE sm_members SET role = 'ADMIN' WHERE handle = '계정명';
```

## 카카오 개발자 콘솔

1. 스테이지미 전용 앱을 만든다(stage-q 와 따로 — 동의 화면에 앱 이름이 뜬다).
2. [플랫폼 > Web] 사이트 도메인: `https://stage-me.app` (개발 서버 · `http://localhost:3000` 도)
3. [카카오 로그인] 켜기 · Redirect URI: `https://stage-me.app/auth/kakao/callback`
4. [동의항목] — 받을 항목 없음(회원번호만 씁니다). 닉네임 · 사진은 사용자가 직접 정합니다.
5. REST API 키 · JavaScript 키 · Client Secret · 어드민 키를 `config/<APP_ENV>/kakao.conf` 에.

## 배포 (Docker)

```bash
# 서버의 프로젝트 폴더에서
cp .env.example .env            # APP_ENV=prod, CONTAINER_NAME=stage-me, HOST_PORT=3020, PUBLIC_URL=https://stage-me.app
mkdir -p config/prod && cp config.example/*.conf config/prod/   # 값 채우기
docker compose up -d --build
```

- 업로드 파일은 `./data`, 로그는 `./logs` 에 남습니다(컨테이너를 다시 만들어도 유지). **`data/` 는 백업 대상입니다.**
- `.app` 도메인은 HTTPS 로만 열립니다. 첫 배포 전에 Nginx 에 인증서를 붙이세요(`docs/nginx.stage-me.conf`).
- Nginx 의 `client_max_body_size` 를 파일 한도(기본 400MB)보다 크게 둡니다.

## 폴더

```
src/            서버(외부 노출 없음)
  server.js     진입점 — 포트 · 종료 신호 · 기동 로그
  app.js        미들웨어 · 라우터 조립 · 보안 머리글
  routes/       auth · me · tracks · playlists · public · admin · pages(SPA · OG)
  lib/          config · db · auth · visibility(공개 판정) · files · media/convert(ffmpeg 변환) · kakao …
public/         정적 화면
  index.html    SPA 틀(GET / 와 화면 주소)
  js/           app · views · forms · components · player · core · dialog
  admin/        관리자 화면(GET /admin/)
  terms/ privacy/ copyright/
  icons/        로고 · 아이콘
scripts/        01_ddl.sql(구조) · 02_dml.sql(기본 데이터)
config.example/ 모듈별 설정 견본(db · kakao)
data/           업로드 파일(커밋하지 않음)
```
