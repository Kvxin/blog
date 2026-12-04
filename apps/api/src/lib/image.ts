import { HttpError } from './errors.js';

export const MAX_IMAGE_SIZE = 10 * 1024 * 1024;
export const MAX_IMAGE_PIXELS = 40_000_000;
export const IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif', 'image/x-icon'];

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const asciiDecoder = new TextDecoder('ascii');
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return asciiDecoder.decode(bytes.subarray(start, end));
}

function isPngSignature(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIG[i]) return false;
  }
  return true;
}

function assertDimensions(width: number, height: number) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > MAX_IMAGE_PIXELS) {
    throw new HttpError(400, '图片分辨率超过限制或尺寸无效');
  }
}

function parsePng(bytes: Uint8Array): { width: number; height: number } {
  if (!isPngSignature(bytes) || bytes.length < 33) throw new Error('Invalid PNG');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  let width = 0;
  let height = 0;
  let sawIhdr = false;
  let sawIend = false;

  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false);
    const type = ascii(bytes, offset + 4, offset + 8);
    if (offset + 12 + length > bytes.length) throw new Error('Truncated PNG chunk');
    if (offset === 8) {
      if (type !== 'IHDR' || length < 13) throw new Error('Missing IHDR');
      width = view.getUint32(offset + 8, false);
      height = view.getUint32(offset + 12, false);
      sawIhdr = true;
    }
    offset += 12 + length;
    if (type === 'IEND') {
      sawIend = true;
      break;
    }
  }
  if (!sawIhdr || !sawIend || offset !== bytes.length) throw new Error('Incomplete PNG');
  assertDimensions(width, height);
  return { width, height };
}

function parseJpeg(bytes: Uint8Array): { width: number; height: number } {
  if (bytes.length < 16 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    throw new Error('Invalid JPEG');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;
  let width = 0;
  let height = 0;
  let sawSof = false;
  let sawSos = false;

  while (offset < bytes.length) {
    while (offset < bytes.length && bytes[offset] === 0xff) offset++;
    if (offset >= bytes.length) break;
    const marker = bytes[offset++]!;
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0xd8) continue;
    if (marker === 0xd9) break;
    if (offset + 2 > bytes.length) throw new Error('Truncated JPEG marker');
    const segLength = view.getUint16(offset, false);
    if (segLength < 2 || offset + segLength > bytes.length) throw new Error('Invalid JPEG segment');

    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof) {
      if (segLength < 7) throw new Error('Invalid SOF segment');
      height = view.getUint16(offset + 3, false);
      width = view.getUint16(offset + 5, false);
      sawSof = true;
    }
    offset += segLength;
    if (marker === 0xda) {
      sawSos = true;
      break;
    }
  }

  // Must reach SOS and terminate cleanly with EOI (0xFF 0xD9).
  if (!sawSof || !sawSos || bytes.length < offset + 2) throw new Error('Incomplete JPEG');
  if (bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) {
    throw new Error('Truncated JPEG EOI');
  }
  assertDimensions(width, height);
  return { width, height };
}

function parseGif(bytes: Uint8Array): { width: number; height: number } {
  if (bytes.length < 14) throw new Error('Invalid GIF');
  const header = ascii(bytes, 0, 6);
  if (header !== 'GIF87a' && header !== 'GIF89a') throw new Error('Invalid GIF header');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint16(6, true);
  const height = view.getUint16(8, true);
  const packed = bytes[10]!;
  let offset = 13;
  if ((packed & 0x80) !== 0) {
    const gctSize = 3 * (1 << ((packed & 0x07) + 1));
    offset += gctSize;
  }
  if (offset >= bytes.length || bytes[bytes.length - 1] !== 0x3b) throw new Error('Incomplete GIF');
  assertDimensions(width, height);
  return { width, height };
}

