/* 화면 조각 — 곡 줄 · 카드 · 아래 메뉴(⋯) · 플레이리스트 담기 · 신고 · 곡/플레이리스트 수정 창. */

import { html, mount, raw, ic, avatar, cover, fmtTime, fmtNum, state, isMember, get, post, patch, del, toast, showError, askLogin, share, esc, pickFile, squareJpeg, upload } from './core.js';
import * as player from './player.js';
import { cropImage } from './cropper.js';

// ---------- 곡 목록 ----------
/**
 * 곡 목록을 그리고 줄마다 동작을 붙인다.
 * opts: { numbered, showPlays, playlist: {id, isOwner}, onChange(): 다시 그리기 }
 */
export function trackList(el, tracks, opts = {}) {
  const now = player.current().track;
  mount(el, tracks.length ? html`<div class="tracks">${tracks.map((t, i) => trackRow(t, i, opts, now))}</div>`
    : html`<div class="empty">${opts.emptyText || '곡이 없습니다.'}</div>`);
  el.querySelectorAll('.track').forEach((row) => {
    const i = Number(row.dataset.i);
    const t = tracks[i];
    if (t.unavailable) {
      row.querySelector('[data-act=more]')?.addEventListener('click', () => unavailableMenu(t, opts));
      return;
    }
    const play = () => player.playList(tracks, i);
    row.querySelector('.meta').addEventListener('click', (e) => { if (!e.target.closest('a')) play(); });
    row.querySelector('.thumb')?.addEventListener('click', play);
    row.querySelector('[data-act=like]')?.addEventListener('click', () => toggleLike(t, row));
    row.querySelector('[data-act=more]')?.addEventListener('click', () => trackMenu(t, opts));
  });
  // 재생 중인 줄 칠하기 — 화면을 떠나면 저절로 끊긴다(요소가 사라져도 해가 없다).
  const off = player.subscribe((cur) => {
    if (!el.isConnected) { off(); return; }
    el.querySelectorAll('.track').forEach((row) => row.classList.toggle('now', !!cur && tracks[Number(row.dataset.i)]?.id === cur.id));
  });
}

function trackRow(t, i, opts, now) {
  if (t.unavailable) {
    return html`<div class="track off" data-i="${i}">
      <span class="no">${opts.numbered ? i + 1 : ''}</span>${cover(null, 48)}
      <div class="meta"><div class="t">재생할 수 없는 곡</div><div class="s">주인이 비공개로 바꾸었거나 운영 정책으로 가려진 곡입니다.</div></div>
      <div class="right"><button class="icon-btn" data-act="more" aria-label="메뉴">${ic('more')}</button></div></div>`;
  }
  return html`<div class="track ${now?.id === t.id ? 'now' : ''}" data-i="${i}">
    <span class="no">${opts.numbered ? i + 1 : ''}</span>${cover(t.coverUrl, 48, '', t.id, t.title)}
    <div class="meta">
      <div class="t">${t.title} ${!t.isPublic ? html`<span class="badge lock">${ic('lock')}비공개</span>` : ''} ${t.isHidden ? html`<span class="badge warn">가려짐</span>` : ''}</div>
      <div class="s"><a href="/@${t.owner.handle}">${t.owner.nickname}</a>${t.workType === 'ORIGINAL' ? ' · 자작곡' : t.originalArtist ? ` · 원곡 ${t.originalArtist}` : ''}</div>
    </div>
    <div class="right">
      ${opts.showPlays ? html`<span class="num" title="재생 수">${fmtNum(t.playCount)}회</span>` : ''}
      <button class="icon-btn ${t.liked ? 'liked' : ''}" data-act="like" aria-label="좋아요">${ic(t.liked ? 'heartFill' : 'heart')}</button>
      <span class="dur">${fmtTime(t.durationSec)}</span>
      <button class="icon-btn" data-act="more" aria-label="메뉴">${ic('more')}</button>
    </div></div>`;
}

