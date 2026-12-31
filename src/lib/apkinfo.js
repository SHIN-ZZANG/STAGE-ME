/* APK 안의 AndroidManifest.xml 에서 패키지 이름 · versionCode · versionName 을 읽는다(외부 도구 없이).
   - APK 는 zip 이다: 끝의 파일 목록(central directory)에서 AndroidManifest.xml 을 찾아 그 부분만 읽고 푼다.
   - 안의 XML 은 안드로이드 이진 XML(AXML)이다: 문자열 표(string pool) + 요소들. 맨 처음 <manifest> 요소의 속성만 본다.
   관리자가 APK 를 올릴 때 버전을 사람이 적지 않게 하려고 쓴다(src/lib/apk.js). */

import fsp from 'fs/promises';
import zlib from 'zlib';

const MAX_MANIFEST = 4 * 1024 * 1024;

/** 이진 XML 의 문자열 표 → 문자열 배열. */
function stringPool(buf, at) {
  const headerSize = buf.readUInt16LE(at + 2);
  const count = buf.readUInt32LE(at + 8);
  const utf8 = (buf.readUInt32LE(at + 16) & 0x100) !== 0;
  const start = at + buf.readUInt32LE(at + 20);
  const out = new Array(count);
  for (let i = 0; i < count; i++) {
    let p = start + buf.readUInt32LE(at + headerSize + i * 4);
    if (utf8) {
      // 글자 수(1~2바이트) 다음 바이트 수(1~2바이트)
      p += buf[p] & 0x80 ? 2 : 1;
      let len = buf[p];
      if (len & 0x80) { len = ((len & 0x7f) << 8) | buf[p + 1]; p += 2; } else p += 1;
      out[i] = buf.toString('utf8', p, p + len);
    } else {
      let len = buf.readUInt16LE(p);
      if (len & 0x8000) { len = ((len & 0x7fff) << 16) | buf.readUInt16LE(p + 2); p += 4; } else p += 2;
      out[i] = buf.toString('utf16le', p, p + len * 2);
    }
  }
  return out;
}

/** 이진 XML → <manifest> 의 속성 { package, versionCode, versionName }. */
function parseManifest(buf) {
  if (buf.length < 8 || buf.readUInt16LE(0) !== 0x0003) throw new Error('이진 XML 이 아닙니다');
  let strings = null;
  let p = buf.readUInt16LE(2);
  while (p + 8 <= buf.length) {
    const type = buf.readUInt16LE(p);
    const size = buf.readUInt32LE(p + 4);
    if (size < 8) break;
    if (type === 0x0001) strings = stringPool(buf, p);
    else if (type === 0x0102 && strings) {
      // 요소 시작: 머리 16바이트 뒤에 ns · name · attributeStart · attributeSize · attributeCount
      const name = strings[buf.readUInt32LE(p + 20)];
      if (name === 'manifest') {
        const attrStart = p + 16 + buf.readUInt16LE(p + 24);
        const attrSize = buf.readUInt16LE(p + 26);
        const count = buf.readUInt16LE(p + 28);
        const out = {};
        for (let i = 0; i < count; i++) {
          const a = attrStart + i * attrSize;
          const key = strings[buf.readUInt32LE(a + 4)];
          const rawIdx = buf.readInt32LE(a + 8);
          const dataType = buf[a + 15];
          const data = buf.readUInt32LE(a + 16);
          const value = dataType === 0x03 ? strings[data] : rawIdx >= 0 ? strings[rawIdx] : data;
          if (key === 'package' || key === 'versionName') out[key] = String(value);
          if (key === 'versionCode') out.versionCode = dataType === 0x10 || dataType === 0x11 ? data : Number(value);
        }
        return out;
      }
    }
    p += size;
  }
  throw new Error('manifest 요소가 없습니다');
}

/** APK 파일 → { package, versionCode, versionName }. 못 읽으면 오류를 던진다. */
async function readApkInfo(file) {
  const fh = await fsp.open(file, 'r');
  try {
    const { size } = await fh.stat();
    // zip 끝 레코드(EOCD)는 끝 22바이트 + 주석(최대 64KB) 안에 있다
    const tailLen = Math.min(size, 22 + 65535);
    const tail = Buffer.alloc(tailLen);
    await fh.read(tail, 0, tailLen, size - tailLen);
    const e = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (e < 0) throw new Error('zip 이 아닙니다');
    const cdSize = tail.readUInt32LE(e + 12);
    const cdOff = tail.readUInt32LE(e + 16);
    if (cdOff + cdSize > size) throw new Error('zip 파일 목록이 잘못되었습니다');
    const cd = Buffer.alloc(cdSize);
    await fh.read(cd, 0, cdSize, cdOff);
    for (let p = 0; p + 46 <= cd.length && cd.readUInt32LE(p) === 0x02014b50;) {
      const method = cd.readUInt16LE(p + 10);
      const csize = cd.readUInt32LE(p + 20);
      const nlen = cd.readUInt16LE(p + 28);
      const elen = cd.readUInt16LE(p + 30);
      const clen = cd.readUInt16LE(p + 32);
      const local = cd.readUInt32LE(p + 42);
      if (cd.toString('utf8', p + 46, p + 46 + nlen) === 'AndroidManifest.xml') {
        if (csize > MAX_MANIFEST) throw new Error('AndroidManifest.xml 이 너무 큽니다');
        const lh = Buffer.alloc(30);
        await fh.read(lh, 0, 30, local);
        const dataAt = local + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
        const data = Buffer.alloc(csize);
        await fh.read(data, 0, csize, dataAt);
        if (method !== 0 && method !== 8) throw new Error(`모르는 압축 방식(${method})`);
        return parseManifest(method === 8 ? zlib.inflateRawSync(data, { maxOutputLength: MAX_MANIFEST }) : data);
      }
      p += 46 + nlen + elen + clen;
    }
    throw new Error('AndroidManifest.xml 이 없습니다');
  } finally {
    await fh.close();
  }
}

export { readApkInfo };
