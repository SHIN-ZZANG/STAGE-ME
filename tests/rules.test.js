/* 규칙 단위 테스트 — DB · 서버 없이 돈다. npm test */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { handleProblem, normHandle, nicknameProblem, nicknameKey, cleanNickname, genreIds } from '../src/lib/validate.js';
import { parseYoutubeId } from '../src/lib/youtube.js';
import { detectMedia, detectImage } from '../src/lib/filetype.js';
import { makeSigner } from '../src/lib/sign.js';
import { memberSql, trackSql, playlistSql, vid } from '../src/lib/visibility.js';

test('계정명 규칙', () => {
  assert.equal(handleProblem('shinzzang'), null);
  assert.equal(handleProblem('a_b1'), null);
  assert.equal(normHandle('  ShinZzang '), 'shinzzang');
  assert.equal(handleProblem('ShinZzang'), null, '대문자는 소문자로 바꿔 받는다');
  assert.match(handleProblem('ab'), /3~20자/);
  assert.match(handleProblem('a'.repeat(21)), /3~20자/);
  assert.match(handleProblem('1abc'), /영문으로 시작/);
  assert.match(handleProblem('shin.zzang'), /소문자/, '점은 막는다(파일 주소와 헷갈림)');
  assert.match(handleProblem('신짱abc'), /영문으로 시작|소문자/);
  assert.match(handleProblem('admin'), /사용할 수 없는/);
  assert.match(handleProblem('stageme_official'), /사용할 수 없는/);
  assert.match(handleProblem(''), /입력/);
});

test('닉네임 규칙 · 중복 키', () => {
  assert.equal(nicknameProblem('신짱'), null);
  assert.equal(nicknameProblem('Shin Zzang'), null);
  assert.equal(cleanNickname('  신   짱 '), '신 짱');
  assert.equal(nicknameKey('Shin Zzang'), nicknameKey('shinzzang'), '공백 · 대소문자는 같은 이름');
  assert.equal(nicknameKey('신 짱'), nicknameKey('신짱'));
  assert.match(nicknameProblem('a'), /2~12자/);
  assert.match(nicknameProblem('가'.repeat(13)), /2~12자/);
  assert.match(nicknameProblem('ㅋㅋㅋ'), /한글/, '자모만은 막는다');
  assert.match(nicknameProblem('<script>'), /한글/);
  assert.match(nicknameProblem('운영자김씨'), /사용할 수 없는/);
  assert.match(nicknameProblem('Stage Me'), /사용할 수 없는/);
  // 맥에서 온 풀어 쓴 한글(NFD)도 같은 이름
  assert.equal(nicknameKey('신짱'.normalize('NFD')), nicknameKey('신짱'));
});

test('장르 1~5개', () => {
  assert.deepEqual(genreIds([1, 2, 2, '3']), [1, 2, 3]);
  assert.throws(() => genreIds([]), /1개 이상/);
  assert.throws(() => genreIds([1, 2, 3, 4, 5, 6]), /최대 5개/);
  assert.deepEqual(genreIds([1, 2, 3, 4, 5]), [1, 2, 3, 4, 5]);
});