export async function toggleLike(t, row) {
  if (!isMember()) return askLogin('좋아요는 로그인하면 누를 수 있어요.');
  try {
    const r = t.liked ? await del(`/api/tracks/${t.id}/like`) : await post(`/api/tracks/${t.id}/like`);
    t.liked = r.liked;
    t.likeCount = r.likeCount;
    const b = row?.querySelector('[data-act=like]');
    if (b) { b.classList.toggle('liked', t.liked); mount(b, ic(t.liked ? 'heartFill' : 'heart')); }
    const cur = player.current().track;
    if (cur && cur.id === t.id) { cur.liked = t.liked; player.paintLike(); }
    toast(t.liked ? '좋아요한 곡에 담았습니다.' : '좋아요를 취소했습니다.');
  } catch (err) { showError(err); }
}

// 아래 플레이어의 하트
window.addEventListener('sm:like', (e) => { if (e.detail) toggleLike(e.detail, null); });
// 크게 보기 화면의 "플레이리스트에 담기"
window.addEventListener('sm:addpl', (e) => { if (e.detail) addToPlaylist(e.detail); });

// ---------- 카드 ----------
export function playlistCard(p) {
  return html`<a class="card" href="/playlist/${p.id}">
    <div class="cover-wrap">${cover(p.coverUrl, null, 'cover', p.id, p.title)}</div>
    <div class="t">${p.title} ${!p.isPublic ? html`<span class="badge lock">${ic('lock')}</span>` : ''}</div>
    <div class="s">${p.owner ? `${p.owner.nickname} · ` : ''}${p.trackCount}곡</div></a>`;
}
export function personCard(m) {
  return html`<a class="card person" href="/@${m.handle}">
    ${avatar(m, 150)}
    <div class="t">${m.nickname}</div><div class="s">@${m.handle}${m.trackCount !== undefined ? ` · ${m.trackCount}곡` : ''}</div></a>`;
}
export function trackCard(t, i) {
  return html`<div class="card" data-i="${i}" role="button" tabindex="0">
    <div class="cover-wrap">${cover(t.coverUrl, null, 'cover', t.id, t.title)}<button class="card-play" aria-label="재생">${ic('play')}</button></div>
    <div class="t">${t.title}</div><div class="s">${t.owner.nickname}${t.originalArtist ? ` · ${t.originalArtist}` : ''}</div></div>`;
}
/** 곡 카드 줄 — 누르면 그 곡부터 이어 재생. */
export function trackCards(el, tracks) {
  mount(el, tracks.length ? html`<div class="grid">${tracks.map((t, i) => trackCard(t, i))}</div>` : html`<div class="empty">아직 올라온 곡이 없습니다.</div>`);
  el.querySelectorAll('.card').forEach((c) => {
    const i = Number(c.dataset.i);
    const go = () => player.playList(tracks, i);
    c.addEventListener('click', go);
    c.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  });
}

// ---------- 아래 메뉴 ----------
/** 시트 하나를 연다. build(body) 가 내용을 채운다. 닫으면 resolve. */
export function sheet(content, setup) {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'sheet-backdrop';
    const box = document.createElement('div');
    box.className = 'sheet';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    mount(box, content);
    back.appendChild(box);
    const close = (v) => { document.removeEventListener('keydown', onKey, true); back.remove(); resolve(v); };
    // 위에 알림창 · 자르기 창이 떠 있으면 Esc 는 그쪽 몫이다.
    const onKey = (e) => { if (e.key === 'Escape' && !document.querySelector('.dlg-backdrop, .crop-sheet')) { e.preventDefault(); close(null); } };
    // 메뉴는 바깥을 눌러 닫는다(확인 창이 아니라 고르는 목록이다).
    back.addEventListener('click', (e) => { if (e.target === back) close(null); });
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(back);
    setup?.(box, close);
    box.querySelector('[autofocus]')?.focus();
  });
}

