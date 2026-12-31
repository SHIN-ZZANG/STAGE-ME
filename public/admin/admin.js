/* 관리자 화면 — 현황 · 신고 · 곡 · 회원 · 장르 · 재생 보고(저작권 이용 내역). 서버(/admin/api/*)가 ADMIN 만 통과시킨다. 화면이 감추는 것은 길잡이일 뿐. */

import { html, mount, get, post, patch, del, upload, pickFile, toast, avatar, cover, fmtBytes, fmtTime, fmtDate, debounce } from '/js/core.js';

const main = document.getElementById('ad-main');
const A = '/admin/api';
let tab = new URLSearchParams(location.search).get('t') || 'stats';

const REASON = { COPYRIGHT: '저작권', ABUSE: '부적절', SPAM: '스팸', ETC: '기타' };
const TARGET = { TRACK: '곡', PLAYLIST: '플레이리스트', MEMBER: '회원' };
const STATUS = { ACTIVE: '이용 중', ONBOARDING: '가입 중', SUSPENDED: '이용 정지' };

/** 사유를 받는 작은 입력 창 — prompt() 대신(node_rule 8항). */
function ask(title, label, placeholder = '') {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'dlg-backdrop';
    back.innerHTML = '<div class="dlg-box" role="dialog" aria-modal="true"><h3 class="dlg-title"></h3><p class="dlg-msg"></p><textarea class="input" rows="3" maxlength="300"></textarea><div class="dlg-btns" style="margin-top:14px"><button class="dlg-btn" data-v="0">취소</button><button class="dlg-btn primary" data-v="1">확인</button></div></div>';
    back.querySelector('.dlg-title').textContent = title;
    back.querySelector('.dlg-msg').textContent = label;
    const ta = back.querySelector('textarea');
    ta.placeholder = placeholder;
    const close = (v) => { back.remove(); document.removeEventListener('keydown', onKey, true); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape') close(null); };
    back.querySelectorAll('[data-v]').forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.v === '0') return close(null);
      if (!ta.value.trim()) { ta.focus(); return; }
      close(ta.value.trim());
    }));
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(back);
    ta.focus();
  });
}

const fail = (err) => window.dlg.alert(err.message || String(err), '오류');

function pager(d, go) {
  const pages = Math.max(1, Math.ceil(d.total / d.size));
  const el = document.createElement('div');
  el.className = 'pager';
  el.innerHTML = '<button class="btn sm ghost" data-p="-1">이전</button><span></span><button class="btn sm ghost" data-p="1">다음</button>';
  el.querySelector('span').textContent = `${d.page} / ${pages} · 전체 ${d.total.toLocaleString('ko-KR')}건`;
  el.querySelector('[data-p="-1"]').disabled = d.page <= 1;
  el.querySelector('[data-p="1"]').disabled = d.page >= pages;
  el.querySelectorAll('[data-p]').forEach((b) => b.addEventListener('click', () => go(d.page + Number(b.dataset.p))));
  return el;
}

// ---------- 현황 ----------
async function stats() {
  const s = await get(`${A}/stats`);
  const card = (n, label) => html`<div class="ad-card"><b>${typeof n === 'number' ? n.toLocaleString('ko-KR') : n}</b><span>${label}</span></div>`;
  mount(main, html`<h1 class="page">현황</h1><div class="ad-cards">
    ${card(s.members, '이용 중 회원')}${card(s.joinedToday, '오늘 가입')}${card(s.onboarding, '가입 중(추가 정보 전)')}${card(s.suspended, '이용 정지')}
    ${card(s.tracks, '전체 곡')}${card(s.tracksToday, '오늘 올라온 곡')}${card(s.hiddenTracks, '가린 곡')}${card(s.playlists, '플레이리스트')}
    ${card(s.openReports, '처리 대기 신고')}${card(fmtBytes(s.storageBytes), '파일 저장 용량')}</div>`);
}

