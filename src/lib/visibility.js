/* 공개 · 비공개 판정 — 이 파일 한 곳에서만 정한다. 검색 · 프로필 · 플레이리스트 · 곡 상세 · 재생 주소가 모두 이것을 쓴다.
   한 곳이라도 따로 쓰면 비공개 계정이 그 자리로 새어 나간다.

   규칙
   - 회원: 이용 중(ACTIVE)이고, 공개 계정이거나 본인.
   - 곡:   주인이 보이는 회원이고, 운영자가 가리지 않았고, 공개 곡이거나 본인 곡.
   - 플레이리스트: 주인이 보이는 회원이고, 공개 플레이리스트이거나 본인 것.
           안의 곡은 곡 규칙을 따로 따른다(플레이리스트가 공개여도 비공개 곡은 남에게 안 보인다).

   viewer 는 숫자 id(비로그인 0). SQL 에 숫자로 바로 넣는다 — Number() 를 지난 정수라 끼어들 틈이 없고,
   자리표시자 순서를 맞추다 생기는 실수(엉뚱한 사람의 비공개가 열림)를 없앤다. */

function vid(viewer) {
  const n = Number(viewer?.id ?? viewer ?? 0);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

/** 회원 m 이 viewer 에게 보이는가. */
function memberSql(m, viewer) {
  return `(${m}.status = 'ACTIVE' AND (${m}.is_private = 0 OR ${m}.id = ${vid(viewer)}))`;
}

/** 곡 t(주인 m) 이 viewer 에게 보이고 재생되는가. */
function trackSql(t, m, viewer) {
  const v = vid(viewer);
  return `(${t}.is_hidden = 0 AND (${t}.is_public = 1 OR ${t}.owner_id = ${v}) AND ${memberSql(m, viewer)})`;
}

/** 플레이리스트 p(주인 m) 이 viewer 에게 보이는가. */
function playlistSql(p, m, viewer) {
  const v = vid(viewer);
  return `((${p}.is_public = 1 OR ${p}.owner_id = ${v}) AND ${memberSql(m, viewer)})`;
}

/** 남이 내 플레이리스트에 담을 수 있는 곡 — 보이는 곡이면서 (공개이거나 내 곡). trackSql 과 같다. */
const addableTrackSql = trackSql;

export { vid, memberSql, trackSql, playlistSql, addableTrackSql };