const item = (act, icon, label, cls = '') => html`<button class="item ${cls}" data-act="${act}">${ic(icon)}<span>${label}</span></button>`;

export async function trackMenu(t, opts = {}) {
  const mine = t.isMine;
  const inPl = opts.playlist;
  await sheet(html`
    <div class="head">${cover(t.coverUrl, 48, '', t.id, t.title)}<div><div class="t">${t.title}</div><div class="s">${t.owner.nickname}${t.originalArtist ? ` · 원곡 ${t.originalArtist}` : ''}</div></div></div>
    ${item('queue', 'queue', '재생 목록에 추가')}
    ${item('add', 'plus', '플레이리스트에 담기')}
    ${item('open', 'music', '곡 정보')}
    ${item('owner', 'user', `${t.owner.nickname}님 프로필`)}
    ${item('share', 'share', '공유하기')}
    ${inPl?.isOwner ? item('remove', 'close', '이 플레이리스트에서 빼기', 'danger') : ''}
    ${mine ? item('edit', 'edit', '곡 정보 수정') : ''}
    ${mine ? item('delete', 'trash', '곡 삭제', 'danger') : ''}
    ${!mine ? item('report', 'flag', '신고하기') : ''}
  `, (box, close) => {
    box.querySelectorAll('.item').forEach((b) => b.addEventListener('click', async () => {
      const act = b.dataset.act;
      close(act);
      if (act === 'queue') player.enqueue(t);
      else if (act === 'add') addToPlaylist(t);
      else if (act === 'open') go(`/track/${t.id}`);
      else if (act === 'owner') go(`/@${t.owner.handle}`);
      else if (act === 'share') share(`/track/${t.id}`, t.title);
      else if (act === 'remove') {
        try { await del(`/api/playlists/${inPl.id}/tracks/${t.id}`); toast('플레이리스트에서 뺐습니다.'); opts.onChange?.(); } catch (err) { showError(err); }
      } else if (act === 'edit') { if (await editTrack(t)) opts.onChange?.(); }
      else if (act === 'delete') { if (await deleteTrack(t)) opts.onChange?.(); }
      else if (act === 'report') report('TRACK', t.id, t.title);
    }));
  });
}

async function unavailableMenu(t, opts) {
  if (!opts.playlist?.isOwner) return;
  if (await window.dlg.confirm('재생할 수 없게 된 곡입니다.\n이 플레이리스트에서 뺄까요?', '재생할 수 없는 곡', { okLabel: '빼기' })) {
    try { await del(`/api/playlists/${opts.playlist.id}/tracks/${t.id}`); opts.onChange?.(); } catch (err) { showError(err); }
  }
}

export const go = (path) => window.dispatchEvent(new CustomEvent('sm:go', { detail: path }));

// ---------- 플레이리스트에 담기 ----------
export async function addToPlaylist(t) {
  if (!isMember()) return askLogin('플레이리스트는 로그인하면 만들 수 있어요.');
  let lists;
  try { lists = await get(`/api/me/playlists?trackId=${t.id}`); } catch (err) { return showError(err); }
  await sheet(html`
    <div class="head">${cover(t.coverUrl, 48, '', t.id, t.title)}<div><div class="t">플레이리스트에 담기</div><div class="s">${t.title}</div></div></div>
    <button class="item" data-act="new">${ic('plus')}<span class="grow">새 플레이리스트 만들고 담기</span></button>
    ${lists.map((p) => html`<button class="item" data-id="${p.id}">${cover(p.coverUrl, 40, '', p.id, p.title)}<span class="grow"><div>${p.title}</div><div class="s">${p.trackCount}곡${!p.isPublic ? ' · 비공개' : ''}</div></span>${p.containsTrack ? html`<span class="check-mark">${ic('check')}</span>` : ''}</button>`)}
  `, (box, close) => {
    box.querySelector('[data-act=new]').addEventListener('click', async () => {
      close();
      const made = await editPlaylist(null, { trackId: t.id });
      if (made) toast('새 플레이리스트에 담았습니다.');
    });
    box.querySelectorAll('[data-id]').forEach((b) => b.addEventListener('click', async () => {
      const p = lists.find((x) => x.id === Number(b.dataset.id));
      close();
      try {
        if (p.containsTrack) {
          await del(`/api/playlists/${p.id}/tracks/${t.id}`);
          toast(`'${p.title}'에서 뺐습니다.`);
        } else {
          const r = await post(`/api/playlists/${p.id}/tracks`, { trackId: t.id });
          toast(r.already ? '이미 담긴 곡입니다.' : `'${p.title}'에 담았습니다.`);
        }
        state.myPlaylists = null;
        window.dispatchEvent(new Event('sm:playlists'));
      } catch (err) { showError(err); }
    }));
  });
}