// ---------- 신고 ----------
async function reports(status = 'OPEN', page = 1) {
  const d = await get(`${A}/reports?status=${status}&page=${page}`);
  mount(main, html`<h1 class="page">신고</h1>
    <div class="ad-tools">${['OPEN', 'DONE', 'REJECTED'].map((s) => html`<button class="chip ${s === status ? 'on' : ''}" data-s="${s}">${{ OPEN: '처리 대기', DONE: '처리 완료', REJECTED: '반려' }[s]}</button>`)}</div>
    <div class="ad-table-wrap"><table class="ad"><thead><tr><th>번호</th><th>대상</th><th>사유</th><th>내용</th><th>신고자</th><th>접수</th><th>처리</th></tr></thead><tbody>
    ${d.items.length ? d.items.map((r) => html`<tr>
      <td class="nowrap">${r.id}</td>
      <td>${TARGET[r.target_type]} #${r.target_id}<div class="muted">${r.target_label || '(삭제됨)'}</div>${r.target_hidden ? html`<span class="badge warn">가림</span>` : ''}
        ${r.owner_strikes ? html` <span class="badge ${r.owner_strikes >= d.strikeLimit ? 'warn' : ''}" title="이 회원의 곡 중 저작권 신고로 가린 곡">저작권 가림 ${r.owner_strikes}곡</span>` : ''}</td>
      <td class="nowrap">${REASON[r.reason]}</td>
      <td><div class="detail">${r.detail || ''}</div>${r.contact ? html`<div class="muted">연락처: ${r.contact}</div>` : ''}${r.admin_note ? html`<div class="muted">메모: ${r.admin_note}</div>` : ''}</td>
      <td class="nowrap">${r.reporter_handle ? `@${r.reporter_handle}` : '비회원'}</td>
      <td class="nowrap">${fmtDate(r.created_at)}</td>
      <td class="nowrap">
        ${r.target_type === 'TRACK' && r.target_label && !r.target_hidden ? html`<button class="btn sm danger" data-hide="${r.target_id}">곡 가리기</button>` : ''}
        ${r.target_type === 'TRACK' && r.target_label ? html`<a class="btn sm ghost" href="/track/${r.target_id}" target="_blank">보기</a>` : ''}
        ${r.target_type !== 'TRACK' && r.target_handle ? html`<a class="btn sm ghost" href="${r.target_type === 'PLAYLIST' ? `/playlist/${r.target_id}` : `/@${r.target_handle}`}" target="_blank">보기</a>` : ''}
        ${status === 'OPEN' ? html`<button class="btn sm primary" data-done="${r.id}">처리 완료</button><button class="btn sm ghost" data-reject="${r.id}">반려</button>` : html`<button class="btn sm ghost" data-reopen="${r.id}">다시 열기</button>`}
      </td></tr>`) : html`<tr><td colspan="7" class="muted" style="text-align:center;padding:30px">신고가 없습니다.</td></tr>`}
    </tbody></table></div>`);
  main.appendChild(pager(d, (p) => reports(status, p)));
  main.querySelectorAll('[data-s]').forEach((b) => b.addEventListener('click', () => reports(b.dataset.s)));
  const act = async (id, st, needNote) => {
    const note = needNote ? await ask(st === 'DONE' ? '처리 완료' : '반려', '처리 메모(신고 기록에 남습니다)') : null;
    if (needNote && note === null) return;
    try { await post(`${A}/reports/${id}`, { status: st, note }); toast('저장했습니다.'); reports(status, page); } catch (err) { fail(err); }
  };
  main.querySelectorAll('[data-done]').forEach((b) => b.addEventListener('click', () => act(b.dataset.done, 'DONE', true)));
  main.querySelectorAll('[data-reject]').forEach((b) => b.addEventListener('click', () => act(b.dataset.reject, 'REJECTED', true)));
  main.querySelectorAll('[data-reopen]').forEach((b) => b.addEventListener('click', () => act(b.dataset.reopen, 'OPEN', false)));
  main.querySelectorAll('[data-hide]').forEach((b) => b.addEventListener('click', async () => {
    const reason = await ask('곡 가리기', '가림 사유(곡 주인에게 보입니다)', '예: 저작권자 요청으로 게시 중단');
    if (!reason) return;
    try { await post(`${A}/tracks/${b.dataset.hide}/hide`, { reason }); toast('곡을 가렸습니다.'); reports(status, page); } catch (err) { fail(err); }
  }));
}

