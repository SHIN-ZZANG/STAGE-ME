# CLAUDE.md — STAGE-ME

내가 부른 노래로 만드는 나만의 음악앱(stage-me.app). stage-q 와 같은 스택 · 배포 방식. 설계와 결정 사항은 `docs/design.md`.

## 꼭 지킬 것

- **공개 · 비공개 판정은 `src/lib/visibility.js` 만 쓴다.** 곡 · 회원 · 플레이리스트를 읽는 새 쿼리를 만들면 `memberSql` · `trackSql` · `playlistSql` 을 WHERE 에 넣는다. 직접 `is_public = 1` 만 쓰면 정지 · 비공개 계정이 새어 나간다.
- **음원 파일은 정적 서빙하지 않는다.** `/api/tracks/:id/play` 가 공개 판정 뒤 서명 주소를 준다.
- **곡은 음원만 받는다.** 영상 · wav · flac 은 서버가 mp3 로 바꾼다(`src/lib/convert.js` → `media.js`, ffmpeg). **유튜브 링크는 받지 않는다**(약관상 서버가 내려받을 수 없다 — 예전 유튜브 곡은 가림 처리). 플레이어는 `<audio>` 하나뿐이다.
- 곡마다 자작곡 · 커버(`work_type`)와 원곡 정보를 받는다 — 검사는 `validate.workInfo` 하나. 재생 수를 세는 곳(`/played`)은 월별 보고(`sm_play_stats`)도 함께 올린다. 저작권 단체 이용 내역 보고에 쓰이니 빼지 않는다. 새 신고는 `src/lib/notify.js` 가 디스코드로 알리고, 반복 침해 기준은 `src/lib/strikes.js` 하나.
- 계정명은 바꾸지 않는다(주소). 닉네임 · 계정명 중복은 DB UNIQUE(`uk_members_handle` · `uk_members_nickname`)가 마지막 방어선 — `ER_DUP_ENTRY` 를 409 로 바꾼다.
- 쓰기 API 는 `X-SM: 1` 머리글을 요구한다(CSRF). 화면은 `public/js/core.js` 의 `api()` · `upload()` 를 쓴다.
- 화면에서 사용자 값은 `html\`\`` 태그로만 넣는다(자동 이스케이프). `innerHTML` 에 문자열을 직접 넣지 않는다.
- 사진(프로필 · 곡 표지 · 플레이리스트 표지)은 고른 뒤 바로 올리지 않고 `public/js/cropper.js` 의 `cropImage()` 자르기 창을 지난다(드래그 · 확대로 보일 부분을 고른다). 프로필은 `shape: 'circle'`. 취소하면 `null`.
- `alert` · `confirm` · `prompt` 를 쓰지 않는다 — `window.dlg.alert` · `dlg.confirm`.
- CSP 가 인라인 스크립트(`onclick=""`)를 막는다 — 이벤트는 addEventListener 로.
- 서버 코드는 `console` 대신 `src/logger.js`. catch 에서 오류를 삼키지 않는다.
- SQL 은 `scripts/01_ddl.sql` 하나로 관리한다. 운영 DB 변경은 `scripts/alter_YYYYMMDD_*.sql` 을 따로 둔다.
- `public/icons/` 는 로고 담당 세션이 관리한다(파일 이름은 고정).
- PWA — `public/sw.js`(서비스 워커) · `public/offline.html` · `public/js/install.js`(설치 버튼 · 아이폰 안내) · `manifest.webmanifest`. 서비스 워커는 **화면 · JS · CSS 를 언제나 네트워크 먼저** 받고 캐시는 오프라인일 때만 쓴다(캐시 먼저로 바꾸면 배포한 새 화면이 안 보인다). `/api` · `/media` · `/auth` 는 손대지 않는다. 미리 받는 목록(`SHELL`)을 바꾸면 `sw.js` 의 `VERSION` 을 올린다. `public/screenshots/` 는 설치 창 스크린샷(예시 데이터로 찍은 것). 앱으로 열 때의 로고 + 로딩 화면은 `public/js/splash.js`(stage-q 방식) — 앱(standalone)으로 연 첫 화면에서만, `app.js` 가 첫 화면을 그린 뒤 `window.smSplashDone()` 으로 걷는다(최소 1.2초 · 최대 6초).
- 화면 테마는 기기 설정 따르기(기본) · 밝게 · 어둡게(차콜). `public/js/theme.js` 가 `<html data-theme>` 를 정하고 `app.css` 맨 위 변수만 바뀐다 — **CSS 에 색을 직접 적지 말고 변수를 쓴다.** 흰 바탕 위 강조 글자는 `--accent-text` · `--pink-text` · `--lilac-text`(로고 색 그대로는 너무 옅다). 로고는 `.only-light`(logo.png) · `.only-dark`(logo-dark.png) 두 장을 함께 둔다. **로고에 SVG 를 쓰지 않는다** — 휴대폰 브라우저의 강제 다크가 어두운 테마에서도 SVG 글자 색을 하얗게 뒤집는다(stage-q 도 PNG). 새 HTML 페이지는 `<head>` 에서 CSS 보다 먼저 `/js/theme.js` 를 싣는다.
- 화면 디자인은 멜론처럼 표지 · 차트 중심이다 — 흰 바탕에 포인트색 하나(`--btn` · `--accent-text`), 글꼴은 본문 고딕 하나. PC 는 위쪽 메뉴(`#top-nav`), 휴대폰은 아래 메뉴. 색종이 · 카세트 그림 · 둥근 글꼴 · 굵은 검정 테두리 같은 장식을 쓰지 않는다(유치하다고 거부된 방향). 그라데이션은 사진 위 글자를 읽히게 하는 어둠막에만. 표지 없는 곡은 `cover(url, size, cls, id, title)` 가 id 로 고른 단색 바탕에 제목(작은 칸은 첫 글자)을 보인다. 홈은 곡이 5개보다 적으면 차트 · 장르를 감춘다(`FEW`).

## 실행

```bash
npm run dev    # 개발
npm test       # 규칙 단위 테스트(DB 없이)
```
