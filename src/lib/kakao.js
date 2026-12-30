/* 카카오 REST 호출. 키가 없으면 로그인만 꺼지고 서버는 뜬다(기동 로그 kakao 줄). */

import config from './config.js';
import log from '../logger.js';

const KAKAO_AUTH = 'https://kauth.kakao.com/oauth/authorize';
const KAKAO_TOKEN = 'https://kauth.kakao.com/oauth/token';
const KAKAO_ME = 'https://kapi.kakao.com/v2/user/me';
const KAKAO_UNLINK = 'https://kapi.kakao.com/v1/user/unlink';
const TIMEOUT_MS = 7000;

const kfetch = (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });

function authorizeUrl(state) {
  const url = new URL(KAKAO_AUTH);
  url.searchParams.set('client_id', config.kakao.restApiKey);
  url.searchParams.set('redirect_uri', config.kakao.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('state', state);
  // scope 를 보내지 않는다 — 콘솔 [동의항목] 설정대로 처음 한 번만 묻는다. 회원번호만 있으면 된다.
  return url.toString();
}

/** 인가 코드 → 카카오 회원번호. 닉네임 · 사진은 받지 않는다(사용자가 직접 정한다). */
async function fetchKakaoId(code) {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: config.kakao.restApiKey,
    redirect_uri: config.kakao.redirectUri,
    code,
  });
  if (config.kakao.clientSecret) body.set('client_secret', config.kakao.clientSecret);

  const tokenRes = await kfetch(KAKAO_TOKEN, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
    body,
  });
  const token = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || !token.access_token) {
    throw new Error(`토큰 발급 실패 status=${tokenRes.status} error=${token.error ?? '-'} desc=${token.error_description ?? '-'}`);
  }
  const meRes = await kfetch(KAKAO_ME, { headers: { Authorization: `Bearer ${token.access_token}` } });
  const me = await meRes.json().catch(() => ({}));
  if (!meRes.ok || !me.id) throw new Error(`사용자 조회 실패 status=${meRes.status}`);
  return String(me.id);
}

/** 탈퇴 때 카카오 연결 끊기 — 어드민 키가 없거나 실패해도 탈퇴는 그대로 끝낸다(경고 로그). */
async function unlink(kakaoId) {
  if (!config.kakao.adminKey) {
    log.warn('카카오 연결 끊기를 건너뜁니다 — KAKAO_ADMIN_KEY 없음', { kakaoId });
    return false;
  }
  try {
    const res = await kfetch(KAKAO_UNLINK, {
      method: 'POST',
      headers: { Authorization: `KakaoAK ${config.kakao.adminKey}`, 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
      body: new URLSearchParams({ target_id_type: 'user_id', target_id: kakaoId }),
    });
    if (!res.ok) {
      log.warn('카카오 연결 끊기 실패', { kakaoId, status: res.status });
      return false;
    }
    return true;
  } catch (err) {
    log.warn('카카오 연결 끊기 실패', { kakaoId, cause: err.message });
    return false;
  }
}

export { authorizeUrl, fetchKakaoId, unlink };
