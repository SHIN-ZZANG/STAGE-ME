/* HMAC 서명 — 세션 쿠키 · 카카오 state · 미디어 재생 주소가 함께 쓴다.
   본문은 가려지지 않는다(base64url) — 비밀이 아닌 값(id · 만료)만 담는다. 종류(t)로 서로의 토큰을 거부한다. */

import crypto from 'crypto';

function makeSigner(secret) {
  const mac = (body) => crypto.createHmac('sha256', secret).update(body).digest('base64url');

  function sign(payload) {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${body}.${mac(body)}`;
  }

  /** 서명 · 종류 · 만료가 맞으면 본문, 아니면 null. */
  function verify(token, kind) {
    if (typeof token !== 'string') return null;
    const dot = token.indexOf('.');
    if (dot < 1) return null;
    const body = token.slice(0, dot);
    const a = Buffer.from(token.slice(dot + 1));
    const b = Buffer.from(mac(body));
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    try {
      const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
      if (kind && p.t !== kind) return null;
      if (!p.exp || Date.now() > p.exp) return null;
      return p;
    } catch {
      return null;
    }
  }

  return { sign, verify };
}

export { makeSigner };
