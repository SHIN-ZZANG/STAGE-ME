/* 둘러보기 화면 — 홈 · 검색 · 프로필(/@handle) · 플레이리스트 · 곡 · 보관함 · 찾을 수 없음. */

import { html, mount, ic, avatar, cover, fmtTime, fmtNum, fmtTotal, fmtDate, state, isMember, get, post, put, del, toast, showError, askLogin, share, pickFile, squareJpeg, upload, debounce } from './core.js';
import * as player from './player.js';
import { banner as installBanner } from './install.js';
import { cropImage } from './cropper.js';
import { inviteMusician, INVITE_TEXT } from './share.js';
import { channelLinks } from './channels.js';
import { trackList, trackCards, playlistCard, personCard, editPlaylist, editTrack, deleteTrack, addToPlaylist, toggleLike, report, sheet, go } from './components.js';

const loading = () => html`<div class="loading"><div class="spinner"></div></div>`;
const $ = (root, sel) => root.querySelector(sel);

export function notFound(view, msg = '찾을 수 없는 페이지입니다.') {
  document.title = '찾을 수 없습니다 — STAGE-ME';
  mount(view, html`<div class="empty" style="margin-top:40px"><h2 style="color:var(--text);margin:0 0 6px">${msg}</h2>
    <div>비공개로 바뀌었거나 삭제되었을 수 있습니다.</div><a class="btn" href="/">홈으로</a></div>`);
}

// ---------- 홈 ----------
const FEW = 5;
export async function home(view) {
  document.title = 'STAGE-ME — 내가 부른 노래로 만드는 나만의 음악앱';
  let genre = Number(new URLSearchParams(location.search).get('genre')) || 0;
  mount(view, html`
    <div id="install-banner"></div>
    <div class="home" id="home">
      <div class="home-col">
        <div id="feature"></div>
        <div id="cta"></div>
        <div class="chips scroll" id="genres"></div>
        <section class="section" id="sec-latest"><div class="section-head"><h2>최신 음악</h2></div><div id="latest"></div></section>
      </div>
      <div class="home-col">
        <section class="section" id="sec-chart"><div class="section-head"><h2>인기 차트</h2><button class="pill" id="chart-play">${ic('play')}전체 듣기</button></div><div class="chart" id="popular">${loading()}</div></section>
        <section class="section" id="sec-people"><div class="section-head"><h2>새 뮤지션</h2></div><div id="creators"></div>
          <div class="cta"><div><b>듣고 싶은 커버가 없나요?</b><span>부른 분을 초대해 보세요. <a class="link" href="/invite">초대 안내</a></span></div><button class="btn" id="home-invite">초대하기</button></div></section>
      </div>
    </div>`);
  let chart = [];
  $(view, '#chart-play').onclick = () => player.playList(chart, 0);
  $(view, '#home-invite').onclick = inviteMusician;

  // 휴대폰에서 한 번 보이는 "앱으로 듣기" 설치 띠
  installBanner($(view, '#install-banner'));

  const paintGenres = () => mount($(view, '#genres'), html`<button class="chip ${!genre ? 'on' : ''}" data-g="0">전체</button>${state.genres.map((g) => html`<button class="chip ${genre === g.id ? 'on' : ''}" data-g="${g.id}">${g.name}</button>`)}`);
  paintGenres();
  $(view, '#genres').addEventListener('click', (e) => {
    const b = e.target.closest('[data-g]');
    if (!b) return;
    genre = Number(b.dataset.g);
    history.replaceState(null, '', genre ? `/?genre=${genre}` : '/');
    paintGenres();
    load();
  });

  // 맨 위 큰 자리 — 지금 1위 곡(없으면 가장 새 곡)
  function paintFeature(d) {
    const el = $(view, '#feature');
    const t = d.popular[0] || d.latest[0];
    if (!t) { mount(el, ''); return; }
    mount(el, html`<section class="feature">
      ${cover(t.coverUrl, null, 'bg', t.id)}
      <div class="in"><div class="txt"><div class="k">${d.popular[0] ? '지금 인기 있는 노래' : '새로 올라온 노래'}</div>
        <h1><a href="/track/${t.id}">${t.title}</a></h1>
        <div class="s"><a href="/@${t.owner.handle}">${t.owner.nickname}</a>${t.workType === 'ORIGINAL' ? ' · 자작곡' : t.originalArtist ? ` · 원곡 ${t.originalArtist}` : ''}</div></div>
      <button class="play-fab" aria-label="${t.title} 재생">${ic('play')}</button></div></section>`);
    $(el, '.play-fab').onclick = () => (d.popular[0] ? player.playList(chart, 0) : player.playList(d.latest, 0));
  }
  function paintCta(few) {
    mount($(view, '#cta'), state.me && !few ? '' : html`<section class="cta"><div><b>${state.me ? '내 노래도 올려 볼까요?' : '내가 부른 노래로 만드는 나만의 음악앱'}</b>
      <span>${state.me ? '음원이나 영상 파일이면 됩니다.' : '직접 부른 노래를 올리고 플레이리스트로 들으세요.'}</span></div>
      ${state.me ? html`<a class="btn primary" href="/upload">곡 올리기</a>` : html`<a class="btn kakao" href="/login" aria-label="카카오로 시작하기">${ic('kakao')}시작하기</a>`}</section>`);
  }

  async function load() {
    let d;
    try { d = await get(`/api/home${genre ? `?genre=${genre}` : ''}`); } catch (err) { mount($(view, '#popular'), html`<div class="empty">${err.message}</div>`); return; }
    if (!view.isConnected) return;
    chart = d.popular.slice(0, 10);
    // 곡이 몇 개 없을 때는 순위 · 장르가 허전하다 — 큰 표지와 목록만 보인다.
    const few = !genre && d.latest.length < FEW;
    $(view, '#home').classList.toggle('few', few);
    paintFeature(d);
    paintCta(few);
    $(view, '#chart-play').hidden = !chart.length;
    trackList($(view, '#popular'), chart, { numbered: true, showPlays: true, emptyText: '아직 인기 곡이 없습니다. 첫 곡을 올려 보세요!' });
    if (few) trackList($(view, '#latest'), d.latest, { emptyText: '아직 올라온 곡이 없습니다. 첫 곡을 올려 보세요!' });
    else trackCards($(view, '#latest'), d.latest);
    mount($(view, '#creators'), d.creators.length ? html`<div class="grid row-scroll">${d.creators.map(personCard)}</div>` : html`<div class="empty">아직 뮤지션이 없습니다.</div>`);
  }
  load();
}

