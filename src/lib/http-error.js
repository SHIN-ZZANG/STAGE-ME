/* AppError 를 config 없이 불러 쓰는 자리(validate · youtube · 파일 판별 — 테스트가 그대로 부른다).
   http.js 도 이것을 다시 내보낸다 — 클래스가 두 벌이면 instanceof 가 어긋난다. */

class AppError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export { AppError };