function parseWebp(bytes: Uint8Array): { width: number; height: number } {
  if (bytes.length < 30 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 12) !== 'WEBP') {
    throw new Error('Invalid WebP');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riffSize = view.getUint32(4, true);
  if (riffSize + 8 !== bytes.length) throw new Error('Truncated WebP');

  let offset = 12;
  let width = 0;
  let height = 0;

  while (offset + 8 <= bytes.length) {
    const fourcc = ascii(bytes, offset, offset + 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    const paddedEnd = dataStart + chunkSize + (chunkSize & 1);
    if (paddedEnd > bytes.length) throw new Error('Truncated WebP chunk');

    if (fourcc === 'VP8 ' && chunkSize >= 10 && width === 0) {
      if (bytes[dataStart + 3] !== 0x9d || bytes[dataStart + 4] !== 0x01 || bytes[dataStart + 5] !== 0x2a) {
        throw new Error('Invalid VP8 frame');
      }
      width = view.getUint16(dataStart + 6, true) & 0x3fff;
      height = view.getUint16(dataStart + 8, true) & 0x3fff;
    } else if (fourcc === 'VP8L' && chunkSize >= 5 && width === 0) {
      if (bytes[dataStart] !== 0x2f) throw new Error('Invalid VP8L frame');
      const bits = view.getUint32(dataStart + 1, true);
      width = (bits & 0x3fff) + 1;
      height = ((bits >> 14) & 0x3fff) + 1;
    } else if (fourcc === 'VP8X' && chunkSize >= 10 && width === 0) {
      width = (bytes[dataStart + 4]! | (bytes[dataStart + 5]! << 8) | (bytes[dataStart + 6]! << 16)) + 1;
      height = (bytes[dataStart + 7]! | (bytes[dataStart + 8]! << 8) | (bytes[dataStart + 9]! << 16)) + 1;
    }

    offset = paddedEnd;
  }

  if (offset !== bytes.length || !width || !height) throw new Error('Invalid WebP chunks');
  assertDimensions(width, height);
  return { width, height };
}

function parseAvif(bytes: Uint8Array): { width: number; height: number } {
  if (bytes.length < 32 || ascii(bytes, 4, 8) !== 'ftyp') throw new Error('Invalid AVIF');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0;
  let height = 0;
  let isAvifBrand = false;
  let sawMdat = false;

  const walkBoxes = (start: number, end: number) => {
    let offset = start;
    while (offset + 8 <= end) {
      const size32 = view.getUint32(offset, false);
      const type = ascii(bytes, offset + 4, offset + 8);
      const headerSize = size32 === 1 ? 16 : 8;
      if (offset + headerSize > end) throw new Error('Invalid BMFF header');
      const boxSize = size32 === 0 ? end - offset : size32 === 1 ? Number(view.getBigUint64(offset + 8, false)) : size32;
      if (boxSize < headerSize || offset + boxSize > end) throw new Error('Truncated BMFF box');

      const payloadStart = offset + headerSize;
      const boxEnd = offset + boxSize;

      if (type === 'ftyp') {
        for (let i = payloadStart; i + 4 <= boxEnd; i += 4) {
          if (i === payloadStart + 4) continue; // minor_version
          const brand = ascii(bytes, i, i + 4);
          if (brand === 'avif' || brand === 'avis') isAvifBrand = true;
        }
      } else if (type === 'mdat') {
        if (boxSize > headerSize) sawMdat = true;
      } else if (type === 'ispe' && boxSize >= headerSize + 12) {
        const w = view.getUint32(payloadStart + 4, false);
        const h = view.getUint32(payloadStart + 8, false);
        if (w > 0 && h > 0) {
          width = w;
          height = h;
        }
      } else if (type === 'meta' && payloadStart + 4 <= boxEnd) {
        walkBoxes(payloadStart + 4, boxEnd);
      } else if (type === 'iprp' || type === 'ipco') {
        walkBoxes(payloadStart, boxEnd);
      }
      offset = boxEnd;
    }
    if (offset !== end) throw new Error('Malformed BMFF boxes');
  };

  walkBoxes(0, bytes.length);
  if (!isAvifBrand || !sawMdat || !width || !height) throw new Error('Incomplete AVIF');
  assertDimensions(width, height);
  return { width, height };
}

export function inspectImageBytes(bytes: Uint8Array): { mime: string; extension: string; width: number; height: number } {
  if (!bytes.length || bytes.length > MAX_IMAGE_SIZE) {
    throw new HttpError(400, '图片大小必须在 1 字节到 10 MB 之间');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // ICO container validation: check directory count, contiguous frames, and embedded PNGs.
  if (bytes.length >= 22 && view.getUint32(0, true) === 0x00010000) {
    const count = view.getUint16(4, true);
    if (!count || count > 32 || bytes.length < 6 + count * 16) {
      throw new HttpError(400, 'ICO 格式无效');
    }
    let end = 6 + count * 16;
    let maxWidth = 0;
    let maxHeight = 0;
    for (let i = 0; i < count; i++) {
      const entry = 6 + i * 16;
      const length = view.getUint32(entry + 8, true);
      const offset = view.getUint32(entry + 12, true);
      if (!length || offset < end || offset + length > bytes.length) {
        throw new HttpError(400, 'ICO 数据损坏');
      }
      const frame = bytes.subarray(offset, offset + length);
      if (!isPngSignature(frame)) {
        throw new HttpError(400, '仅支持内嵌 PNG 图像的 ICO，请将旧式 BMP 图标转为 PNG 后上传');
      }
      try {
        const dims = parsePng(frame);
        const expectedW = bytes[entry] || 256;
        const expectedH = bytes[entry + 1] || 256;
        if (dims.width !== expectedW || dims.height !== expectedH) {
          throw new Error('ICO dimensions mismatch');
        }
        maxWidth = Math.max(maxWidth, dims.width);
        maxHeight = Math.max(maxHeight, dims.height);
      } catch {
        throw new HttpError(400, 'ICO 内嵌图片无法解码或尺寸不符');
      }
      end = offset + length;
    }
    if (end !== bytes.length) {
      throw new HttpError(400, 'ICO 含有异常尾部数据');
    }
    return { mime: 'image/x-icon', extension: 'ico', width: maxWidth, height: maxHeight };
  }

  try {
    if (isPngSignature(bytes)) {
      const dims = parsePng(bytes);
      return { mime: 'image/png', extension: 'png', ...dims };
    }
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      const dims = parseJpeg(bytes);
      return { mime: 'image/jpeg', extension: 'jpg', ...dims };
    }
    if (bytes.length >= 6 && (ascii(bytes, 0, 6) === 'GIF87a' || ascii(bytes, 0, 6) === 'GIF89a')) {
      const dims = parseGif(bytes);
      return { mime: 'image/gif', extension: 'gif', ...dims };
    }
    if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') {
      const dims = parseWebp(bytes);
      return { mime: 'image/webp', extension: 'webp', ...dims };
    }
    if (bytes.length >= 16 && ascii(bytes, 4, 8) === 'ftyp') {
      const dims = parseAvif(bytes);
      return { mime: 'image/avif', extension: 'avif', ...dims };
    }
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, '图片无法解码或格式不支持，请使用 JPG、PNG、WebP、GIF、AVIF 或 ICO');
  }

  throw new HttpError(400, '图片无法解码或格式不支持，请使用 JPG、PNG、WebP、GIF、AVIF 或 ICO');
}

export function decodeMultipartFilename(raw: string | undefined): string {
  const value = (raw ?? '').trim();
  if (!value) return '';
  let hasHighByte = false;
  const bytes = new Uint8Array(value.length);
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code > 0xff) return value;
    if (code >= 0x80) hasHighByte = true;
    bytes[i] = code;
  }
  if (!hasHighByte) return value;
  try {
    return utf8Decoder.decode(bytes);
  } catch {
    return value;
  }
}

export function safeFilename(raw: string | undefined, extension: string): string {
  const decoded = decodeMultipartFilename(raw).replace(/[\u0000-\u001f\u007f]/g, '');
  const base = decoded.split(/[\\/]/).at(-1)?.trim() ?? '';
  const stem = base.replace(/\.[a-zA-Z0-9]{1,8}$/, '').trim() || 'image';
  const cleanStem = stem.slice(0, 120);
  return `${cleanStem}.${extension}`;
}
