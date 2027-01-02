# CLAUDE.md — STAGE-ME

내가 부른 노래로 만드는 나만의 음악앱(stage-me.app). stage-q 와 같은 스택 · 배포 방식. 설계와 결정 사항은 `docs/design.md`.

## 꼭 지킬 것

- **공개 · 비공개 판정은 `src/lib/visibility.js` 만 쓴다.** 곡 · 회원 · 플레이리스트를 읽는 새 쿼리를 만들면 `memberSql` · `trackSql` · `playlistSql` 을 WHERE 에 넣는다. 직접 `is_public = 1` 만 쓰면 정지 · 비공개 계정이 새어 나간다.
- **음원 파일은 정적 서빙하지 않는다.** `/api/tracks/:id/play` 가 공개 판정 뒤 서명 주소를 준다.
- **곡은 음원만 받는다.** 영상 · wav · flac 은 서버가 mp3 로 바꾼다(`src/lib/convert.js` → `media.js`, ffmpeg). **유튜브 링크는 받지 않는다**(약관상 서버가 내려받을 수 없다 — 예전 유튜브 곡은 가림 처리). 플레이어는 `<audio>` 하나뿐이다.
- 곡마다 자작곡 · 커버(`work_type`)를 꼭 받고 원곡 제목 · 가수는 선택(2027-01-02 결정 — 비면 관리자 보고의 "원곡 없는 커버"로 잡힌다) — 검사는 `validate.workInfo` 하나. 곡 올리기의 필수는 음원 · 곡 제목 · 커버/자작곡 · 장르 · 담을 플레이리스트(하나도 없으면 `playlistId: 'new'` 로 새로 만든다) — 항목명 옆 `req()` 표시. 재생 수를 세는 곳(`/played`)은 월별 보고(`sm_play_stats`)도 함께 올린다. 저작권 단체 이용 내역 보고에 쓰이니 빼지 않는다. 새 신고는 `src/lib/notify.js` 가 디스코드로 알리고, 반복 침해 기준은 `src/lib/strikes.js` 하나.
- 계정명은 바꾸지 않는다(주소). 닉네임 · 계정명 중복은 DB UNIQUE(`uk_members_handle` · `uk_members_nickname`)가 마지막 방어선 — `ER_DUP_ENTRY` 를 409 로 바꾼다.
- 쓰기 API 는 `X-SM: 1` 머리글을 요구한다(CSRF). 화면은 `public/js/core.js` 의 `api()` · `upload()` 를 쓴다.
- 화면에서 사용자 값은 `html\`\`` 태그로만 넣는다(자동 이스케이프). `innerHTML` 에 문자열을 직접 넣지 않는다.
- 사진(프로필 · 곡 표지 · 플레이리스트 표지)은 고른 뒤 바로 올리지 않고 `public/js/cropper.js` 의 `cropImage()` 자르기 창을 지난다(드래그 · 확대로 보일 부분을 고른다). 프로필은 `shape: 'circle'`. 취소하면 `null`.
- `alert` · `confirm` · `prompt` 를 쓰지 않는다 — `window.dlg.alert` · `dlg.confirm`.
- CSP 가 인라인 스크립트(`onclick=""`)를 막는다 — 이벤트는 addEventListener 로.
- 서버 코드는 `console` 대신 `src/logger.js`. catch 에서 오류를 삼키지 않는다.
- SQL 은 `scripts/01_ddl.sql` 하나로 관리한다. 운영 DB 변경은 `scripts/alter_YYYYMMDD_*.sql` 을 따로 둔다.
- `public/icons/` 는 로고 담당 세션이 관리한다(파일 이름은 고정).
- **홈 화면 웹앱(PWA)은 없앴다**(2026-12-31). "앱 설치" 메뉴 · 설정은 `public/js/install.js` 의 가운데 창 — 안드로이드(APK 다운받기) · iOS(제작 중, 비활성). 안드로이드 휴대폰에만 홈 위 설치 띠. `public/sw.js` 는 예전 서비스 워커를 **스스로 해제**하는 파일이다 — 다시 캐시 · fetch 처리를 넣지 않는다(남은 사람이 없어지면 지워도 된다). manifest · 오프라인 화면 · PWA 로딩 화면은 없다.
- 화면 테마는 기기 설정 따르기(기본) · 밝게 · 어둡게(차콜). `public/js/theme.js` 가 `<html data-theme>` 를 정하고 `app.css` 맨 위 변수만 바뀐다 — **CSS 에 색을 직접 적지 말고 변수를 쓴다.** 흰 바탕 위 강조 글자는 `--accent-text` · `--pink-text` · `--lilac-text`(로고 색 그대로는 너무 옅다). 로고는 `.only-light`(logo.png) · `.only-dark`(logo-dark.png) 두 장을 함께 둔다. **로고에 SVG 를 쓰지 않는다** — 휴대폰 브라우저의 강제 다크가 어두운 테마에서도 SVG 글자 색을 하얗게 뒤집는다(stage-q 도 PNG). 새 HTML 페이지는 `<head>` 에서 CSS 보다 먼저 `/js/theme.js` 를 싣는다.
- 화면 디자인은 멜론처럼 표지 · 차트 중심이다 — 흰 바탕에 포인트색 하나(`--btn` · `--accent-text`), 글꼴은 본문 고딕 하나. PC 는 위쪽 메뉴(`#top-nav`), 휴대폰은 아래 메뉴. 색종이 · 카세트 그림 · 둥근 글꼴 · 굵은 검정 테두리 같은 장식을 쓰지 않는다(유치하다고 거부된 방향). 그라데이션은 사진 위 글자를 읽히게 하는 어둠막에만. 표지 없는 곡은 `cover(url, size, cls, id, title)` 가 id 로 고른 단색 바탕에 제목(작은 칸은 첫 글자)을 보인다. 홈은 곡이 5개보다 적으면 차트 · 장르를 감춘다(`FEW`).

