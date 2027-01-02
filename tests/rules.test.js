/* 규칙 단위 테스트 — DB · 서버 없이 돈다. npm test */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { handleProblem, normHandle, nicknameProblem, nicknameKey, cleanNickname, genreIds, workInfo } from '../src/lib/validate.js';
import { channelUrl, packChannels, readChannels } from '../src/lib/channels.js';
import { detectMedia, detectImage, analyze, plan } from '../src/lib/filetype.js';
import { monthStart, parseMonth } from '../src/lib/month.js';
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

test('본인 채널 — 정해 둔 사이트의 프로필 주소만, 정규 주소로', () => {
  assert.equal(channelUrl('instagram', '@Shin.Zzang'), 'https://www.instagram.com/shin.zzang/');
  assert.equal(channelUrl('instagram', 'instagram.com/shin?igsh=abc'), 'https://www.instagram.com/shin/');
  assert.equal(channelUrl('youtube', 'https://m.youtube.com/@shin/videos'), 'https://www.youtube.com/@shin');
  const ko = channelUrl('youtube', '@노래하는신짱');
  assert.equal(channelUrl('youtube', ko), ko, '저장한 값을 다시 넣어도 같다');
  assert.equal(channelUrl('youtube', decodeURIComponent(ko.replace('https://www.', ''))), ko, '화면에 풀어 보인 값도 같다');
  assert.equal(channelUrl('youtube', 'youtube.com/channel/UC' + 'a'.repeat(22)), 'https://www.youtube.com/channel/UC' + 'a'.repeat(22));
  assert.equal(channelUrl('tiktok', 'https://www.tiktok.com/@shin?lang=ko'), 'https://www.tiktok.com/@shin');
  assert.equal(channelUrl('soundcloud', 'soundcloud.com/shin-zzang'), 'https://soundcloud.com/shin-zzang');
  assert.equal(channelUrl('instagram', '  '), null);
  for (const [k, s] of [
    ['instagram', 'https://evil.com/shin'], ['instagram', 'https://instagram.com.evil.com/shin'], ['instagram', 'https://instagram.com@evil.com/x'],
    ['instagram', 'https://www.instagram.com/p/Cabc/'], ['instagram', 'javascript:alert(1)'], ['instagram', 'javascript://instagram.com/x'],
    ['youtube', 'https://www.youtube.com/watch?v=abc'], ['youtube', 'https://youtu.be/abc'], ['youtube', 'https://www.instagram.com/shin'],
    ['tiktok', 'https://www.tiktok.com/@shin/video/1'], ['soundcloud', 'https://soundcloud.com/shin/song'], ['instagram', 'https://instagram.com/%E0%A4%A'],
  ]) assert.throws(() => channelUrl(k, s), /채널 주소를 확인/, s);
  assert.equal(packChannels({ instagram: '', evil: 'https://evil.com' }), null);
  assert.deepEqual(readChannels(packChannels({ instagram: 'shin' })), { instagram: 'https://www.instagram.com/shin/' });
  assert.deepEqual(readChannels('{깨짐'), {});
});

test('장르 1~5개', () => {
  assert.deepEqual(genreIds([1, 2, 2, '3']), [1, 2, 3]);
  assert.throws(() => genreIds([]), /1개 이상/);
  assert.throws(() => genreIds([1, 2, 3, 4, 5, 6]), /최대 5개/);
  assert.deepEqual(genreIds([1, 2, 3, 4, 5]), [1, 2, 3, 4, 5]);
});

test('파일 형식은 앞 바이트로', () => {
  const pad = (b) => Buffer.concat([b, Buffer.alloc(32)]);
  assert.deepEqual(detectMedia(pad(Buffer.from('ID3\x04'))), { kind: 'AUDIO', ext: 'mp3' });
  assert.deepEqual(detectMedia(pad(Buffer.from([0xff, 0xfb, 0x90, 0x00]))), { kind: 'AUDIO', ext: 'mp3' });
  const ftyp = (brand) => pad(Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftyp' + brand)]));
  assert.deepEqual(detectMedia(ftyp('M4A ')), { kind: 'AUDIO', ext: 'm4a' });
  assert.deepEqual(detectMedia(ftyp('isom')), { kind: 'VIDEO', ext: 'mp4' });
  assert.deepEqual(detectMedia(ftyp('qt  ')), { kind: 'VIDEO', ext: 'mov' });
  assert.deepEqual(detectMedia(pad(Buffer.from('RIFF\0\0\0\0WAVE'))), { kind: 'AUDIO', ext: 'wav' });
  assert.deepEqual(detectMedia(pad(Buffer.from('fLaC'))), { kind: 'AUDIO', ext: 'flac' });
  assert.deepEqual(detectMedia(pad(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))), { kind: 'VIDEO', ext: 'webm' });
  assert.equal(detectMedia(pad(Buffer.from('<html>'))), null, 'html 을 mp3 라고 올려도 막는다');
  assert.equal(detectMedia(pad(Buffer.from('PK\x03\x04'))), null, 'zip 은 막는다');
  assert.equal(detectMedia(pad(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))), null, '사진은 음원이 아니다');
  assert.deepEqual(detectImage(pad(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))), { mime: 'image/jpeg', ext: 'jpg' });
  assert.deepEqual(detectImage(pad(Buffer.from([0x89, 0x50, 0x4e, 0x47]))), { mime: 'image/png', ext: 'png' });
  assert.deepEqual(detectImage(pad(Buffer.from('RIFF\0\0\0\0WEBP'))), { mime: 'image/webp', ext: 'webp' });
  assert.equal(detectImage(pad(Buffer.from('<svg'))), null, 'svg 는 받지 않는다(스크립트를 품을 수 있다)');
});