// ---------- 검색 ----------
export async function search(view) {
  const params = new URLSearchParams(location.search);
  let q = params.get('q') || '';
  let type = params.get('type') || 'all';
  document.title = q ? `${q} — 검색 | STAGE-ME` : '검색 — STAGE-ME';
  mount(view, html`
    <form class="searchbox" id="s-form" style="width:100%;max-width:none;margin:8px 0 6px" role="search">${ic('search')}<input type="search" name="q" value="${q}" placeholder="닉네임 · 계정명 · 플레이리스트 · 곡" autocomplete="off" autofocus></form>
    <div class="tabbar" id="s-tabs">${[['all', '전체'], ['people', '사람'], ['playlists', '플레이리스트'], ['tracks', '곡']].map(([k, n]) => html`<button data-t="${k}" class="${type === k ? 'on' : ''}">${n}</button>`)}</div>
    <div id="s-out"></div>`);
  const out = $(view, '#s-out');
  const input = $(view, 'input');
  // 검색 칸을 고르면 위쪽 검색 칸과 같은 값으로
  const top = document.querySelector('#top-search input');
  if (top) top.value = q;

  async function run() {
    history.replaceState(null, '', `/search${q ? `?q=${encodeURIComponent(q)}${type !== 'all' ? `&type=${type}` : ''}` : ''}`);
    if (!q.trim()) { mount(out, html`<div class="empty">닉네임이나 계정명(@아이디), 플레이리스트 이름, 곡 제목으로 찾아 보세요.<br><span class="small">비공개 계정 · 비공개 플레이리스트는 검색되지 않습니다.</span></div>`); return; }
    mount(out, loading());
    let d;
    try { d = await get(`/api/search?q=${encodeURIComponent(q)}&type=${type}`); } catch (err) { mount(out, html`<div class="empty">${err.message}</div>`); return; }
    if (d.q !== q.trim().slice(0, 50) && d.q !== q) return; // 늦게 온 옛 결과
    const none = !d.people.length && !d.playlists.length && !d.tracks.length;
    if (none) {
      mount(out, html`<div class="empty">'${q}' 검색 결과가 없습니다.<br><span class="small">듣고 싶은 커버가 있다면 부른 분을 초대해 보세요.</span><br><button class="btn" id="s-invite">뮤지션 초대하기</button></div>`);
      $(out, '#s-invite').onclick = inviteMusician;
      return;
    }
    mount(out, html`
      ${d.people.length ? html`<section class="section"><div class="section-head"><h2>사람</h2>${type === 'all' ? html`<a href="#" data-more="people">더 보기</a>` : ''}</div><div class="grid">${d.people.map(personCard)}</div></section>` : ''}
      ${d.playlists.length ? html`<section class="section"><div class="section-head"><h2>플레이리스트</h2>${type === 'all' ? html`<a href="#" data-more="playlists">더 보기</a>` : ''}</div><div class="grid">${d.playlists.map(playlistCard)}</div></section>` : ''}
      ${d.tracks.length ? html`<section class="section"><div class="section-head"><h2>곡</h2>${type === 'all' ? html`<a href="#" data-more="tracks">더 보기</a>` : ''}</div><div id="s-tracks"></div></section>` : ''}`);
    if (d.tracks.length) trackList($(out, '#s-tracks'), d.tracks, { showPlays: true });
    out.querySelectorAll('[data-more]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); setType(a.dataset.more); }));
  }
  function setType(t) {
    type = t;
    view.querySelectorAll('#s-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === t));
    run();
  }
  $(view, '#s-tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-t]'); if (b) setType(b.dataset.t); });
  const live = debounce(() => { q = input.value; run(); }, 300);
  input.addEventListener('input', live);
  $(view, '#s-form').addEventListener('submit', (e) => { e.preventDefault(); q = input.value; run(); });
  run();
}

