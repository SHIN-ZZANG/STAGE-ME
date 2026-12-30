# STAGE-ME 설계

> 내가 부른 노래로 만드는 나만의 음악앱. 도메인 **stage-me.app**. stage-q 와 한 브랜드로 묶는 형제 서비스(계정 · DB 는 따로).

## 1. 결정 사항 (2026-12-30)

| 항목 | 결정 |
|---|---|
| 로그인 | 카카오 간편로그인만. 모바일은 카카오톡 앱(JS SDK), 그 밖은 카카오계정 웹 |
| 첫 로그인 | 추가 정보 입력 — 계정명 · 닉네임(둘 다 중복 금지) · 프로필 사진(선택) · 장르(1~5개) · 소개(선택) · 약관 동의 |
| 계정명 | 영문 소문자 · 숫자 · `_`, 영문 시작, 3~20자. **바꿀 수 없다.** 주소 `stage-me.app/@계정명` |
| 닉네임 | 한글 · 영문 · 숫자 · 공백 · `_` · `.`, 2~12자. 중복 판정은 공백 제거 · 소문자. 30일에 한 번 변경 |
| 곡 올리기 | 유튜브 링크(영상 ID 만 저장, 공식 플레이어로 재생) · 음원 파일(mp3 · m4a · wav) · 영상 파일(mp4 · mov) |
| 플레이리스트 | 여러 개. 곡과 N:M — 한 곡을 여러 플레이리스트에, **남의 공개 곡도 담는다** |
| 공개 범위 | 계정 · 플레이리스트 · **곡마다** 따로. 판정은 `src/lib/visibility.js` 한 곳 |
| 비로그인 | 둘러보기 · 검색 가능, 재생은 30초 미리듣기(플레이어가 멈춤) |
| 1차 범위 | 좋아요 · 팔로우 · 관리자 화면(신고 · 곡 가리기 · 회원 정지 · 장르) · 약관 · 저작권 신고. 인기 차트는 2차 |

## 2. 공개 · 비공개 규칙 (가장 중요)

`src/lib/visibility.js` 가 SQL 조각을 만들고 **모든 조회가 이것을 쓴다** — 검색 · 홈 · 프로필 · 플레이리스트 상세 · 곡 상세 · 재생 주소 발급 · 좋아요 · 담기 · 공유 미리보기(OG).

- **회원이 보인다** = `status = 'ACTIVE'` 이고 (공개 계정 또는 본인)
- **곡이 보인다(재생된다)** = 주인이 보이고, 운영자가 가리지 않았고(`is_hidden = 0`), (공개 곡 또는 본인 곡)
- **플레이리스트가 보인다** = 주인이 보이고, (공개 또는 본인). 안의 곡은 곡 규칙을 따로 따른다
- 남의 곡이 비공개 · 가림 · 주인 정지/비공개가 되면 → 담아 간 플레이리스트에서 **주인에게만** "재생할 수 없는 곡" 자리로 보인다(제목은 감춘다). 곡을 지우면 담긴 줄도 지워진다(FK CASCADE)
- 비공개 · 정지 · 없는 계정은 모두 같은 404 — 있는지조차 드러내지 않는다
- 검색은 본인 것이라도 비공개는 나오지 않는다

## 3. 미디어 보호

- 음원 · 영상 파일은 `data/media/` 에 무작위 이름으로 두고 **정적 서빙하지 않는다**
- 재생할 때마다 `POST /api/tracks/:id/play` 가 공개 판정을 다시 하고 **서명된 주소**(`/media/<토큰>`, 회원 6시간 · 비로그인 10분)를 준다
- 비로그인 미리듣기는 플레이어가 30초에 멈추는 **안내 장치**다. 개발자 도구로 주소를 찾으면 전체를 받을 수 있다. 완전히 막으려면 ffmpeg 로 미리듣기 파일을 따로 만들어야 한다(2차)
- 유튜브는 로고를 눌러 유튜브로 가면 전체를 들을 수 있다(약관상 막을 수 없음)
- 이미지(프로필 · 표지)는 `data/images/` → `/img/` 로 바로 나간다(무작위 이름)

## 4. 업로드

