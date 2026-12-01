import { inflateSync } from 'node:zlib';

function png(bytes) {
  if (bytes.length < 45 || bytes.readBigUInt64BE(0) !== 0x89504e470d0a1a0an ||
      bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR' ||
      !bytes.readUInt32BE(16) || !bytes.readUInt32BE(20) ||
      bytes.readUInt32BE(16) * bytes.readUInt32BE(20) > 16_000_000) return false;
  const data = [];
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const size = bytes.readUInt32BE(offset);
    const end = offset + 12 + size;
    if (end > bytes.length) return false;
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    if (type === 'IDAT') data.push(bytes.subarray(offset + 8, end - 4));
    if (type === 'IEND') {
      if (size || end !== bytes.length || !data.length) return false;
      try {
        return inflateSync(Buffer.concat(data), { maxOutputLength: 16_000_000 * 8 + 65_536 }).length > 0;
      } catch {
        return false;
      }
    }
    offset = end;
  }
  return false;
}

function jpeg(bytes) {
  if (bytes.length < 12 || bytes.readUInt16BE(0) !== 0xffd8 ||
      bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return false;
  let frame = false;
  for (let offset = 2; offset + 4 < bytes.length;) {
    if (bytes[offset++] !== 0xff) return false;
    while (bytes[offset] === 0xff) offset += 1;
    const marker = bytes[offset++];
    if (offset + 2 > bytes.length) return false;
    const size = bytes.readUInt16BE(offset);
    if (size < 2 || offset + size > bytes.length - 2) return false;
    if ([0xc0, 0xc1, 0xc2].includes(marker) && size >= 8) {
      const pixels = bytes.readUInt16BE(offset + 3) * bytes.readUInt16BE(offset + 5);
      frame = pixels > 0 && pixels <= 16_000_000;
    }
    if (marker === 0xda) return frame && offset + size < bytes.length - 2;
    offset += size;
  }
  return false;
}

function webp(bytes) {
  if (bytes.length < 26 || bytes.toString('ascii', 0, 4) !== 'RIFF' ||
      bytes.toString('ascii', 8, 12) !== 'WEBP' || bytes.readUInt32LE(4) + 8 !== bytes.length) return false;
  let image = false;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const type = bytes.toString('ascii', offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    offset = start + size + (size % 2);
    if (offset > bytes.length) return false;
    if (type === 'VP8 ' && size >= 10 && bytes.subarray(start + 3, start + 6).equals(Buffer.from([0x9d, 1, 0x2a]))) {
      const pixels = (bytes.readUInt16LE(start + 6) & 0x3fff) * (bytes.readUInt16LE(start + 8) & 0x3fff);
      image = pixels > 0 && pixels <= 16_000_000;
    }
    if (type === 'VP8L' && size >= 5 && bytes[start] === 0x2f) {
      const dimensions = bytes.readUInt32LE(start + 1);
      image = ((dimensions & 0x3fff) + 1) * (((dimensions >>> 14) & 0x3fff) + 1) <= 16_000_000;
    }
  }
  return image && offset === bytes.length;
}

const validators = { 'image/jpeg': jpeg, 'image/png': png, 'image/webp': webp };

export function matchesImageFormat(bytes, mime) {
  return validators[mime]?.(bytes) ?? false;
}
