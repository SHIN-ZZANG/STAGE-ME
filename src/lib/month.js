/* 한국 시각 기준 달 — 재생 통계(sm_play_stats.ym)와 보고 화면이 쓴다. 서버 TZ 에 기대지 않는다. config 를 부르지 않는다(테스트용). */

const KST = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' });

/** 그 시각이 속한 달의 1일 — 'YYYY-MM-01' */
function monthStart(at = new Date()) {
  return `${KST.format(at).slice(0, 7)}-01`;
}

/** 'YYYY-MM' 입력을 'YYYY-MM-01' 로. 모양이 틀리면 null. */
function parseMonth(s) {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(String(s ?? '').trim());
  return m ? `${m[1]}-${m[2]}-01` : null;
}

export { monthStart, parseMonth };