// ---------- 뮤지션 초대 ----------
/* 초대받은 사람이 여는 화면(비로그인 가능). 유튜브 링크는 받지 않으므로, 본인 영상을 스튜디오에서 받아 파일로 올리게 안내한다. */
export function invite(view) {
  document.title = '뮤지션 초대 — STAGE-ME';
  const L = state.limits;
  mount(view, html`<div class="invite">
    <h1 class="page">직접 부른 노래를 STAGE-ME에 올려 보세요</h1>
    <p>STAGE-ME는 뮤지션이 직접 부른 노래를 올리는 음악앱입니다. 올린 노래는 플레이리스트에 담아 화면을 끄고도 들을 수 있습니다.</p>
    <a class="btn primary lg" href="${isMember() ? '/upload' : '/login?r=/upload'}">${isMember() ? '곡 올리기' : '시작하고 곡 올리기'}</a>

    <h2>올리는 방법</h2>
    <ol>
      <li>카카오로 시작하고 닉네임과 계정명을 정합니다.</li>
      <li>곡 올리기에서 음원이나 영상 파일을 고릅니다. 영상은 소리만 뽑아 음원으로 저장합니다.</li>
      <li>곡 제목을 적고 커버곡인지 자작곡인지 고릅니다. 커버곡은 원곡 제목과 가수도 적습니다.</li>
    </ol>
    <p class="small muted">파일 하나에 ${L.mediaMB}MB, ${L.maxMinutes}분까지 올릴 수 있습니다.</p>

    <h2>유튜브에 올린 내 노래라면</h2>
    <p>유튜브 주소로는 올릴 수 없습니다. 원본 파일이 있으면 그대로 올리고, 없으면 PC에서 내 영상을 내려받아 올리세요.</p>
    <ol>
      <li>유튜브 스튜디오(studio.youtube.com)에서 콘텐츠를 엽니다.</li>
      <li>영상의 ⋮ 메뉴에서 다운로드를 누릅니다.</li>
      <li>받은 mp4 파일을 곡 올리기에서 고릅니다.</li>
    </ol>
    <p class="small muted">본인이 직접 부른 노래만 올려 주세요. 반주(MR)도 사용해도 되는 것이어야 합니다.</p>

    <h2>다른 뮤지션 초대하기</h2>
    <p>듣고 싶은 커버를 부른 분에게 아래 문구를 보내 보세요.</p>
    <blockquote>${INVITE_TEXT}</blockquote>
    <button class="btn" id="iv-send">${ic('share')}초대 문구 보내기</button>
  </div>`);
  $(view, '#iv-send').onclick = inviteMusician;
}