// ---------- 곡 ----------
async function tracks(q = '', hidden = false, page = 1) {
  const d = await get(`${A}/tracks?q=${encodeURIComponent(q)}&hidden=${hidden ? 1 : 0}&page=${page}`);
  mount(main, html`<h1 class="page">곡</h1>
    <div class="ad-tools"><input class="input" id="q" value="${q}" placeholder="제목 · 원곡 가수 · 계정명 · 닉네임"><label class="check"><input type="checkbox" id="hidden" ${hidden ? 'checked' : ''}><span>가린 곡만</span></label></div>
    <div class="ad-table-wrap"><table class="ad"><thead><tr><th>번호</th><th>곡</th><th>올린 사람</th><th>방식</th><th>상태</th><th>좋아요 · 재생</th><th>올린 날</th><th></th></tr></thead><tbody>
    ${d.items.length ? d.items.map((t) => html`<tr>
      <td>${t.id}</td>
      <td><div class="cell-user">${cover(t.coverUrl, 40, '', t.id, t.title)}<div><a href="/track/${t.id}" target="_blank">${t.title}</a><div class="muted">${t.work_type === 'ORIGINAL' ? '자작곡' : `커버 · ${t.original_title || '원곡 제목 없음'} — ${t.original_artist || '원곡 가수 없음'}`} · ${fmtTime(t.duration_sec)}</div></div></div></td>
      <td class="nowrap"><a href="/@${t.handle}" target="_blank">${t.nickname} @${t.handle}</a></td>
      <td class="nowrap">${{ AUDIO: '음원', VIDEO: '영상(변환 전)', YOUTUBE: '유튜브(중단)' }[t.source] || t.source}${t.file_size ? ` · ${fmtBytes(t.file_size)}` : ''}</td>
      <td class="nowrap">${t.is_public ? '공개' : '비공개'}${t.is_hidden ? html` · <span class="badge warn">가림</span><div class="muted">${t.hidden_reason}</div>` : ''}</td>
      <td class="nowrap">${t.like_count} · ${t.play_count}</td>
      <td class="nowrap">${fmtDate(t.created_at)}</td>
      <td class="nowrap">${t.is_hidden ? html`<button class="btn sm ghost" data-unhide="${t.id}">가림 해제</button>` : html`<button class="btn sm danger" data-hide="${t.id}">가리기</button>`}<button class="btn sm danger" data-del="${t.id}">삭제</button></td></tr>`)
      : html`<tr><td colspan="8" class="muted" style="text-align:center;padding:30px">곡이 없습니다.</td></tr>`}
    </tbody></table></div>`);
  main.appendChild(pager(d, (p) => tracks(q, hidden, p)));
  const qi = main.querySelector('#q');
  qi.addEventListener('input', debounce(() => tracks(qi.value, hidden).then(() => { const n = main.querySelector('#q'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }), 400));
  main.querySelector('#hidden').addEventListener('change', (e) => tracks(q, e.target.checked));
  main.querySelectorAll('[data-hide]').forEach((b) => b.addEventListener('click', async () => {
    const reason = await ask('곡 가리기', '가림 사유(곡 주인에게 보입니다)');
    if (!reason) return;
    try { await post(`${A}/tracks/${b.dataset.hide}/hide`, { reason }); tracks(q, hidden, page); } catch (err) { fail(err); }
  }));
  main.querySelectorAll('[data-unhide]').forEach((b) => b.addEventListener('click', async () => {
    try { await post(`${A}/tracks/${b.dataset.unhide}/unhide`); tracks(q, hidden, page); } catch (err) { fail(err); }
  }));
  main.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    if (!(await window.dlg.confirm('이 곡을 완전히 삭제할까요? 파일도 지워지고 되돌릴 수 없습니다.\n보통은 "가리기"로 충분합니다.', '곡 삭제', { danger: true, okLabel: '삭제' }))) return;
    try { await del(`${A}/tracks/${b.dataset.del}`); toast('삭제했습니다.'); tracks(q, hidden, page); } catch (err) { fail(err); }
  }));
}