test('변환 판단 — 영상 · wav 는 mp3 로, mp3 · m4a 는 그대로', () => {
  const st = (type, codec, extra = {}) => ({ codec_type: type, codec_name: codec, ...extra });
  const info = (format, ...streams) => ({ format: { format_name: format, duration: '183.4' }, streams });
  const mp4 = analyze(info('mov,mp4,m4a,3gp,3g2,mj2', st('video', 'h264'), st('audio', 'aac')));
  assert.equal(mp4.video, true);
  assert.equal(plan(mp4), 'mp3', '영상은 소리만 뽑아 mp3');
  assert.equal(plan(analyze(info('wav', st('audio', 'pcm_s16le')))), 'mp3');
  assert.equal(plan(analyze(info('flac', st('audio', 'flac')))), 'mp3');
  // 앨범 그림이 든 mp3 는 영상이 아니다
  const mp3 = analyze(info('mp3', st('audio', 'mp3'), st('video', 'mjpeg', { disposition: { attached_pic: 1 } })));
  assert.equal(mp3.video, false);
  assert.equal(mp3.picture, true);
  assert.equal(plan(mp3), 'keep-mp3');
  assert.equal(plan(analyze(info('mov,mp4,m4a,3gp,3g2,mj2', st('audio', 'aac')))), 'keep-m4a');
  assert.equal(plan(analyze(info('mov,mp4,m4a,3gp,3g2,mj2', st('audio', 'alac')))), 'mp3', '무손실 m4a 는 mp3 로');
  assert.equal(analyze(info('mov,mp4', st('video', 'h264'))).audio, null, '소리 없는 영상');
  assert.equal(Math.round(mp4.durationSec), 183);
});

test('저작권 정보 — 커버 · 자작곡은 꼭, 원곡 제목 · 가수는 선택', () => {
  assert.deepEqual(workInfo({ workType: 'original', originalTitle: '남는 값' }),
    { work_type: 'ORIGINAL', original_title: null, original_artist: null, lyricist: null, composer: null });
  assert.deepEqual(workInfo({ workType: 'COVER', originalTitle: ' 밤편지 ', originalArtist: '아이유', composer: '제휘' }),
    { work_type: 'COVER', original_title: '밤편지', original_artist: '아이유', lyricist: null, composer: '제휘' });
  assert.equal(workInfo({ workType: 'COVER', originalArtist: '아이유' }).original_title, null);
  assert.equal(workInfo({ workType: 'COVER', originalTitle: '밤편지' }).original_artist, null);
  assert.throws(() => workInfo({}), /자작곡인지 커버곡인지/);
  // 수정: 보내지 않은 칸은 지금 값으로
  const cur = { work_type: 'COVER', original_title: '밤편지', original_artist: '아이유', lyricist: '아이유', composer: null };
  assert.equal(workInfo({ composer: '제휘' }, cur).lyricist, '아이유');
  assert.equal(workInfo({ workType: 'COVER' }, { work_type: 'ORIGINAL' }).work_type, 'COVER', '원곡 없이 커버로 바꿀 수 있다');
});

test('재생 통계의 달은 한국 시각', () => {
  // 한국 1월 1일 00:30 = UTC 12월 31일 15:30
  assert.equal(monthStart(new Date('2026-12-31T15:30:00Z')), '2027-01-01');
  assert.equal(monthStart(new Date('2026-12-31T14:59:00Z')), '2026-12-01');
  assert.equal(parseMonth('2026-12'), '2026-12-01');
  assert.equal(parseMonth('2026-13'), null);
  assert.equal(parseMonth("2026-12' OR 1=1"), null);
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
