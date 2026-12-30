/* 파일 형식은 확장자 · Content-Type 이 아니라 앞부분 바이트로 판정한다 — 둘 다 보내는 쪽이 마음대로 적는다.
   서버에 변환 도구(ffmpeg)가 없어 브라우저가 바로 재생하는 형식만 받는다. config 를 부르지 않는다(테스트용). */

const ascii = (buf, from, to) => buf.subarray(from, to).toString('latin1');

/** 음원 · 영상. kind 는 사용자가 고른 종류(AUDIO · VIDEO) — 같은 mp4 상자를 둘 다 쓴다. 맞지 않으면 null. */
function detectMedia(head, kind) {
  if (!head || head.length < 12) return null;
  const isFtyp = ascii(head, 4, 8) === 'ftyp';
  const brand = isFtyp ? ascii(head, 8, 12) : '';

  if (kind === 'AUDIO') {
    if (ascii(head, 0, 3) === 'ID3') return { mime: 'audio/mpeg', ext: 'mp3' };
    // MPEG 프레임 동기(11비트 1) — mp3 · ADTS AAC
    if (head[0] === 0xff && (head[1] & 0xe0) === 0xe0) return { mime: 'audio/mpeg', ext: 'mp3' };
    if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 12) === 'WAVE') return { mime: 'audio/wav', ext: 'wav' };
    if (isFtyp && brand !== 'qt  ') return { mime: 'audio/mp4', ext: 'm4a' };
    return null;
  }
  if (kind === 'VIDEO') {
    if (!isFtyp) return null;
    // 아이폰 촬영 영상(.mov · H.264)은 대부분의 브라우저가 재생한다.
    if (brand === 'qt  ') return { mime: 'video/quicktime', ext: 'mov' };
    return { mime: 'video/mp4', ext: 'mp4' };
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

export { detectMedia, detectImage };