// ---------- 재생 보고(저작권) ----------
/* 달마다 곡별 재생 수 — 음악저작권 단체에 내는 이용 내역. CSV 는 엑셀에서 바로 열린다(UTF-8 BOM). */
async function plays(month = '') {
  const d = await get(`${A}/plays${month ? `?month=${encodeURIComponent(month)}` : ''}`);
  const s = d.summary;
  const months = d.months.includes(d.month) ? d.months : [d.month, ...d.months];
  const card = (n, label) => html`<div class="ad-card"><b>${n.toLocaleString('ko-KR')}</b><span>${label}</span></div>`;
  mount(main, html`<h1 class="page">재생 보고</h1>
    <div class="ad-tools"><select class="input" id="pm">${months.map((m) => html`<option value="${m}" ${m === d.month ? 'selected' : ''}>${m.replace('-', '년 ')}월</option>`)}</select>
      <a class="btn sm primary" href="${A}/plays.csv?month=${d.month}" download>CSV 내려받기</a>
      <span class="muted small">재생 1회 = 일정 시간 이상 들은 것(같은 사람이 30분 안에 다시 들으면 세지 않음). 곡이 지워져도 그 달 기록은 남습니다.</span></div>
    <div class="ad-cards" style="margin-bottom:16px">${card(s.tracks, '재생된 곡')}${card(s.plays, '회원 재생')}${card(s.previewPlays, '미리듣기 재생(비로그인)')}
      ${card(s.coverTracks, '그중 커버곡')}${card(s.coverPlays, '커버곡 재생 합계')}${card(s.coverMissing, '원곡 정보가 빠진 커버')}</div>
    <div class="ad-table-wrap"><table class="ad"><thead><tr><th>곡 번호</th><th>곡</th><th>구분</th><th>원곡</th><th>작사 · 작곡</th><th>올린 사람</th><th>회원</th><th>미리듣기</th><th>합계</th></tr></thead><tbody>
    ${d.items.length ? d.items.map((r) => html`<tr>
      <td>${r.track_id}</td><td><a href="/track/${r.track_id}" target="_blank">${r.title}</a></td>
      <td class="nowrap">${r.work_type === 'COVER' ? '커버' : '자작곡'}</td>
      <td>${r.work_type === 'COVER' ? (r.original_title || r.original_artist ? `${r.original_title || '?'} — ${r.original_artist || '?'}` : html`<span class="badge warn">없음</span>`) : ''}</td>
      <td class="muted">${[r.lyricist && `작사 ${r.lyricist}`, r.composer && `작곡 ${r.composer}`].filter(Boolean).join(' · ')}</td>
      <td class="nowrap">${r.owner_handle ? html`<a href="/@${r.owner_handle}" target="_blank">@${r.owner_handle}</a>` : ''}</td>
      <td class="nowrap">${r.plays.toLocaleString('ko-KR')}</td><td class="nowrap">${r.preview_plays.toLocaleString('ko-KR')}</td>
      <td class="nowrap"><b>${(r.plays + r.preview_plays).toLocaleString('ko-KR')}</b></td></tr>`)
      : html`<tr><td colspan="9" class="muted" style="text-align:center;padding:30px">이 달에 재생된 곡이 없습니다.</td></tr>`}
    </tbody></table></div>
    ${d.items.length >= 100 ? html`<p class="muted small">화면에는 많이 재생된 100곡만 보입니다. 전체는 CSV 로 받으세요.</p>` : ''}`);
  main.querySelector('#pm').addEventListener('change', (e) => plays(e.target.value));
}

