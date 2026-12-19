/**
 * Reads the JSON files out of a .zip archive, for OCF packages (`.ocf.zip`, the format the
 * OCF spec asks exporters to bundle into). No dependencies: the central directory is parsed
 * here and deflated entries are inflated with the platform's `DecompressionStream`
 * ('deflate-raw', in browsers and Node 18+). Every entry's size and CRC-32 are checked.
 *
 * Guards against hostile archives: at most 500 entries, 20 MB of JSON in total and 10 MB
 * per file, no encrypted entries, no ZIP64. Folders, non-JSON files and macOS `__MACOSX`
 * metadata are skipped. Throws an Error with a plain message on anything it cannot read.
 */

export interface ZipJsonFile {
  /** File name without folders. */
  name: string;
  text: string;
}

const MAX_ENTRIES = 500;
const MAX_FILE = 10 * 1024 * 1024;
const MAX_TOTAL = 20 * 1024 * 1024;

let crcTable: Uint32Array | null = null;
export function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) crc = crcTable[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

async function inflateRaw(data: Uint8Array, expected: number): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot unzip files; choose the JSON files of the package instead.');
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    let step: ReadableStreamReadResult<Uint8Array>;
    try {
      step = await reader.read();
    } catch (err) {
      // Corrupt deflate data. Node 24's DecompressionStream rejects with a TypeError whose message is
      // empty (code Z_DATA_ERROR; Node 20 says "invalid distance too far back"), so say it ourselves.
      const why = err instanceof Error && err.message ? `: ${err.message}` : '';
      throw new Error(`the compressed data is damaged and could not be inflated${why}`);
    }
    const { done, value } = step;
    if (done) break;
    size += value.length;
    // Stop early on a zip bomb: more data than the entry declared.
    if (size > expected) {
      await reader.cancel();
      throw new Error('an entry inflates to more than its declared size');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

const isZip = (b: Uint8Array): boolean => b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && (b[2] === 3 || b[2] === 5) && (b[3] === 4 || b[3] === 6);

/** True when the bytes start like a zip archive. */
export function looksLikeZip(bytes: Uint8Array): boolean {
  return isZip(bytes);
}

export async function unzipJsonFiles(bytes: Uint8Array): Promise<ZipJsonFile[]> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (o: number): number => view.getUint16(o, true);
  const u32 = (o: number): number => view.getUint32(o, true);
  if (!isZip(bytes)) throw new Error('This is not a zip file.');
  // End of central directory: the last 22 bytes, or up to 64 KB earlier when there is a comment.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i -= 1) {
    if (u32(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('The zip file is damaged (no central directory).');
  const count = u16(eocd + 10);
  const cdSize = u32(eocd + 12);
  const cdOffset = u32(eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff) throw new Error('ZIP64 archives are not supported; zip the files again with a standard tool.');
  if (count > MAX_ENTRIES) throw new Error(`The zip has ${count} entries; an OCF package has a handful.`);
  if (cdOffset + cdSize > bytes.length) throw new Error('The zip file is damaged (truncated).');

  const out: ZipJsonFile[] = [];
  let total = 0;
  let p = cdOffset;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for (let n = 0; n < count; n += 1) {
    if (p + 46 > bytes.length || u32(p) !== 0x02014b50) throw new Error('The zip file is damaged (bad directory entry).');
    const flags = u16(p + 8);
    const method = u16(p + 10);
    const crc = u32(p + 16);
    const compressed = u32(p + 20);
    const size = u32(p + 24);
    const nameLen = u16(p + 28);
    const extraLen = u16(p + 30);
    const commentLen = u16(p + 32);
    const local = u32(p + 42);
    const path = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;

    const base = path.split('/').pop() ?? '';
    if (path.endsWith('/') || path.startsWith('__MACOSX/') || base.startsWith('._') || !/\.json$/i.test(base)) continue;
    if (flags & 1) throw new Error(`${base} is encrypted; export the package without a password.`);
    if (size > MAX_FILE) throw new Error(`${base} is larger than 10 MB.`);
    total += size;
    if (total > MAX_TOTAL) throw new Error('The zip holds more than 20 MB of JSON.');
    if (local + 30 > bytes.length || u32(local) !== 0x04034b50) throw new Error(`The zip file is damaged (${base}).`);
    const start = local + 30 + u16(local + 26) + u16(local + 28);
    const data = bytes.subarray(start, start + compressed);
    if (data.length !== compressed) throw new Error(`The zip file is damaged (${base} is cut short).`);
    let raw: Uint8Array;
    if (method === 0) raw = data;
    else if (method === 8) {
      try {
        raw = await inflateRaw(data, size);
      } catch (err) {
        throw new Error(`${base} in the zip: ${err instanceof Error ? err.message : String(err)}.`);
      }
    }
    else throw new Error(`${base} uses a compression method (${method}) this reader does not support.`);
    if (raw.length !== size || crc32(raw) !== crc) throw new Error(`${base} in the zip is damaged (size or checksum does not match).`);
    let text: string;
    try {
      text = decoder.decode(raw);
    } catch {
      throw new Error(`${base} is not UTF-8 text.`);
    }
    out.push({ name: base, text });
  }
  if (out.length === 0) throw new Error('The zip has no .json files.');
  return out;
}