1. `POST /api/uploads?kind=AUDIO|VIDEO` — 본문은 파일 바이트 그대로(스트림). 받는 도중 한도를 넘으면 끊는다. 형식은 **앞 바이트**로 판정(`src/lib/filetype.js`)
2. `POST /api/tracks` — 곡 정보 + `uploadId` 로 확정. 확정 안 한 업로드는 2시간 뒤 정리 배치가 지운다
- 한도: 음원 30MB · 영상 300MB · 1인 2GB(`.env`). 유튜브 곡은 공간을 쓰지 않는다
- 변환(ffmpeg)이 없어 브라우저가 바로 재생하는 형식만 받는다. 길이는 브라우저가 읽어 함께 보낸다
- 이미지는 화면이 canvas 로 정사각형 JPEG(512~800px)로 줄여 보낸다. 서버 한도 3MB

## 5. 화면 주소

| 주소 | 화면 |
|---|---|
| `/` | 홈 — 장르 필터 · 인기 곡 · 새 곡 · 새 크리에이터 |
| `/search?q=&type=` | 검색 — 사람(닉네임 · 계정명) · 플레이리스트 · 곡 |
| `/@계정명` | 프로필 = 그 사람의 음악앱(플레이리스트 · 곡 · 팔로우) |
| `/playlist/:id` · `/track/:id` | 상세(공유 주소 — 서버가 OG 태그를 채운다) |
| `/library` | 보관함 — 내 플레이리스트 · 내 곡(저장 공간) · 좋아요 · 팔로잉 |
| `/upload` · `/settings` · `/onboarding` · `/login` | 입력 화면 |
| `/admin/` | 관리자(role = ADMIN, SQL 로만 지정) |
| `/terms/` · `/privacy/` · `/copyright/` | 약관 · 개인정보처리방침 · 저작권 신고(비로그인 가능) |

화면은 SPA(`public/index.html` + `public/js/*.js`, 빌드 없음 ES 모듈) — 페이지를 옮겨도 아래 플레이어가 끊기지 않는다.

## 6. API 요약

| 메서드 · 주소 | 설명 |
|---|---|
| `GET /auth/kakao` · `/auth/kakao/prepare` · `/auth/kakao/callback` | 카카오 로그인 |
| `POST /api/auth/logout` · `GET /api/me` | 로그아웃 · 내 정보 · 설정 값 |
| `GET /api/check/handle?value=` · `/api/check/nickname?value=` | 실시간 중복 확인 |
| `POST /api/onboarding` | 추가 정보 저장 → ACTIVE |
| `PATCH /api/me` · `DELETE /api/me` | 내 정보 수정 · 탈퇴 |
| `POST/DELETE /api/me/avatar` | 프로필 사진 |
| `GET /api/me/tracks` · `/playlists` · `/likes` · `/following` | 보관함 |
| `POST /api/uploads` · `POST /api/youtube/check` · `POST /api/tracks` | 곡 올리기 |
| `GET/PATCH/DELETE /api/tracks/:id` · `POST/DELETE /api/tracks/:id/cover` | 곡 |
| `POST /api/tracks/:id/play` · `/played` · `/duration` · `POST/DELETE /like` | 재생 · 재생 수 · 좋아요 |
| `POST /api/playlists` · `GET/PATCH/DELETE /api/playlists/:id` | 플레이리스트 |
| `POST /api/playlists/:id/tracks` · `DELETE …/tracks/:trackId` · `PUT …/order` · `…/cover` | 담기 · 빼기 · 순서 · 표지 |
| `GET /api/home` · `/api/genres` · `/api/members/:handle` · `/api/search` | 둘러보기 |
| `POST/DELETE /api/members/:handle/follow` · `POST /api/reports` | 팔로우 · 신고 |
| `/admin/api/*` | 현황 · 신고 · 곡 가리기/삭제 · 회원 정지 · 장르 |

- 응답 모양: `{ success, data, error }`. API 는 `Cache-Control: no-store`
- 쓰기 API 는 머리글 `X-SM: 1` 필수(CSRF) — 화면의 `api()` 가 붙인다

## 7. 테이블

`sm_members` · `sm_genres` · `sm_member_genres` · `sm_tracks` · `sm_playlists` · `sm_playlist_tracks` · `sm_track_likes` · `sm_follows` · `sm_reports` · `sm_uploads` — 구조는 `scripts/01_ddl.sql`.

## 8. 2차 후보

- 인기 차트(주간 · 장르별), 알림(팔로우 · 좋아요)
- ffmpeg 로 미리듣기 파일 · 음량 맞춤 · 형식 변환(webm · ogg 수용)
- 계정명 변경(옛 주소 넘겨주기 포함), 탈퇴한 계정명 재사용 유예
- PWA 설치 · 백그라운드 재생 안내, 앱(iOS/Android)
