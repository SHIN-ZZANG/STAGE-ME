# STAGE-ME 안드로이드 앱

화면은 `https://stage-me.app` 웹 그대로(Capacitor 웹뷰), **소리는 안드로이드 재생 서비스**가 낸다 — 화면을 꺼도 · 앱을 닫아도 계속 듣고, 알림창 · 잠금 화면 · 블루투스 · **홈 화면 위젯**(표지 · 제목 · 진행 막대 · ⏮ ⏯ ⏭ · 목록, 바탕은 표지 대표색)이 같은 재생을 조절한다.
플레이스토어가 아니라 APK 로 직접 나눠 준다(`https://stage-me.app/download/`).

```
[웹 화면 public/js/player.js] ──(StagePlayer 플러그인)──▶ [PlaybackService: Media3 ExoPlayer · MediaSession]
                                                              ├─ 알림창 · 잠금 화면 · 블루투스
                                                              └─ StageWidget(홈 화면 위젯) ◀─ WidgetActionReceiver(버튼)
```

| 파일 | 하는 일 |
|---|---|
| `capacitor.config.json` | 앱 id `app.stageme`, 여는 주소 `https://stage-me.app`, 카카오 로그인 주소 허용, User-Agent 끝에 `StageMeApp/1`(웹이 앱인지 안다) |
| `android/app/src/main/java/app/stageme/PlaybackService.java` | 재생 서비스. 곡 주소는 재생 직전에 `/api/tracks/:id/play` 로 받는다(로그인 쿠키는 웹뷰 것을 그대로). 비로그인 미리듣기 멈춤 · 재생 수(월별 저작권 보고) · 이어 듣기 저장 |
| `StagePlayerPlugin.java` | 웹 ↔ 재생 서비스 다리(`setQueue` · `play` · `pause` · `next` · `prev` · `seek` · `skipTo` · `setRepeat` · `add` · `remove` · `stop` · `getState` · 이벤트 `state`). 카카오톡 앱으로 가는 `intent://` 주소도 연다 |
| `StageApi.java` | 서버 호출(재생 주소 · 재생 수). 서버 주소 `https://stage-me.app` |
| `StageWidget.java` · `StageWidgetSmall.java` · `WidgetActionReceiver.java` · `res/layout/widget_large.xml`(4 × 2) · `widget_small.xml`(4 × 1) | 홈 화면 위젯 — 위젯 목록에 두 개(기본 4 × 2 `widget_info.xml` · 작게 4 × 1 `widget_info_small.xml`)로 보이고, 그리기는 `StageWidget` 이 둘을 함께 한다. 놓인 크기에 따라 모양을 고른다(안드로이드 12+ 는 런처가, 11 이하는 높이로). 진행 막대는 재생 중 · 화면 켜짐일 때만 5초마다 고치고, 경과 시간은 Chronometer 가 스스로 센다. 목록 버튼은 앱을 열며 `openQueue` 를 보내고(웹이 아직 안 들으면 남겨 둔다) `player.js` 가 크게 보기를 목록 보기로 연다 |
| `LockActivity.java` · `res/layout/lock_player.xml` · `lock_row.xml` | 잠금화면 플레이어(v1.0.3, 멜론처럼) — 재생 중에 화면이 꺼지면 `PlaybackService` 가 띄운다(`ACTION_SCREEN_OFF`). 설정 → 앱 정보의 켜기/끄기(`StagePlayer.lockScreen`, 기본 꺼짐)와 **"다른 앱 위에 표시"(`SYSTEM_ALERT_WINDOW`) 허용**이 둘 다 있어야 뜬다 — 이 허용이 있어야 백그라운드에서 화면을 띄울 수 있다. 흐린 표지 바탕 · 시계 · 레코드판 표지(v1.0.4 — 재생 중에만 돌고 멈추면 그 각도, 화면이 꺼져 있으면 안 돎) · 진행 막대 · 이전/재생/다음, 목록 버튼은 버튼 줄 오른쪽 끝 — 지금 재생 목록에서 바로 고른다. 기기 잠금 위에 보일 뿐 잠금은 풀지 않는다(`showWhenLocked`, 위로 밀면 닫힘). 앱의 다른 화면은 열지 않는다 |

웹 쪽은 `public/js/player.js` 의 `NATIVE` 부분 — 앱 안이면 `<audio>` 대신 이 플러그인으로 조종만 한다. 앱이 아니면 지금처럼 `<audio>`.

## 빌드 (Windows)

필요한 것: JDK 21, Android SDK(platform 37 · build-tools). 이 PC 는 `%LOCALAPPDATA%\Programs\jdk-21…` · `%LOCALAPPDATA%\Android\Sdk` 에 설치돼 있다.