// ---------- 플레이리스트 만들기 · 수정 ----------
/** p 가 null 이면 새로 만든다. 만들거나 고쳤으면 id, 취소면 null. */
export function editPlaylist(p, { trackId } = {}) {
  return sheet(html`
    <div class="head"><div><div class="t">${p ? '플레이리스트 수정' : '새 플레이리스트'}</div></div></div>
    <div class="body">
      <div class="field"><label for="pl-title">이름</label><input class="input" id="pl-title" maxlength="60" value="${p?.title || ''}" autofocus placeholder="예: 비 오는 날 부른 노래"></div>
      <div class="field"><label for="pl-desc">설명 <span class="muted small">(선택)</span></label><textarea class="input" id="pl-desc" maxlength="500" rows="3">${p?.description || ''}</textarea></div>
      <label class="switch"><span><b>공개</b><div class="muted small">끄면 나만 볼 수 있고 검색 · 프로필에 나오지 않습니다.</div></span><input type="checkbox" id="pl-public" ${p && !p.isPublic ? '' : 'checked'}></label>
    </div>
    <div class="foot"><button class="btn ghost" data-act="cancel">취소</button><button class="btn primary" data-act="save">${p ? '저장' : '만들기'}</button></div>
  `, (box, close) => {
    box.querySelector('[data-act=cancel]').onclick = () => close(null);
    const save = async () => {
      const body = { title: box.querySelector('#pl-title').value, description: box.querySelector('#pl-desc').value, isPublic: box.querySelector('#pl-public').checked };
      try {
        if (p) { await patch(`/api/playlists/${p.id}`, body); close(p.id); }
        else { const r = await post('/api/playlists', { ...body, trackId }); close(r.id); }
        state.myPlaylists = null;
        window.dispatchEvent(new Event('sm:playlists'));
      } catch (err) { showError(err); }
    };
    box.querySelector('[data-act=save]').onclick = save;
    box.querySelector('#pl-title').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
  });
}

// ---------- 곡 수정 · 삭제 ----------
/** 필수 항목 표시(항목명 옆). */
export const req = () => html`<span class="req">필수</span>`;

/** 장르는 필수 — 아직 장르가 없는 옛 곡만 "장르 고르기" 빈 칸이 보인다. */
export function genreOptions(selected) {
  const has = state.genres.some((g) => g.id === Number(selected));
  return html`${has ? '' : html`<option value="" selected disabled>장르 고르기</option>`}${state.genres.map((g) => html`<option value="${g.id}" ${Number(selected) === g.id ? 'selected' : ''}>${g.name}</option>`)}`;
}