test('유튜브 주소 → 영상 ID', () => {
  const id = 'dQw4w9WgXcQ';
  for (const u of [
    id, `https://www.youtube.com/watch?v=${id}`, `https://youtube.com/watch?v=${id}&t=10s`, `https://youtu.be/${id}?si=abc`,
    `https://www.youtube.com/shorts/${id}`, `https://m.youtube.com/watch?v=${id}`, `youtube.com/embed/${id}`, `https://music.youtube.com/watch?v=${id}`,
    `https://www.youtube.com/live/${id}`,
  ]) assert.equal(parseYoutubeId(u), id, u);
  assert.equal(parseYoutubeId('https://example.com/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(parseYoutubeId('https://youtu.be/short'), null);
  assert.equal(parseYoutubeId(''), null);
});

test('파일 형식은 앞 바이트로', () => {
  const pad = (b) => Buffer.concat([b, Buffer.alloc(32)]);
  assert.deepEqual(detectMedia(pad(Buffer.from('ID3\x04')), 'AUDIO'), { mime: 'audio/mpeg', ext: 'mp3' });
  assert.deepEqual(detectMedia(pad(Buffer.from([0xff, 0xfb, 0x90, 0x00])), 'AUDIO'), { mime: 'audio/mpeg', ext: 'mp3' });
  const ftyp = (brand) => pad(Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftyp' + brand)]));
  assert.deepEqual(detectMedia(ftyp('M4A '), 'AUDIO'), { mime: 'audio/mp4', ext: 'm4a' });
  assert.deepEqual(detectMedia(ftyp('isom'), 'VIDEO'), { mime: 'video/mp4', ext: 'mp4' });
  assert.deepEqual(detectMedia(ftyp('qt  '), 'VIDEO'), { mime: 'video/quicktime', ext: 'mov' });
  assert.equal(detectMedia(ftyp('qt  '), 'AUDIO'), null);
  assert.deepEqual(detectMedia(pad(Buffer.from('RIFF\0\0\0\0WAVE')), 'AUDIO'), { mime: 'audio/wav', ext: 'wav' });
  assert.equal(detectMedia(pad(Buffer.from('<html>')), 'AUDIO'), null, 'html 을 mp3 라고 올려도 막는다');
  assert.equal(detectMedia(pad(Buffer.from('ID3')), 'VIDEO'), null);
  assert.deepEqual(detectImage(pad(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))), { mime: 'image/jpeg', ext: 'jpg' });
  assert.deepEqual(detectImage(pad(Buffer.from([0x89, 0x50, 0x4e, 0x47]))), { mime: 'image/png', ext: 'png' });
  assert.deepEqual(detectImage(pad(Buffer.from('RIFF\0\0\0\0WEBP'))), { mime: 'image/webp', ext: 'webp' });
  assert.equal(detectImage(pad(Buffer.from('<svg'))), null, 'svg 는 받지 않는다(스크립트를 품을 수 있다)');
});

test('서명 토큰 — 위조 · 종류 · 만료', () => {
  const s = makeSigner('x'.repeat(40));
  const tok = s.sign({ t: 'm', f: 'a.mp3', exp: Date.now() + 1000 });
  assert.equal(s.verify(tok, 'm').f, 'a.mp3');
  assert.equal(s.verify(tok, 's'), null, '다른 종류의 토큰으로는 못 쓴다');
  assert.equal(s.verify(tok.slice(0, -2) + 'aa', 'm'), null, '서명을 바꾸면 거부');
  const [body, mac] = tok.split('.');
  const forged = Buffer.from(JSON.stringify({ t: 'm', f: '../../.env', exp: Date.now() + 1000 })).toString('base64url');
  assert.equal(s.verify(`${forged}.${mac}`, 'm'), null, '본문을 바꾸면 거부');
  assert.equal(s.verify(s.sign({ t: 'm', exp: Date.now() - 1 }), 'm'), null, '만료');
  assert.equal(makeSigner('y'.repeat(40)).verify(tok, 'm'), null, '다른 비밀키');
  void body;
});

test('공개 판정 SQL — viewer 는 숫자로만 들어간다', () => {
  assert.equal(vid(null), 0);
  assert.equal(vid({ id: 7 }), 7);
  assert.equal(vid('1 OR 1=1'), 0, '숫자가 아니면 비로그인과 같다');
  assert.equal(vid({ id: '3; DROP TABLE x' }), 0);
  assert.match(memberSql('m', 0), /m\.is_private = 0 OR m\.id = 0/);
  assert.match(trackSql('t', 'm', { id: 5 }), /t\.is_hidden = 0 AND \(t\.is_public = 1 OR t\.owner_id = 5\)/);
  assert.match(trackSql('t', 'm', { id: 5 }), /m\.status = 'ACTIVE'/, '정지 · 가입 중 회원의 곡은 안 보인다');
  assert.match(playlistSql('p', 'm', 9), /p\.is_public = 1 OR p\.owner_id = 9/);
});
