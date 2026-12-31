/* 파일 형식은 확장자 · Content-Type 이 아니라 앞부분 바이트로 판정한다 — 둘 다 보내는 쪽이 마음대로 적는다.
   음원 · 영상은 여기서 "소리 · 영상 파일처럼 생겼는지"만 거른다. 정말 소리가 들어 있는지는 변환할 때 ffprobe 가 본다.
   config 를 부르지 않는다(테스트용). */

const ascii = (buf, from, to) => buf.subarray(from, to).toString('latin1');

/**
 * 음원 · 영상 파일인가. 맞으면 { kind: 'AUDIO' | 'VIDEO', ext }, 아니면 null.
 * kind 는 짐작이다(mp4 상자는 소리만 든 m4a 일 수도 있다) — 저장은 어차피 음원이다.
 */
function detectMedia(head) {
  if (!head || head.length < 12) return null;
  const a4 = ascii(head, 0, 4);
  if (ascii(head, 0, 3) === 'ID3') return { kind: 'AUDIO', ext: 'mp3' };
  // MPEG 프레임 동기(11비트 1) — mp3 · ADTS AAC
  if (head[0] === 0xff && (head[1] & 0xe0) === 0xe0) return { kind: 'AUDIO', ext: 'mp3' };
  if (a4 === 'RIFF' && ascii(head, 8, 12) === 'WAVE') return { kind: 'AUDIO', ext: 'wav' };
  if (a4 === 'RIFF' && ascii(head, 8, 11) === 'AVI') return { kind: 'VIDEO', ext: 'avi' };
  if (a4 === 'fLaC') return { kind: 'AUDIO', ext: 'flac' };
  if (a4 === 'OggS') return { kind: 'AUDIO', ext: 'ogg' };
  if (a4 === 'FORM' && ['AIFF', 'AIFC'].includes(ascii(head, 8, 12))) return { kind: 'AUDIO', ext: 'aiff' };
  // EBML — webm · mkv
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return { kind: 'VIDEO', ext: 'webm' };
  if (ascii(head, 4, 8) === 'ftyp') {
    const brand = ascii(head, 8, 12);
    if (brand === 'M4A ' || brand === 'M4B ') return { kind: 'AUDIO', ext: 'm4a' };
    return { kind: 'VIDEO', ext: brand === 'qt  ' ? 'mov' : 'mp4' };
  }
  return null;
}

/** 이미지 — jpg · png · webp. */
function detectImage(head) {
  if (!head || head.length < 12) return null;
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (head[0] === 0x89 && ascii(head, 1, 4) === 'PNG') return { mime: 'image/png', ext: 'png' };
  if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 12) === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  return null;
}

// ---- 변환 판단(ffprobe 결과) — media.js 가 쓴다. 여기 두는 것은 테스트가 config 없이 부르려고. ----

/** ffprobe JSON → 필요한 것만.  */
function analyze(info) {
  const streams = info?.streams || [];
  const audio = streams.find((s) => s.codec_type === 'audio') || null;
  // 앨범 그림(attached_pic)은 영상이 아니다
  const video = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic) || null;
  const picture = streams.find((s) => s.codec_type === 'video' && s.disposition?.attached_pic) || null;
  const d = Number(info?.format?.duration ?? audio?.duration);
  return {
    durationSec: Number.isFinite(d) && d > 0 ? d : null,
    audio: audio ? { codec: audio.codec_name } : null,
    video: !!video,
    picture: !!picture,
    format: String(info?.format?.format_name || ''),
  };
}

/** 어떻게 저장할지 — 'keep-mp3' · 'keep-m4a' · 'mp3'.  */
function plan(a) {
  if (!a.video && a.audio?.codec === 'mp3' && a.format.split(',').includes('mp3')) return 'keep-mp3';
  if (!a.video && a.audio?.codec === 'aac' && /(^|,)(mov|mp4|m4a)(,|$)/.test(a.format)) return 'keep-m4a';
  return 'mp3';
}

export { detectMedia, detectImage, analyze, plan };