// ---------- 프로필 ----------
export async function profile(view, handle) {
  mount(view, loading());
  let d;
  try { d = await get(`/api/members/${encodeURIComponent(handle)}`); } catch (err) {
    if (err.status === 404) return notFound(view, '찾을 수 없는 계정입니다.');
    return showError(err);
  }
  const m = d.member;
  document.title = `${m.nickname} (@${m.handle}) — STAGE-ME`;
  let tab = 'playlists';
  mount(view, html`
    <section class="hero">
      ${avatar(m, 220, 'art')}
      <div class="info">
        <div class="kind">뮤지션 ${m.isPrivate ? html`<span class="badge lock">${ic('lock')}비공개 계정</span>` : ''}</div>
        <h1>${m.nickname}</h1>
        <div class="line"><span>@${m.handle}</span>${d.genres.map((g) => html`<span class="chip static">${g.name}</span>`)}</div>
        ${m.bio ? html`<p class="bio">${m.bio}</p>` : ''}
        ${channelLinks(m.channels, m.nickname) || (d.isMe ? html`<div class="channels"><a class="chip" href="/settings">${ic('plus')}내 채널 추가</a></div>` : '')}
        <div class="stats">
          <div><b>${fmtNum(d.tracks.length)}</b><span>곡</span></div>
          <div><b id="pf-followers">${fmtNum(d.counts.followers)}</b><span>팔로워</span></div>
          <div><b>${fmtNum(d.counts.following)}</b><span>팔로잉</span></div>
          <div><b>${fmtNum(d.counts.likes)}</b><span>받은 좋아요</span></div>
        </div>
      </div>
    </section>
    <div class="actions">
      <button class="btn primary play-btn" id="pf-play">${ic('play')}전체 듣기</button>
      <button class="icon-btn" id="pf-shuffle" aria-label="셔플 재생">${ic('shuffle')}</button>
      ${d.isMe ? html`<a class="btn ghost" href="/settings">${ic('edit')}프로필 편집</a><a class="btn ghost" href="/upload">${ic('upload')}곡 올리기</a>`
        : html`<button class="btn ${d.following ? 'ghost' : 'primary'}" id="pf-follow">${d.following ? '팔로잉' : '팔로우'}</button>`}
      <button class="icon-btn" id="pf-share" aria-label="공유">${ic('share')}</button>
      ${!d.isMe ? html`<button class="icon-btn" id="pf-report" aria-label="신고">${ic('flag')}</button>` : ''}
    </div>
    ${m.isPrivate && d.isMe ? html`<div class="box small muted" style="margin-bottom:12px">${ic('lock')} 비공개 계정입니다. 나만 이 화면을 볼 수 있고, 검색에도 나오지 않습니다. <a href="/settings" style="text-decoration:underline">설정</a>에서 바꿀 수 있습니다.</div>` : ''}
    <div class="tabbar" id="pf-tabs"><button data-t="playlists" class="on">플레이리스트 ${d.playlists.length}</button><button data-t="tracks">곡 ${d.tracks.length}</button></div>
    <div id="pf-body"></div>`);

  const body = $(view, '#pf-body');
  const paint = () => {
    if (tab === 'playlists') {
      mount(body, d.playlists.length ? html`<div class="grid">${d.playlists.map(playlistCard)}${d.isMe ? html`<button class="card" id="pf-newpl" style="border:1px dashed var(--line);display:grid;place-items:center;min-height:180px;color:var(--muted)">${ic('plus')}<span>새 플레이리스트</span></button>` : ''}</div>`
        : html`<div class="empty">아직 플레이리스트가 없습니다.${d.isMe ? html`<br><button class="btn primary" id="pf-newpl">새 플레이리스트</button>` : ''}</div>`);
      $(body, '#pf-newpl')?.addEventListener('click', async () => { const id = await editPlaylist(null); if (id) go(`/playlist/${id}`); });
    } else {
      trackList(body, d.tracks, { numbered: true, showPlays: true, emptyText: d.isMe ? '아직 올린 곡이 없습니다. 첫 곡을 올려 보세요!' : '아직 공개한 곡이 없습니다.', onChange: () => profile(view, handle) });
    }
  };
  paint();
  $(view, '#pf-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-t]');
    if (!b) return;
    tab = b.dataset.t;
    view.querySelectorAll('#pf-tabs button').forEach((x) => x.classList.toggle('on', x === b));
    paint();
  });
  $(view, '#pf-play').onclick = () => player.playList(d.tracks, 0);
  $(view, '#pf-shuffle').onclick = () => player.playList(d.tracks, 0, { shuffle: true });
  $(view, '#pf-share').onclick = () => share(`/@${m.handle}`, `${m.nickname} — STAGE-ME`);
  $(view, '#pf-report')?.addEventListener('click', () => (isMember() ? report('MEMBER', m.id, `${m.nickname} @${m.handle}`) : askLogin('신고는 로그인하면 할 수 있어요.')));
  const fb = $(view, '#pf-follow');
  fb?.addEventListener('click', async () => {
    if (!isMember()) return askLogin('팔로우는 로그인하면 할 수 있어요.');
    try {
      const r = d.following ? await del(`/api/members/${m.handle}/follow`) : await post(`/api/members/${m.handle}/follow`);
      d.following = r.following;
      fb.textContent = r.following ? '팔로잉' : '팔로우';
      fb.className = `btn ${r.following ? 'ghost' : 'primary'}`;
      $(view, '#pf-followers').textContent = fmtNum(r.followers);
    } catch (err) { showError(err); }
  });
}