## 안드로이드 앱 (mobile/)

- 화면은 웹(Capacitor 가 `https://stage-me.app` 을 연다), **소리는 앱의 재생 서비스**(Media3) — 백그라운드 재생 · 알림창 · 홈 화면 위젯. 자세한 것은 `mobile/README.md`.
- `public/js/player.js` 의 `NATIVE` 분기를 지키다 — 앱 안이면 `<audio>` 를 쓰지 않고 `StagePlayer` 플러그인으로 조종만 한다. 재생 기능을 고치면 두 경로(웹 · 앱)를 함께 본다.
- 웹이 앱인지는 User-Agent 의 `StageMeApp/1` 로 안다(설치 안내 숨김). 카카오 로그인은 앱 안에서도 SDK 로 카카오톡을 연다(`intent:` 는 `StagePlayerPlugin.shouldOverrideLoad`).
- 서명 키 `mobile/keys/` 는 절대 커밋하지 않는다. APK 는 관리자 화면 **앱** 탭에서 올린다(`src/lib/apk.js` — 이력 `sm_app_releases` · 기록 `sm_app_release_logs`, 파일 `data/app/` 최근 5개, 배포 중(LIVE)은 하나뿐) — `/download/` · 앱 설치 창에서 받는다. **버전은 사람이 적지 않고 서버가 APK 안에서 읽는다**(`src/lib/apkinfo.js`, 낮은 versionCode 는 거절). 앱을 열면 `install.js` 의 `checkUpdate` 가 새 버전을 알리고, 앱이 직접 받아 설치 화면을 띄운다(`StagePlayer.update`, v1.0 은 브라우저로).
- 잠금화면 플레이어(v1.0.3 · versionCode 4 부터, `LockActivity`) — 설정 → 앱 정보의 켜기/끄기는 `appInfo.versionCode >= install.LOCK_MIN_CODE` 일 때만 보인다. **앱에 새 플러그인 메서드를 더하면 웹은 versionCode 로 가려 부른다**(예전 앱은 없는 메서드에 답하지 않는다).
- 크게 보기 표지는 레코드판(`.np-art`) — 재생 중(`.np.playing`)에만 시계 방향으로 돌고, 멈추면 그 각도에 선다. 잠금화면 플레이어 표지도 같은 모양(`LockActivity.disc`). 크게 보기 위쪽은 닫기 · 제목뿐이고, 목록 버튼은 재생 버튼 줄 오른쪽 끝(휴대폰만).

## 실행

```bash
npm run dev    # 개발
npm test       # 규칙 단위 테스트(DB 없이)
```