export function editTrack(t) {
  return sheet(html`
    <div class="head">${cover(t.coverUrl, 48, '', t.id, t.title)}<div><div class="t">곡 정보 수정</div><div class="s">${t.title}</div></div></div>
    <div class="body">
      <div class="field"><label for="tr-title">곡 제목 ${req()}</label><input class="input" id="tr-title" maxlength="100" value="${t.title}" autofocus></div>
      <div class="field"><span class="label">어떤 곡인가요? ${req()}</span>
        <div class="seg two" id="tr-work">
          <button type="button" data-w="COVER" class="${t.workType !== 'ORIGINAL' ? 'on' : ''}">커버곡</button>
          <button type="button" data-w="ORIGINAL" class="${t.workType === 'ORIGINAL' ? 'on' : ''}">자작곡</button>
        </div></div>
      <div id="tr-orig" class="orig-fields ${t.workType === 'ORIGINAL' ? 'hidden' : ''}">
        <div class="row2">
          <div class="field"><label for="tr-otitle">원곡 제목 <span class="muted small">(선택)</span></label><input class="input" id="tr-otitle" maxlength="100" value="${t.originalTitle || ''}"></div>
          <div class="field"><label for="tr-artist">원곡 가수 <span class="muted small">(선택)</span></label><input class="input" id="tr-artist" maxlength="100" value="${t.originalArtist || ''}"></div>
        </div>
        <details class="more-fields" ${t.lyricist || t.composer ? 'open' : ''}><summary>작사 · 작곡도 적기 <span class="muted">(선택)</span></summary>
          <div class="row2">
            <div class="field"><label for="tr-lyr">작사</label><input class="input" id="tr-lyr" maxlength="100" value="${t.lyricist || ''}"></div>
            <div class="field"><label for="tr-comp">작곡</label><input class="input" id="tr-comp" maxlength="100" value="${t.composer || ''}"></div>
          </div></details>
      </div>
      <div class="field"><label for="tr-genre">장르 ${req()}</label><select class="input" id="tr-genre">${genreOptions(t.genreId)}</select></div>
      <div class="field"><label for="tr-desc">설명 <span class="muted small">(선택)</span></label><textarea class="input" id="tr-desc" maxlength="1000" rows="3">${t.description || ''}</textarea></div>
      <label class="switch"><span><b>공개</b><div class="muted small">끄면 나만 듣습니다. 남의 플레이리스트에 담긴 곳에서도 재생할 수 없게 됩니다.</div></span><input type="checkbox" id="tr-public" ${t.isPublic ? 'checked' : ''}></label>
      <div class="field"><span class="label">표지</span><div class="actions" style="margin:0;justify-content:flex-start"><button class="btn sm" data-act="cover">${ic('image')}표지 바꾸기</button>${t.coverUrl ? html`<button class="btn sm ghost" data-act="uncover">표지 지우기</button>` : ''}</div></div>
    </div>
    <div class="foot"><button class="btn ghost" data-act="cancel">취소</button><button class="btn primary" data-act="save">저장</button></div>
  `, (box, close) => {
    box.querySelector('[data-act=cancel]').onclick = () => close(false);
    let workType = t.workType === 'ORIGINAL' ? 'ORIGINAL' : 'COVER';
    box.querySelector('#tr-work').addEventListener('click', (e) => {
      const b = e.target.closest('[data-w]');
      if (!b) return;
      workType = b.dataset.w;
      box.querySelectorAll('#tr-work button').forEach((x) => x.classList.toggle('on', x === b));
      box.querySelector('#tr-orig').classList.toggle('hidden', workType !== 'COVER');
    });
    box.querySelector('[data-act=cover]').onclick = async () => {
      const f = await pickFile('image/*');
      if (!f) return;
      try {
        const blob = await cropImage(f, { size: 800, title: '곡 표지 자르기' });
        if (!blob) return;
        await upload(`/api/tracks/${t.id}/cover`, blob);
        toast('표지를 바꿨습니다.');
        close(true);
      } catch (err) { showError(err); }
    };
    box.querySelector('[data-act=uncover]')?.addEventListener('click', async () => {
      try { await del(`/api/tracks/${t.id}/cover`); close(true); } catch (err) { showError(err); }
    });
    box.querySelector('[data-act=save]').onclick = async () => {
      const isPublic = box.querySelector('#tr-public').checked;
      const val = (id) => box.querySelector(id).value.trim();
      const work = workType === 'COVER'
        ? { workType, originalTitle: val('#tr-otitle'), originalArtist: val('#tr-artist'), lyricist: val('#tr-lyr'), composer: val('#tr-comp') }
        : { workType };
      if (!box.querySelector('#tr-title').value.trim()) return window.dlg.alert('곡 제목을 넣어 주세요.');
      if (!box.querySelector('#tr-genre').value) return window.dlg.alert('장르를 골라 주세요.');
      try {
        await patch(`/api/tracks/${t.id}`, {
          title: box.querySelector('#tr-title').value, ...work,
          genreId: box.querySelector('#tr-genre').value || null, description: box.querySelector('#tr-desc').value, isPublic,
        });
        toast('저장했습니다.');
        close(true);
      } catch (err) { showError(err); }
    };
  });
}