// ---------- 플레이리스트 ----------
export async function playlist(view, id) {
  mount(view, loading());
  let p;
  try { p = await get(`/api/playlists/${id}`); } catch (err) {
    if (err.status === 404) return notFound(view, '찾을 수 없는 플레이리스트입니다.');
    return showError(err);
  }
  document.title = `${p.title} — ${p.owner.nickname} | STAGE-ME`;
  // 주인에게는 재생할 수 없는 곡의 자리도 순서대로 끼워 보인다.
  const rows = [...p.tracks, ...p.unavailable].sort((a, b) => a.position - b.position);
  let ordering = false;

  mount(view, html`
    <section class="hero">
      ${cover(p.coverUrl, null, 'art', p.id, p.title)}
      <div class="info">
        <div class="kind">플레이리스트 ${!p.isPublic ? html`<span class="badge lock">${ic('lock')}비공개</span>` : ''}</div>
        <h1>${p.title}</h1>
        <div class="line"><a class="owner" href="/@${p.owner.handle}">${avatar(p.owner, 24)}${p.owner.nickname}</a><span class="dot"></span><span>${p.tracks.length}곡</span>${p.totalSec ? html`<span class="dot"></span><span>${fmtTotal(p.totalSec)}</span>` : ''}</div>
        ${p.description ? html`<p class="bio">${p.description}</p>` : ''}
      </div>
    </section>
    <div class="pl-bar">
      <div class="acts">
        ${p.isOwner ? html`<a class="act" href="/upload?playlist=${p.id}">${ic('plus')}곡 추가하기</a>` : ''}
        <button class="act" id="pl-share">${ic('share')}공유</button>
        ${p.isOwner ? html`<button class="act" id="pl-more">${ic('more')}더보기</button>` : html`<button class="act" id="pl-report">${ic('flag')}신고</button>`}
      </div>
      <div class="plays">
        <button class="btn primary" id="pl-play">${ic('play')}전체 듣기</button>
        <button class="btn ghost" id="pl-shuffle">${ic('shuffle')}셔플</button>
      </div>
    </div>
    ${p.isOwner && !p.isPublic ? html`<div class="box small muted" style="margin-bottom:12px">비공개 플레이리스트입니다. 나만 볼 수 있고 검색 · 프로필에 나오지 않습니다.</div>` : ''}
    <div id="pl-tracks"></div>`);

  const listEl = $(view, '#pl-tracks');
  const reload = () => playlist(view, id);
  const paintList = () => {
    if (!ordering) {
      trackList(listEl, rows, { numbered: true, playlist: { id: p.id, isOwner: p.isOwner }, onChange: reload,
        emptyText: p.isOwner ? '아직 담긴 곡이 없습니다. 곡 메뉴(⋯)의 "플레이리스트에 담기"로 담거나 새 곡을 올려 담아 보세요.' : '담긴 곡이 없습니다.' });
      return;
    }
    mount(listEl, html`<div class="box small" style="margin-bottom:10px">화살표로 순서를 바꾼 뒤 <b>순서 저장</b>을 누르세요.</div>
      <div class="tracks">${rows.map((t, i) => html`<div class="track ${t.unavailable ? 'off' : ''}" data-i="${i}">
        <span class="no">${i + 1}</span>${cover(t.coverUrl, 48, '', t.id, t.title)}
        <div class="meta"><div class="t">${t.unavailable ? '재생할 수 없는 곡' : t.title}</div><div class="s">${t.owner?.nickname || ''}</div></div>
        <div class="right"><button class="icon-btn" data-mv="-1" aria-label="위로">${ic('up')}</button><button class="icon-btn" data-mv="1" aria-label="아래로">${ic('down')}</button></div></div>`)}</div>
      <div class="actions" style="margin-top:14px"><button class="btn primary" id="ord-save">순서 저장</button><button class="btn ghost" id="ord-cancel">취소</button></div>`);
    listEl.querySelectorAll('[data-mv]').forEach((b) => b.addEventListener('click', () => {
      const i = Number(b.closest('.track').dataset.i);
      const j = i + Number(b.dataset.mv);
      if (j < 0 || j >= rows.length) return;
      [rows[i], rows[j]] = [rows[j], rows[i]];
      paintList();
    }));
    $(listEl, '#ord-cancel').onclick = reload;
    $(listEl, '#ord-save').onclick = async () => {
      try { await put(`/api/playlists/${p.id}/order`, { trackIds: rows.map((t) => t.id) }); toast('순서를 저장했습니다.'); reload(); } catch (err) { showError(err); }
    };
  };
  paintList();

  $(view, '#pl-play').onclick = () => player.playList(p.tracks, 0);
  $(view, '#pl-shuffle').onclick = () => player.playList(p.tracks, 0, { shuffle: true });
  $(view, '#pl-share').onclick = () => share(`/playlist/${p.id}`, p.title);
  $(view, '#pl-report')?.addEventListener('click', () => (isMember() ? report('PLAYLIST', p.id, p.title) : askLogin('신고는 로그인하면 할 수 있어요.')));
  if (p.isOwner) {
    const edit = async () => { if (await editPlaylist(p)) reload(); };
    const order = () => { ordering = true; paintList(); listEl.scrollIntoView({ block: 'start' }); };
    const pickCover = () => sheet(html`
      <div class="head"><div><div class="t">플레이리스트 표지</div></div></div>
      <button class="item" data-act="pick">${ic('image')}<span>사진 고르기</span></button>
      ${p.hasOwnCover ? html`<button class="item danger" data-act="remove">${ic('trash')}<span>표지 지우기(첫 곡 표지 사용)</span></button>` : ''}`,
    (box, close) => {
      box.querySelector('[data-act=pick]').onclick = async () => {
        close();
        const f = await pickFile('image/*');
        if (!f) return;
        try {
          const blob = await cropImage(f, { size: 800, title: '플레이리스트 표지 자르기' });
          if (!blob) return;
          await upload(`/api/playlists/${p.id}/cover`, blob);
          state.myPlaylists = null; window.dispatchEvent(new Event('sm:playlists')); reload(); } catch (err) { showError(err); }
      };
      box.querySelector('[data-act=remove]')?.addEventListener('click', async () => {
        close();
        try { await del(`/api/playlists/${p.id}/cover`); reload(); } catch (err) { showError(err); }
      });
    });
    const remove = async () => {
      if (!(await window.dlg.confirm(`'${p.title}' 플레이리스트를 삭제할까요?\n담긴 곡은 지워지지 않습니다.`, '플레이리스트 삭제', { danger: true, okLabel: '삭제' }))) return;
      try { await del(`/api/playlists/${p.id}`); state.myPlaylists = null; window.dispatchEvent(new Event('sm:playlists')); toast('삭제했습니다.'); go('/library'); } catch (err) { showError(err); }
    };
    // 자주 쓰지 않는 것은 ⋯ 메뉴로 — 화면에는 재생 · 셔플 · 공유 · 곡 추가만 둔다.
    const acts = { edit, cover: pickCover, order, remove };
    $(view, '#pl-more').onclick = async () => {
      const act = await sheet(html`
        <div class="head">${cover(p.coverUrl, 48, '', p.id, p.title)}<div><div class="t">${p.title}</div><div class="s">${p.tracks.length}곡</div></div></div>
        <button class="item" data-act="edit">${ic('edit')}<span>이름 · 설명 · 공개 수정</span></button>
        <button class="item" data-act="cover">${ic('image')}<span>표지 바꾸기</span></button>
        <button class="item" data-act="order">${ic('queue')}<span>순서 바꾸기</span></button>
        <button class="item danger" data-act="remove">${ic('trash')}<span>플레이리스트 삭제</span></button>`,
      (box, close) => box.querySelectorAll('.item').forEach((b) => b.addEventListener('click', () => close(b.dataset.act))));
      acts[act]?.();
    };
  }
}

