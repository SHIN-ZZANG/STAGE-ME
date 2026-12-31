/* 반복 저작권 침해 — 회원의 곡 중 저작권 신고(반려 제외)가 있고 운영자가 가린 곡 수.
   관리자 화면(회원 · 신고)과 신고 알림이 같은 기준을 쓴다. 약관: STRIKE_LIMIT 곡 이상이면 이용 정지할 수 있다. */

const STRIKE_LIMIT = 3;

/** 회원 id 식(예: 'm.id')을 받아 가림 곡 수를 세는 SQL 조각. 식은 코드에 적힌 칸 이름만 넣는다(사용자 값 금지). */
function strikesSql(memberIdExpr) {
  return `(SELECT COUNT(*) FROM sm_tracks st WHERE st.owner_id = ${memberIdExpr} AND st.is_hidden = 1
     AND EXISTS (SELECT 1 FROM sm_reports sr WHERE sr.target_type = 'TRACK' AND sr.target_id = st.id
                 AND sr.reason = 'COPYRIGHT' AND sr.status <> 'REJECTED'))`;
}

export { STRIKE_LIMIT, strikesSql };
