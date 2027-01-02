# STAGE-ME 설계

> 내가 부른 노래로 만드는 나만의 음악앱. 도메인 **stage-me.app**. stage-q 와 한 브랜드로 묶는 형제 서비스(계정 · DB 는 따로).

## 1. 결정 사항 (2026-12-30)

| 항목 | 결정 |
|---|---|
| 로그인 | 카카오 간편로그인만. 모바일은 카카오톡 앱(JS SDK), 그 밖은 카카오계정 웹 |
| 첫 로그인 | 추가 정보 입력 — 계정명 · 닉네임(둘 다 중복 금지) · 프로필 사진(선택) · 장르(1~5개) · 소개(선택) · 약관 동의 |
| 계정명 | 영문 소문자 · 숫자 · `_`, 영문 시작, 3~20자. **바꿀 수 없다.** 주소 `stage-me.app/@계정명` |
| 닉네임 | 한글 · 영문 · 숫자 · 공백 · `_` · `.`, 2~12자. 중복 판정은 공백 제거 · 소문자. 30일에 한 번 변경 |
| 곡 올리기 | **음원만**(2026-12-31). 영상(mp4 · mov · webm …) · wav · flac 을 올리면 서버가 mp3 로 바꾼다. mp3 · m4a(AAC)는 그대로. **유튜브 링크는 받지 않는다**(약관상 서버가 내려받을 수 없고, 남의 영상이 섞인다) |
| 저작권 | 지금(무료 · 소규모)은 **신고되면 바로 내리기**로 운영 — 새 신고는 디스코드로 알리고(`REPORT_WEBHOOK_URL`), 저작권 신고로 가린 곡이 3곡 이상인 회원은 관리자 화면에 "정지 검토"로 표시(약관에 정지 근거). 사용자에게 권리 확인 체크는 받지 않는다(부담). 곡마다 자작곡 · 커버를 받고 원곡 제목 · 가수 · 작사 · 작곡은 선택 칸(원곡 정보를 비운 커버는 관리자 보고 화면에 수로 보인다)으로 받고, 월별 곡별 재생 수를 쌓아 관리자 화면에서 CSV 로 낸다 — 사용자가 늘면 저작권 단체(KOMCA · KOSCAP)와 계약할 때 그대로 보고 자료. 반주(MR)는 단체 계약으로 해결되지 않는다 — 커지면 반주 업체 제휴 |
| 안드로이드 앱 | Capacitor(화면 = 웹) + Media3 재생 서비스(소리) + 홈 화면 위젯(멜론처럼 4 × 2 · 4 × 1 — 표지 · 제목 · 진행 막대 · ⏮ ⏯ ⏭, 바탕은 표지 대표색). 앱 id `app.stageme`. 플레이스토어 대신 APK 직접 배포(`/download/`) — 관리자 화면 앱 탭에서 올리고 · 배포 · 내리기, 이력 · 다운로드 수는 DB(`sm_app_releases`). `mobile/README.md` |
| 가입 나이 | 만 14세 이상만(첫 로그인 추가 정보에서 확인) — 미만은 보호자 동의가 필요하다 |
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
- 이미지(프로필 · 표지)는 `data/images/` → `/img/` 로 바로 나간다(무작위 이름)

## 4. 업로드

1. `POST /api/uploads` — 파일을 고르는 즉시 올린다. 본문은 파일 바이트 그대로(스트림). 받는 도중 한도를 넘으면 끊는다. 앞 바이트로 음원 · 영상처럼 생겼는지만 거르고(`src/lib/filetype.js`) `data/tmp/<id>.src` 에 둔 뒤 변환 차례에 올린다(`CONVERTING`)
2. 변환(`src/lib/convert.js` → `media.js`) — ffprobe 로 소리가 있는지 · 길이(30분 한도)를 보고, 영상 · wav · flac 은 ffmpeg 로 mp3(192k), mp3 · m4a 는 그대로. 메타데이터(아이폰 영상의 GPS 위치 등)는 지운다. 영상 장면 · 앨범 그림을 표지 후보로 뽑는다. 한 번에 1개(`CONVERT_CONCURRENCY`), 진행률은 DB 에 → `READY` · `FAILED`
3. `GET /api/uploads/:id` — 화면이 곡 정보를 쓰는 동안 1초마다 본다. 덜 끝났는데 올리기를 누르면 끝나는 대로 이어서 등록한다
4. `POST /api/tracks` — 곡 정보 + 저작권 정보 + `uploadId`(READY)로 확정. 확정 안 한 업로드는 2시간 뒤 정리 배치가 지운다. 다른 파일로 바꾸면 `DELETE /api/uploads/:id`(하던 변환도 멈춘다)
- 한도: 파일 400MB · 곡 30분 · 1인 2GB(`.env`). 저장 공간은 바꾼 음원 크기만 센다
- 서버가 켜질 때: 변환 중이던 업로드를 다시 세우고, 예전 영상 곡(`source = 'VIDEO'`)을 음원으로 옮기고, 길이를 모르는 곡은 길이를 채운다(`jobs.js`)
- 도커 이미지에 ffmpeg 가 들어 있다. 로컬은 ffmpeg 를 설치하거나 `FFMPEG_PATH` · `FFPROBE_PATH` 를 정한다. 없으면 기동 로그에 `[ERROR]` 가 남는다
- 이미지는 화면이 canvas 로 정사각형 JPEG(512~800px)로 줄여 보낸다. 서버 한도 3MB