```bash
cd mobile
npm install
npx cap sync android          # capacitor.config.json 을 고쳤을 때
cd android
# JAVA_HOME · ANDROID_HOME 을 맞춘 뒤
gradlew.bat assembleRelease    # → app/build/outputs/apk/release/app-release.apk (서명됨)
gradlew.bat assembleDebug      # 시험용
```

- 프로젝트 경로에 한글(`0.프로젝트`)이 있어 `android/gradle.properties` 에 `android.overridePathCheck=true` 를 넣어 두었다.
- `android/local.properties` 의 `sdk.dir` 은 PC 마다 다르다(커밋하지 않는다).

## 서명 키 — 꼭 백업

`mobile/keys/stageme-release.jks` · `keystore.properties`(비밀번호) — **저장소에 넣지 않는다(.gitignore).**
잃어버리면 이미 설치한 사람에게 업데이트를 줄 수 없다(새 키로 만든 APK 는 지우고 다시 설치해야 한다). 안전한 곳(비밀번호 관리자 · 외장 드라이브)에 따로 둔다.

## 배포 — 관리자 화면에서

1. `android/app/build.gradle` 의 `versionCode` 를 1 올리고 `versionName` 도 바꾼 뒤 `gradlew.bat assembleRelease`.
2. 관리자 화면 → **앱** 탭 → 버전 · 바뀐 내용을 적고 `app-release.apk` 를 올린다("올리고 바로 배포"를 끄면 대기로 둔다).
   파일은 서버 `data/app/`(저장소 밖), 이력은 DB `sm_app_releases` · 조작 기록은 `sm_app_release_logs`.
3. 문제가 있으면 배포 이력에서 이전 버전의 **이 버전 배포**(파일은 최근 5개 보관) 또는 **내리기**. 버전별 다운로드 수도 이 화면에서 본다.

화면 · 기능 대부분은 웹 배포만으로 앱에도 바로 반영된다. APK 를 다시 나눠 줘야 하는 것은 **재생 서비스 · 위젯 · 플러그인(자바)이나 `capacitor.config.json` 을 바꿨을 때**뿐이다.

## 휴대폰에서 확인할 것

- 카카오 로그인(카카오톡 앱이 열리고 → 앱으로 돌아와 로그인되는지. 카카오톡이 없으면 웹 로그인 화면)
- 화면 끄기 · 다른 앱 · 앱 닫기에도 재생, 알림창 조절
- 위젯 ⏮ ⏯ ⏭, 앱을 닫은 뒤 위젯 재생(마지막 목록 이어 듣기)
- 비로그인 미리듣기 30초 멈춤 → 로그인 안내
- 잠금화면 플레이어: 설정에서 켜기 → "다른 앱 위에 표시" 허용 → 재생 중 화면 끄고 켜기. 목록에서 곡 고르기, 위로 밀어 닫기(비밀번호 잠금이면 그대로 잠금화면). 삼성은 제조사 잠금화면 설정에 따라 다를 수 있다

## 업데이트 알림

- 관리자 화면 앱 탭에서 새 APK 를 배포하면, 예전 버전 앱을 여는 사람에게 "새 버전이 나왔어요" 창이 뜬다(`public/js/install.js` 의 `checkUpdate` — `/download/info.json` 의 versionCode 와 앱의 `StagePlayer.appInfo` 를 견준다).
- [업데이트] → 앱이 APK 를 받아(진행 막대 · sha256 확인) 안드로이드 설치 화면을 띄운다(`StagePlayer.update`, `REQUEST_INSTALL_PACKAGES`). 처음 한 번은 "이 출처의 앱 허용"을 켜야 한다. 조용히 저절로 바뀌지는 않는다(스토어 밖 APK 는 사용자가 설치를 눌러야 한다).
- v1.0 에는 appInfo · update 가 없다 — 웹이 그것으로 v1.0 을 알고 기본 브라우저로 `/download/` 를 연다.
- "나중에"는 그 버전을 하루 동안 다시 묻지 않는다. 필수 업데이트(못 쓰게 막기)는 없다.
- 앱 안 **설정 → 앱 정보**에 지금 버전과 새 버전이 보이고, 거기 [업데이트]는 "나중에"와 상관없이 업데이트 창을 연다(`install.js` 의 `appVersion` · `openUpdate`).
- Capacitor 는 앱에 없는 메서드를 부르면 **답하지 않는다**(오류도 없이 약속이 끝나지 않는다) — 새 메서드를 웹에서 부를 때는 예전 앱을 생각해 시간 제한을 둔다.
- 버전은 `build.gradle` 의 versionCode · versionName 이 전부다 — 서버가 APK 에서 읽고, versionCode 가 이미 올린 것보다 낮으면 받지 않는다.