// ---------- 곡 ----------
export async function track(view, id) {
  mount(view, loading());
  let t;
  try { t = await get(`/api/tracks/${id}`); } catch (err) {
    if (err.status === 404) return notFound(view, '찾을 수 없는 곡입니다.');
    return showError(err);
  }
  document.title = `${t.title} — ${t.owner.nickname} | STAGE-ME`;
  const genre = state.genres.find((g) => g.id === t.genreId);
  mount(view, html`
    <section class="hero">
      ${cover(t.coverUrl, null, 'art', t.id, t.title)}
      <div class="info">
        <div class="kind">${t.workType === 'ORIGINAL' ? '자작곡' : '커버곡'} ${!t.isPublic ? html`<span class="badge lock">${ic('lock')}비공개</span>` : ''}</div>
        <h1>${t.title}</h1>
        <div class="line"><a class="owner" href="/@${t.owner.handle}">${avatar(t.owner, 24)}${t.owner.nickname}</a>
          ${t.workType !== 'ORIGINAL' && t.originalArtist ? html`<span class="dot"></span><span>원곡 ${t.originalTitle ? `${t.originalTitle} — ` : ''}${t.originalArtist}</span>` : ''}
          ${genre ? html`<span class="dot"></span><span>${genre.name}</span>` : ''}
          ${t.durationSec ? html`<span class="dot"></span><span>${fmtTime(t.durationSec)}</span>` : ''}
          <span class="dot"></span><span>${fmtDate(t.createdAt)}</span></div>
        <div class="line" style="margin-top:6px"><span>재생 ${fmtNum(t.playCount)}회</span><span class="dot"></span><span id="tr-likes">좋아요 ${fmtNum(t.likeCount)}</span></div>
        ${t.workType !== 'ORIGINAL' && (t.lyricist || t.composer) ? html`<div class="line small" style="margin-top:6px">${t.lyricist ? html`<span>작사 ${t.lyricist}</span>` : ''}${t.lyricist && t.composer ? html`<span class="dot"></span>` : ''}${t.composer ? html`<span>작곡 ${t.composer}</span>` : ''}</div>` : ''}
        ${t.description ? html`<p class="bio">${t.description}</p>` : ''}
      </div>
    </section>
    <div class="actions">
      <button class="btn primary play-btn" id="tr-play">${ic('play')}듣기</button>
      <button class="icon-btn ${t.liked ? 'liked' : ''}" id="tr-like" data-act="like" aria-label="좋아요">${ic(t.liked ? 'heartFill' : 'heart')}</button>
      <button class="btn ghost sm" id="tr-add">${ic('plus')}플레이리스트에 담기</button>
      <button class="icon-btn" id="tr-share" aria-label="공유">${ic('share')}</button>
      ${t.isMine ? html`<button class="btn ghost sm" id="tr-edit">${ic('edit')}수정</button><button class="btn danger sm" id="tr-del">${ic('trash')}삭제</button>`
        : html`<button class="icon-btn" id="tr-report" aria-label="신고">${ic('flag')}</button>`}
    </div>
    <section class="section"><div class="section-head"><h2>${t.owner.nickname}님의 다른 노래</h2><a href="/@${t.owner.handle}">프로필 보기</a></div><div id="tr-more"></div></section>`);

  $(view, '#tr-play').onclick = () => player.playTrack(t);
  $(view, '#tr-like').onclick = async () => { await toggleLike(t, view.querySelector('.actions')); $(view, '#tr-likes').textContent = `좋아요 ${fmtNum(t.likeCount)}`; };
  $(view, '#tr-add').onclick = () => addToPlaylist(t);
  $(view, '#tr-share').onclick = () => share(`/track/${t.id}`, t.title);
  $(view, '#tr-report')?.addEventListener('click', () => report('TRACK', t.id, t.title));
  $(view, '#tr-edit')?.addEventListener('click', async () => { if (await editTrack(t)) track(view, id); });
  $(view, '#tr-del')?.addEventListener('click', async () => { if (await deleteTrack(t)) go(`/@${t.owner.handle}`); });

  get(`/api/members/${t.owner.handle}`).then((d) => {
    if (!view.isConnected) return;
    trackList($(view, '#tr-more'), d.tracks.filter((x) => x.id !== t.id).slice(0, 10), { showPlays: true, emptyText: '다른 곡이 없습니다.' });
  }).catch(() => mount($(view, '#tr-more'), ''));
}

