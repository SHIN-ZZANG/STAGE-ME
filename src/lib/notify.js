/* 운영자 알림 — 디스코드 웹훅(REPORT_WEBHOOK_URL). 신고가 들어오면 바로 알린다(저작권 신고는 빨리 내리는 것이 중요하다).
   주소가 없으면 아무것도 하지 않는다. 알림 실패는 신고 접수를 막지 않는다 — 로그만 남긴다.
   신고자 연락처 같은 개인정보는 보내지 않는다(관리자 화면에서 본다). */

import config from './config.js';
import log from '../logger.js';

const REASON = { COPYRIGHT: '저작권', ABUSE: '부적절', SPAM: '스팸', ETC: '기타' };
const TARGET = { TRACK: '곡', PLAYLIST: '플레이리스트', MEMBER: '회원' };
const cut = (s, n) => (s && s.length > n ? `${s.slice(0, n - 1)}…` : s || '');

async function send(payload) {
  const url = config.notify.reportWebhook;
  if (!url) return false;
  try {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // 신고 내용에 @everyone 같은 글이 있어도 아무도 부르지 않게
      body: JSON.stringify({ ...payload, allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return true;
  } catch (err) {
    log.warn('디스코드 알림 실패', { cause: err.message });
    return false;
  }
}

/** 새 신고 알림. strikes = 대상 회원이 저작권으로 가려진 곡 수(반복 침해 확인용). */
function reportAlert({ id, targetType, targetId, reason, label, detail, hasContact, strikes }) {
  const fields = [
    { name: '대상', value: cut(`${TARGET[targetType]} #${targetId}${label ? ` — ${label}` : ''}`, 250), inline: false },
    { name: '사유', value: REASON[reason] || reason, inline: true },
    { name: '연락처', value: hasContact ? '있음(관리자 화면)' : '없음', inline: true },
  ];
  if (strikes) fields.push({ name: '이 회원의 저작권 가림 곡', value: `${strikes}곡${strikes >= 2 ? ' — 반복 침해 확인' : ''}`, inline: true });
  if (detail) fields.push({ name: '내용', value: cut(detail, 900), inline: false });
  // 기다리지 않는다 — 신고한 사람에게 응답이 늦어지지 않게
  send({
    username: 'STAGE-ME 신고 알림',
    embeds: [{
      title: `${reason === 'COPYRIGHT' ? '🚨 ' : ''}[${REASON[reason] || reason}] 새 신고 #${id}`,
      url: `${config.publicUrl}/admin/?t=reports`,
      color: reason === 'COPYRIGHT' ? 15548997 : 16705372,
      fields,
      footer: { text: '관리자 화면 → 신고에서 처리하세요' },
      timestamp: new Date().toISOString(),
    }],
  });
}

export { reportAlert };