## 5. 화면 주소

| 주소 | 화면 |
|---|---|
| `/` | 홈 — 장르 필터 · 인기 곡 · 새 곡 · 새 뮤지션 |
| `/search?q=&type=` | 검색 — 사람(닉네임 · 계정명) · 플레이리스트 · 곡 |
| `/@계정명` | 프로필 = 그 사람의 음악앱(플레이리스트 · 곡 · 팔로우 · 본인 채널). 채널은 인스타그램 · 유튜브 · 틱톡 · 사운드클라우드의 프로필 주소만 받는다(`src/lib/channels.js`) |
| `/playlist/:id` · `/track/:id` | 상세(공유 주소 — 서버가 OG 태그를 채운다) |
| `/invite` | 없앤 초대 안내 화면 — 이미 보낸 링크를 위해 홈으로 보낸다. 초대 버튼(홈 · 빈 검색 결과)은 공유 창(`public/js/share.js` — 카카오톡 · 인스타그램 · 문자 · 복사 · 다른 앱, stage-q 방식)으로 문구와 홈 주소를 보낸다. 인스타그램은 문구를 복사하고 DM 화면을 열어 준다. 카카오톡은 `KAKAO_JS_KEY` 와 카카오 콘솔의 웹 도메인 등록이 필요하다. 초대 기록은 남기지 않는다 |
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
| `POST /api/uploads` · `GET/DELETE /api/uploads/:id` · `POST /api/tracks` | 곡 올리기(변환 상태 확인) |
| `GET/PATCH/DELETE /api/tracks/:id` · `POST/DELETE /api/tracks/:id/cover` | 곡 |
| `POST /api/tracks/:id/play` · `/played` · `POST/DELETE /like` | 재생 · 재생 수(월별 보고 포함) · 좋아요 |
| `POST /api/playlists` · `GET/PATCH/DELETE /api/playlists/:id` | 플레이리스트 |
| `POST /api/playlists/:id/tracks` · `DELETE …/tracks/:trackId` · `PUT …/order` · `…/cover` | 담기 · 빼기 · 순서 · 표지 |
| `GET /api/home` · `/api/genres` · `/api/members/:handle` · `/api/search` | 둘러보기 |
| `POST/DELETE /api/members/:handle/follow` · `POST /api/reports` | 팔로우 · 신고 |
| `/admin/api/*` | 현황 · 신고 · 곡 가리기/삭제 · 회원 정지 · 장르 · 재생 보고(`plays` · `plays.csv?month=YYYY-MM`) |

- 응답 모양: `{ success, data, error }`. API 는 `Cache-Control: no-store`
- 쓰기 API 는 머리글 `X-SM: 1` 필수(CSRF) — 화면의 `api()` 가 붙인다

## 7. 테이블

`sm_members` · `sm_genres` · `sm_member_genres` · `sm_tracks` · `sm_playlists` · `sm_playlist_tracks` · `sm_track_likes` · `sm_follows` · `sm_reports` · `sm_uploads` — 구조는 `scripts/01_ddl.sql`.

## 8. 2차 후보

- 인기 차트(주간 · 장르별), 알림(팔로우 · 좋아요)
- ffmpeg 로 미리듣기 파일 · 음량 맞춤 · 형식 변환(webm · ogg 수용)
- 계정명 변경(옛 주소 넘겨주기 포함), 탈퇴한 계정명 재사용 유예
- 아이폰 앱(지금은 "제작 중" — 홈 화면 웹앱(PWA)은 2026-12-31 에 없애고 안드로이드 APK 로 바꿨다)