export async function deleteTrack(t) {
  const ok = await window.dlg.confirm(`'${t.title}' 곡을 삭제할까요?\n다른 사람의 플레이리스트에 담긴 것도 함께 사라지고, 되돌릴 수 없습니다.`, '곡 삭제', { danger: true, okLabel: '삭제' });
  if (!ok) return false;
  try {
    await del(`/api/tracks/${t.id}`);
    player.forget(t.id);
    toast('곡을 삭제했습니다.');
    return true;
  } catch (err) { showError(err); return false; }
}

// ---------- 신고 ----------
const REASONS = [['COPYRIGHT', '저작권 침해'], ['ABUSE', '욕설 · 혐오 · 부적절한 내용'], ['SPAM', '스팸 · 광고'], ['ETC', '기타']];
export function report(targetType, targetId, label) {
  return sheet(html`
    <div class="head"><div><div class="t">신고하기</div><div class="s">${label}</div></div></div>
    <div class="body">
      <div class="field"><span class="label">사유</span><div class="chips">${REASONS.map(([k, n], i) => html`<button class="chip ${i === 0 && !isMember() ? 'on' : ''}" data-r="${k}">${n}</button>`)}</div></div>
      <div class="field"><label for="rp-detail">내용</label><textarea class="input" id="rp-detail" maxlength="2000" rows="4" placeholder="저작권 신고는 권리자 정보와 원저작물을 적어 주세요."></textarea></div>
      ${!isMember() ? html`<div class="field"><label for="rp-contact">연락처(이메일)</label><input class="input" id="rp-contact" maxlength="200"></div>` : ''}
      <div class="muted small">비로그인은 저작권 신고만 할 수 있습니다. 자세한 절차는 <a href="/copyright/" style="text-decoration:underline">저작권 신고 안내</a>를 보세요.</div>
    </div>
    <div class="foot"><button class="btn ghost" data-act="cancel">취소</button><button class="btn primary" data-act="send">신고</button></div>
  `, (box, close) => {
    let reason = isMember() ? null : 'COPYRIGHT';
    box.querySelectorAll('[data-r]').forEach((c) => c.addEventListener('click', () => {
      reason = c.dataset.r;
      box.querySelectorAll('[data-r]').forEach((x) => x.classList.toggle('on', x === c));
    }));
    box.querySelector('[data-act=cancel]').onclick = () => close(false);
    box.querySelector('[data-act=send]').onclick = async () => {
      if (!reason) return window.dlg.alert('신고 사유를 골라 주세요.');
      try {
        await post('/api/reports', { targetType, targetId, reason, detail: box.querySelector('#rp-detail').value, contact: box.querySelector('#rp-contact')?.value });
        close(true);
        window.dlg.alert('신고를 접수했습니다. 운영자가 확인한 뒤 조치합니다.', '신고 접수');
      } catch (err) { showError(err); }
    };
  });
}

export { raw, esc };
