/* 계정명 · 닉네임 · 글 칸 규칙. config 를 부르지 않아 테스트에서 그대로 불러 쓴다.
   화면(public/js/app.js)도 같은 규칙을 보여 주지만 판정은 언제나 여기다. */

import { AppError } from './http-error.js';

// 계정명 = 주소(/@handle). 영문 소문자로 시작, 소문자 · 숫자 · 밑줄, 3~20자. 점은 파일 주소와 헷갈려 막는다.
const HANDLE_RE = /^[a-z][a-z0-9_]{2,19}$/;

// 닉네임 = 화면 이름. 한글(완성형) · 영문 · 숫자 · 공백 · _ · . 2~12자.
const NICK_RE = /^[가-힣a-zA-Z0-9 _.]{2,12}$/;

// 운영자 사칭을 막는다. 계정명은 정확히 같은 것, 닉네임은 들어 있기만 해도 막는다.
const RESERVED_HANDLES = new Set([
  'admin', 'administrator', 'root', 'system', 'sysadmin', 'staff', 'manager', 'operator', 'moderator', 'official',
  'support', 'help', 'helpdesk', 'notice', 'info', 'security', 'stageme', 'stage_me', 'stageq', 'stage_q',
  'api', 'www', 'mail', 'null', 'undefined', 'anonymous', 'guest', 'kakao', 'test', 'me', 'my', 'you',
]);
const RESERVED_IN_NICK = ['운영자', '관리자', '스테이지미', '스테이지큐', 'stageme', 'stage me', 'stageq', 'admin', '공식'];

function normHandle(v) {
  return String(v ?? '').normalize('NFC').trim().toLowerCase();
}

/** 문제가 없으면 null, 있으면 화면에 보일 문구. */
function handleProblem(v) {
  const h = normHandle(v);
  if (!h) return '계정명을 입력해 주세요.';
  if (h.length < 3 || h.length > 20) return '계정명은 3~20자로 입력해 주세요.';
  if (!/^[a-z]/.test(h)) return '계정명은 영문으로 시작해야 합니다.';
  if (!HANDLE_RE.test(h)) return '계정명은 영문 소문자 · 숫자 · 밑줄(_)만 쓸 수 있습니다.';
  if (RESERVED_HANDLES.has(h) || [...RESERVED_HANDLES].some((r) => r.length >= 5 && h.startsWith(r))) return '사용할 수 없는 계정명입니다.';
  return null;
}

/** 저장용 닉네임 — 앞뒤 공백 제거, 가운데 공백은 하나로. */
function cleanNickname(v) {
  return String(v ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
}

/** 중복 판정 키 — 공백을 모두 빼고 소문자. "Shin Zzang" 과 "shinzzang" 은 같은 이름이다. */
function nicknameKey(v) {
  return cleanNickname(v).replace(/ /g, '').toLowerCase();
}

function nicknameProblem(v) {
  const n = cleanNickname(v);
  if (!n) return '닉네임을 입력해 주세요.';
  if ([...n].length < 2 || [...n].length > 12) return '닉네임은 2~12자로 입력해 주세요.';
  if (!NICK_RE.test(n)) return '닉네임은 한글 · 영문 · 숫자 · 공백 · 밑줄(_) · 점(.)만 쓸 수 있습니다.';
  if (nicknameKey(n).length < 2) return '닉네임은 공백을 빼고 2자 이상이어야 합니다.';
  const key = nicknameKey(n);
  if (RESERVED_IN_NICK.some((r) => key.includes(r.replace(/ /g, '')))) return '사용할 수 없는 닉네임입니다.';
  return null;
}

/** 글 칸 — 앞뒤 공백 제거 후 길이 검사. 비어도 되면 null. */
function text(v, { label, max, min = 0, required = false }) {
  const s = String(v ?? '').normalize('NFC').trim();
  if (!s) {
    if (required) throw new AppError(400, `${label}을(를) 입력해 주세요.`);
    return null;
  }
  const len = [...s].length;
  if (len < min) throw new AppError(400, `${label}은(는) ${min}자 이상이어야 합니다.`);
  if (len > max) throw new AppError(400, `${label}은(는) ${max}자까지 입력할 수 있습니다.`);
  return s;
}

function bool(v) {
  return v === true || v === 1 || v === '1' || v === 'true';
}

/** 장르 id 목록 — 1~5개, 중복 제거. */
function genreIds(v, { min = 1, max = 5 } = {}) {
  const arr = Array.isArray(v) ? v : [];
  const ids = [...new Set(arr.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (ids.length < min) throw new AppError(400, `장르를 ${min}개 이상 골라 주세요.`);
  if (ids.length > max) throw new AppError(400, `장르는 최대 ${max}개까지 고를 수 있습니다.`);
  return ids;
}

/**
 * 곡의 저작권 정보 — 자작곡 · 커버. 저작권 단체 이용 내역 보고에 쓴다.
 * b 는 요청 본문, cur 는 지금 값(수정할 때 — 보내지 않은 칸은 지금 값을 그대로 둔다).
 * 커버: 원곡 제목 · 원곡 가수는 꼭, 작사 · 작곡은 선택. 자작곡: 원곡 칸을 모두 비운다.
 * 돌려주는 것: DB 칸 이름 그대로 { work_type, original_title, original_artist, lyricist, composer }
 */
function workInfo(b, cur = null) {
  const pick = (k, col) => (b[k] !== undefined ? b[k] : cur?.[col]);
  const type = String(pick('workType', 'work_type') ?? '').toUpperCase();
  if (!['ORIGINAL', 'COVER'].includes(type)) throw new AppError(400, '자작곡인지 커버곡인지 골라 주세요.');
  if (type === 'ORIGINAL') return { work_type: 'ORIGINAL', original_title: null, original_artist: null, lyricist: null, composer: null };
  return {
    work_type: 'COVER',
    original_title: text(pick('originalTitle', 'original_title'), { label: '원곡 제목', max: 100, required: true }),
    original_artist: text(pick('originalArtist', 'original_artist'), { label: '원곡 가수', max: 100, required: true }),
    lyricist: text(pick('lyricist', 'lyricist'), { label: '작사', max: 100 }),
    composer: text(pick('composer', 'composer'), { label: '작곡', max: 100 }),
  };
}

export { HANDLE_RE, normHandle, handleProblem, cleanNickname, nicknameKey, nicknameProblem, text, bool, genreIds, workInfo };
