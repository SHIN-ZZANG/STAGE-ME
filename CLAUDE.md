# CLAUDE.md — STAGE-ME

내가 부른 노래로 만드는 나만의 음악앱(stage-me.app). stage-q 와 같은 스택 · 배포 방식. 설계와 결정 사항은 `docs/design.md`.

## 꼭 지킬 것

- **공개 · 비공개 판정은 `src/lib/visibility.js` 만 쓴다.** 곡 · 회원 · 플레이리스트를 읽는 새 쿼리를 만들면 `memberSql` · `trackSql` · `playlistSql` 을 WHERE 에 넣는다. 직접 `is_public = 1` 만 쓰면 정지 · 비공개 계정이 새어 나간다.
- **음원 · 영상 파일은 정적 서빙하지 않는다.** `/api/tracks/:id/play` 가 공개 판정 뒤 서명 주소를 준다.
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

## 실행

```bash
npm run dev    # 개발
npm test       # 규칙 단위 테스트(DB 없이)
```