// ---------- 보관함 ----------
export async function library(view, tabName) {
  if (!isMember()) { go('/login?r=/library'); return; }
  document.title = '보관함 — STAGE-ME';
  let tab = tabName || new URLSearchParams(location.search).get('tab') || 'playlists';
  mount(view, html`
    <h1 class="page">보관함</h1>
    <div class="actions" style="justify-content:flex-start"><a class="btn primary" href="/upload">${ic('upload')}곡 올리기</a><button class="btn ghost" id="lb-newpl">${ic('plus')}새 플레이리스트</button><a class="btn ghost" href="/@${state.me.handle}">내 프로필 보기</a></div>
    <div class="tabbar" id="lb-tabs">${[['playlists', '플레이리스트'], ['tracks', '내 곡'], ['likes', '좋아요한 곡'], ['following', '팔로잉']].map(([k, n]) => html`<button data-t="${k}" class="${tab === k ? 'on' : ''}">${n}</button>`)}</div>
    <div id="lb-body"></div>`);
  const body = $(view, '#lb-body');
  $(view, '#lb-newpl').onclick = async () => { const id = await editPlaylist(null); if (id) go(`/playlist/${id}`); };

  async function paint() {
    history.replaceState(null, '', `/library${tab !== 'playlists' ? `?tab=${tab}` : ''}`);
    mount(body, loading());
    try {
      if (tab === 'playlists') {
        const list = await get('/api/me/playlists');
        mount(body, list.length ? html`<div class="grid">${list.map(playlistCard)}</div>` : html`<div class="empty">플레이리스트가 없습니다.</div>`);
      } else if (tab === 'tracks') {
        const d = await get('/api/me/tracks');
        const pct = Math.min(100, (d.storage.usedBytes / d.storage.quotaBytes) * 100);
        mount(body, html`<div class="box storage" style="margin-bottom:14px"><div>저장 공간 <b>${(d.storage.usedBytes / 1048576).toFixed(0)}MB</b> / ${(d.storage.quotaBytes / 1048576).toFixed(0)}MB <span class="muted">(영상을 올려도 음원 크기만 씁니다)</span></div><div class="progress"><i style="width:${pct}%"></i></div></div><div id="lb-tracks"></div>`);
        trackList($(body, '#lb-tracks'), d.tracks, { showPlays: true, emptyText: '아직 올린 곡이 없습니다.', onChange: paint });
        const hidden = d.tracks.filter((t) => t.isHidden);
        if (hidden.length) {
          const note = document.createElement('div');
          note.className = 'box small';
          note.style.marginTop = '12px';
          note.textContent = `운영 정책으로 가려진 곡 ${hidden.length}개: ${hidden.map((t) => `${t.title}${t.hiddenReason ? ` (${t.hiddenReason})` : ''}`).join(', ')}. 이의가 있으면 고객 문의로 알려 주세요.`;
          body.appendChild(note);
        }
      } else if (tab === 'likes') {
        const list = await get('/api/me/likes');
        trackList(body, list, { showPlays: true, emptyText: '좋아요한 곡이 없습니다. 마음에 드는 곡의 ♥ 를 눌러 보세요.' });
      } else {
        const list = await get('/api/me/following');
        mount(body, list.length ? html`<div class="grid">${list.map(personCard)}</div>` : html`<div class="empty">팔로우한 사람이 없습니다.</div>`);
      }
    } catch (err) { mount(body, html`<div class="empty">${err.message}</div>`); }
  }
  $(view, '#lb-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-t]');
    if (!b) return;
    tab = b.dataset.t;
    view.querySelectorAll('#lb-tabs button').forEach((x) => x.classList.toggle('on', x === b));
    paint();
  });
  paint();
}