// ---------- 회원 ----------
async function members(q = '', status = '', page = 1) {
  const d = await get(`${A}/members?q=${encodeURIComponent(q)}&status=${status}&page=${page}`);
  mount(main, html`<h1 class="page">회원</h1>
    <div class="ad-tools"><input class="input" id="q" value="${q}" placeholder="계정명 · 닉네임">
      ${[['', '전체'], ['ACTIVE', '이용 중'], ['ONBOARDING', '가입 중'], ['SUSPENDED', '이용 정지']].map(([k, n]) => html`<button class="chip ${k === status ? 'on' : ''}" data-s="${k}">${n}</button>`)}</div>
    <div class="ad-table-wrap"><table class="ad"><thead><tr><th>번호</th><th>회원</th><th>상태</th><th>곡 · 용량</th><th>가입</th><th>최근 로그인</th><th></th></tr></thead><tbody>
    ${d.items.length ? d.items.map((m) => html`<tr>
      <td>${m.id}</td>
      <td><div class="cell-user">${avatar(m, 32)}<div>${m.handle ? html`<a href="/@${m.handle}" target="_blank">${m.nickname} @${m.handle}</a>` : html`<span class="muted">(추가 정보 전)</span>`}
        ${m.role === 'ADMIN' ? html` <span class="badge mint">관리자</span>` : ''}${m.is_private ? html` <span class="badge lock">비공개</span>` : ''}</div></div></td>
      <td class="nowrap">${STATUS[m.status]}${m.suspend_reason ? html`<div class="muted">${m.suspend_reason}</div>` : ''}
        ${m.strikes ? html`<div><span class="badge ${m.strikes >= d.strikeLimit ? 'warn' : ''}">저작권 가림 ${m.strikes}곡${m.strikes >= d.strikeLimit && m.status !== 'SUSPENDED' ? ' — 정지 검토' : ''}</span></div>` : ''}</td>
      <td class="nowrap">${m.tracks}곡 · ${fmtBytes(m.bytes)}</td>
      <td class="nowrap">${fmtDate(m.activated_at || m.created_at)}</td>
      <td class="nowrap">${fmtDate(m.last_login_at)}</td>
      <td class="nowrap">${m.role === 'ADMIN' ? '' : m.status === 'SUSPENDED' ? html`<button class="btn sm ghost" data-unsuspend="${m.id}">정지 해제</button>` : html`<button class="btn sm danger" data-suspend="${m.id}">이용 정지</button>`}</td></tr>`)
      : html`<tr><td colspan="7" class="muted" style="text-align:center;padding:30px">회원이 없습니다.</td></tr>`}
    </tbody></table></div>`);
  main.appendChild(pager(d, (p) => members(q, status, p)));
  const qi = main.querySelector('#q');
  qi.addEventListener('input', debounce(() => members(qi.value, status).then(() => { const n = main.querySelector('#q'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }), 400));
  main.querySelectorAll('[data-s]').forEach((b) => b.addEventListener('click', () => members(q, b.dataset.s)));
  main.querySelectorAll('[data-suspend]').forEach((b) => b.addEventListener('click', async () => {
    const reason = await ask('이용 정지', '정지 사유 — 정지된 회원은 로그인할 수 없고, 곡 · 플레이리스트 · 프로필이 모두 가려집니다.');
    if (!reason) return;
    try { await post(`${A}/members/${b.dataset.suspend}/suspend`, { reason }); toast('정지했습니다.'); members(q, status, page); } catch (err) { fail(err); }
  }));
  main.querySelectorAll('[data-unsuspend]').forEach((b) => b.addEventListener('click', async () => {
    try { await post(`${A}/members/${b.dataset.unsuspend}/unsuspend`); toast('정지를 풀었습니다.'); members(q, status, page); } catch (err) { fail(err); }
  }));
}

// ---------- 장르 ----------
async function genres() {
  const list = await get(`${A}/genres`);
  mount(main, html`<h1 class="page">장르</h1>
    <div class="ad-tools"><input class="input" id="g-name" maxlength="30" placeholder="새 장르 이름"><input class="input" id="g-sort" type="number" placeholder="순서(작을수록 앞)" style="min-width:140px"><button class="btn primary sm" id="g-add">추가</button></div>
    <div class="ad-table-wrap"><table class="ad"><thead><tr><th>번호</th><th>이름</th><th>순서</th><th>사용</th><th>고른 회원 · 곡</th><th></th></tr></thead><tbody>
    ${list.map((g) => html`<tr data-id="${g.id}"><td>${g.id}</td><td><input class="input" data-f="name" value="${g.name}" maxlength="30" style="padding:6px 10px"></td>
      <td><input class="input" data-f="sortOrder" type="number" value="${g.sort_order}" style="padding:6px 10px;width:90px"></td>
      <td><label class="check"><input type="checkbox" data-f="isActive" ${g.is_active ? 'checked' : ''}><span>${g.is_active ? '보임' : '숨김'}</span></label></td>
      <td>${g.members} · ${g.tracks}</td><td><button class="btn sm ghost" data-save>저장</button></td></tr>`)}
    </tbody></table></div><p class="muted small">숨긴 장르는 새로 고를 수 없지만, 이미 고른 회원 · 곡에는 남아 있습니다.</p>`);
  main.querySelector('#g-add').onclick = async () => {
    try { await post(`${A}/genres`, { name: main.querySelector('#g-name').value, sortOrder: main.querySelector('#g-sort').value }); toast('추가했습니다.'); genres(); } catch (err) { fail(err); }
  };
  main.querySelectorAll('[data-save]').forEach((b) => b.addEventListener('click', async () => {
    const tr = b.closest('tr');
    try {
      await patch(`${A}/genres/${tr.dataset.id}`, {
        name: tr.querySelector('[data-f=name]').value, sortOrder: tr.querySelector('[data-f=sortOrder]').value, isActive: tr.querySelector('[data-f=isActive]').checked,
      });
      toast('저장했습니다.');
      genres();
    } catch (err) { fail(err); }
  }));
}

// ---------- 안드로이드 앱(APK) ----------
/* 배포 이력(sm_app_releases)과 조작 기록. 올리면 바로 배포(또는 대기), 파일이 남은 아무 버전이나 다시 배포, 내리기, 잘못 올린 것 지우기. */
const APP_ACTION = { UPLOAD: '올림', PUBLISH: '배포', UNPUBLISH: '내림', PRUNE: '파일 정리', DELETE: '지움' };

async function appTab() {
  const d = await get(`${A}/app`);
  const L = d.live;
  mount(main, html`<h1 class="page">안드로이드 앱</h1>
    <div class="box" style="max-width:900px">
      ${L ? html`<div><b>지금 나가는 버전: v${L.version}</b> · ${fmtBytes(L.size)} · 다운로드 ${L.downloads.toLocaleString('ko-KR')}회 · ${fmtDate(L.publishedAt || L.uploadedAt)} 배포
          ${L.note ? html`<div class="muted">${L.note}</div>` : ''}</div>
        <div class="ad-tools" style="margin:10px 0 0">
          <a class="btn sm ghost" href="/download/" target="_blank">내려받기 화면</a>
          <button class="btn sm danger" id="ap-unpublish">내리기</button></div>`
        : html`<div class="muted">지금 나가는 APK 가 없습니다. 앱 설치 창의 다운받기가 "준비 중"으로 보입니다.</div>`}
    </div>

    <section class="box" style="max-width:900px;margin-top:16px">
      <h2 style="font-size:16px;margin:0 0 10px">새 APK 올리기</h2>
      <div class="ad-tools" style="margin:0 0 10px">
        <input class="input" id="ap-version" placeholder="버전 예: 1.0.1" maxlength="20" style="min-width:140px;width:140px">
        <input class="input" id="ap-note" placeholder="바뀐 내용 한 줄(선택) — 내려받기 화면에 보입니다" maxlength="200" style="flex:1">
      </div>
      <div class="ad-tools" style="margin:0">
        <button class="btn primary sm" id="ap-pick">APK 파일 고르고 올리기</button>
        <label class="check"><input type="checkbox" id="ap-publish" checked><span>올리고 바로 배포</span></label>
      </div>
      <div class="progress hidden" id="ap-prog" style="margin-top:10px"><i></i></div>
      <ul class="muted small" style="margin:12px 0 0;padding-left:18px;line-height:1.7">
        <li>올릴 파일: <code>mobile/android/app/build/outputs/apk/release/app-release.apk</code> (서명된 release 빌드)</li>
        <li>새 버전을 빌드하기 전에 <code>mobile/android/app/build.gradle</code> 의 <b>versionCode 를 1 올려야</b> 기존 앱 위에 덮어 설치됩니다(versionName 도 같이).</li>
        <li>같은 서명 키(<code>mobile/keys/</code>)로 만든 파일이어야 업데이트가 됩니다.</li>
        <li>파일은 최근 ${d.keepFiles}개만 보관합니다. 그보다 오래된 버전은 이력만 남고 다시 배포할 수 없습니다.</li>
      </ul>
    </section>

    <h2 style="font-size:16px;margin:22px 0 10px">배포 이력</h2>
    <div class="ad-table-wrap" style="max-width:900px"><table class="ad"><thead><tr><th>버전</th><th>상태</th><th>바뀐 내용</th><th>크기</th><th>다운로드</th><th>올린 사람 · 날</th><th></th></tr></thead><tbody>
    ${d.releases.length ? d.releases.map((r) => html`<tr>
      <td class="nowrap"><b>v${r.version}</b><div class="muted small mono" title="${r.sha256}">${r.sha256.slice(0, 12)}…</div></td>
      <td class="nowrap">${r.status === 'LIVE' ? html`<span class="badge mint">배포 중</span>` : r.hasFile ? '대기' : html`<span class="muted">파일 정리됨</span>`}</td>
      <td>${r.note || ''}</td>
      <td class="nowrap">${fmtBytes(r.size)}</td>
      <td class="nowrap">${r.downloads.toLocaleString('ko-KR')}</td>
      <td class="nowrap">${r.by ? `@${r.by}` : ''}<div class="muted">${fmtDate(r.uploadedAt)}</div></td>
      <td class="nowrap">${r.status !== 'LIVE' && r.hasFile ? html`<button class="btn sm ghost" data-publish="${r.id}" data-v="${r.version}">이 버전 배포</button>` : ''}
        ${r.status !== 'LIVE' ? html`<button class="btn sm danger" data-remove="${r.id}" data-v="${r.version}">지우기</button>` : ''}</td></tr>`)
      : html`<tr><td colspan="7" class="muted" style="text-align:center;padding:30px">아직 올린 APK 가 없습니다.</td></tr>`}
    </tbody></table></div>

    <h2 style="font-size:16px;margin:22px 0 10px">조작 기록</h2>
    <div class="ad-table-wrap" style="max-width:900px"><table class="ad"><thead><tr><th>언제</th><th>무엇</th><th>내용</th><th>누가</th></tr></thead><tbody>
    ${d.logs.length ? d.logs.map((l) => html`<tr><td class="nowrap">${fmtDate(l.at)} ${new Date(l.at).toTimeString().slice(0, 5)}</td>
      <td class="nowrap">${APP_ACTION[l.action] || l.action}</td><td>${l.detail || ''}</td><td class="nowrap">${l.by ? `@${l.by}` : ''}</td></tr>`)
      : html`<tr><td colspan="4" class="muted" style="text-align:center;padding:20px">기록이 없습니다.</td></tr>`}
    </tbody></table></div>`);

  main.querySelector('#ap-pick').addEventListener('click', async () => {
    const version = main.querySelector('#ap-version').value.trim();
    const note = main.querySelector('#ap-note').value.trim();
    const publish = main.querySelector('#ap-publish').checked;
    if (!/^\d{1,4}(\.\d{1,4}){0,3}$/.test(version)) { window.dlg.alert('버전을 1.0.1 처럼 적어 주세요.'); return; }
    if (d.releases.some((r) => r.version === version) && !(await window.dlg.confirm(`v${version} 은 이미 올린 적이 있습니다. 같은 버전으로 또 올릴까요?`, '버전 확인'))) return;
    const f = await pickFile('.apk,application/vnd.android.package-archive');
    if (!f) return;
    if (!/\.apk$/i.test(f.name)) { window.dlg.alert('.apk 파일을 골라 주세요.'); return; }
    const prog = main.querySelector('#ap-prog');
    prog.classList.remove('hidden');
    main.querySelector('#ap-pick').disabled = true;
    try {
      await upload(`${A}/app/apk?version=${encodeURIComponent(version)}&note=${encodeURIComponent(note)}&publish=${publish ? 1 : 0}`,
        f, (r) => { prog.querySelector('i').style.width = `${Math.round(r * 100)}%`; });
      toast(publish ? `v${version} 을 올리고 배포했습니다.` : `v${version} 을 올렸습니다(대기).`);
      appTab();
    } catch (err) {
      main.querySelector('#ap-pick').disabled = false;
      prog.classList.add('hidden');
      fail(err);
    }
  });
  main.querySelectorAll('[data-publish]').forEach((b) => b.addEventListener('click', async () => {
    if (!(await window.dlg.confirm(`v${b.dataset.v} 을 배포할까요?\n지금 나가는 버전은 "대기"로 바뀝니다.`, '배포'))) return;
    try { await post(`${A}/app/releases/${b.dataset.publish}/publish`); toast(`v${b.dataset.v} 을 배포했습니다.`); appTab(); } catch (err) { fail(err); }
  }));
  main.querySelectorAll('[data-remove]').forEach((b) => b.addEventListener('click', async () => {
    if (!(await window.dlg.confirm(`v${b.dataset.v} 을 이력에서 지울까요?\n파일도 지워지고 되돌릴 수 없습니다(조작 기록에는 남습니다).`, '지우기', { danger: true, okLabel: '지우기' }))) return;
    try { await del(`${A}/app/releases/${b.dataset.remove}`); toast('지웠습니다.'); appTab(); } catch (err) { fail(err); }
  }));
  main.querySelector('#ap-unpublish')?.addEventListener('click', async () => {
    if (!(await window.dlg.confirm('APK 를 내릴까요?\n앱 설치 창의 다운받기가 "준비 중"으로 바뀝니다. 이력에서 다시 배포할 수 있습니다.', '내리기', { danger: true, okLabel: '내리기' }))) return;
    try { await post(`${A}/app/unpublish`); toast('내렸습니다.'); appTab(); } catch (err) { fail(err); }
  });
}

const VIEWS = { stats, reports, tracks, plays, app: appTab, members, genres };
async function show(t) {
  tab = t;
  history.replaceState(null, '', `/admin/?t=${t}`);
  document.querySelectorAll('#ad-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === t));
  mount(main, html`<div class="loading"><div class="spinner"></div></div>`);
  try { await VIEWS[t](); } catch (err) { mount(main, html`<div class="empty">${err.message}</div>`); }
}
document.getElementById('ad-tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if (b) show(b.dataset.t); });

(async () => {
  let me;
  try { me = (await get('/api/me')).me; } catch (err) { mount(main, html`<div class="empty">${err.message}</div>`); return; }
  if (!me) { location.href = '/login?r=/admin/'; return; }
  if (me.role !== 'ADMIN') { mount(main, html`<div class="empty">관리자만 들어올 수 있습니다.<br><a class="btn" href="/">서비스로</a></div>`); return; }
  show(VIEWS[tab] ? tab : 'stats');
})();
