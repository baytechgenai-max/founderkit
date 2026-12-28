/**
 * Reads the JSON files out of a .zip archive, for OCF packages (`.ocf.zip`, the format the
 * OCF spec asks exporters to bundle into), and writes one (`zipFiles`, stored entries, for the OCF export). No dependencies: the central directory is parsed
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

/** One file to put in a zip: its path inside the archive and its contents (text is written as UTF-8). */
export interface ZipEntry {
  name: string;
  data: Uint8Array | string;
}

/**
 * Writes a zip archive of the given files, stored (no compression: an OCF package is a few kilobytes of JSON,
 * and stored entries need no `CompressionStream`, so this is synchronous everywhere). Every entry carries its
 * CRC-32 and UTF-8 name flag; `date` (default 1980-01-01, the earliest DOS date) is the modification time
 * written for every entry, so the same files give the same bytes. No ZIP64: at most 65,535 entries and 4 GB.
 */
export function zipFiles(entries: ZipEntry[], date?: Date): Uint8Array {
  const enc = new TextEncoder();
  const d = date ?? new Date(Date.UTC(1980, 0, 1));
  const year = Math.min(2107, Math.max(1980, d.getUTCFullYear()));
  const dosTime = ((d.getUTCHours() & 31) << 11) | ((d.getUTCMinutes() & 63) << 5) | ((d.getUTCSeconds() >> 1) & 31);
  const dosDate = (((year - 1980) & 127) << 9) | (((d.getUTCMonth() + 1) & 15) << 5) | (d.getUTCDate() & 31);
  const files = entries.map((e) => {
    const data = typeof e.data === 'string' ? enc.encode(e.data) : e.data;
    return { name: enc.encode(e.name), data, crc: crc32(data) };
  });
  if (files.length > 0xffff) throw new Error('A zip holds at most 65,535 files here.');
  const size = files.reduce((s, f) => s + 30 + f.name.length + f.data.length + 46 + f.name.length, 22);
  if (size > 0xffffffff) throw new Error('A zip of more than 4 GB needs ZIP64, which this writer does not do.');
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  let p = 0;
  const offsets: number[] = [];
  const header = (sig: number, f: (typeof files)[number], central: boolean, offset: number): void => {
    view.setUint32(p, sig, true);
    p += 4;
    if (central) {
      view.setUint16(p, 20, true); // made by: version 2.0
      p += 2;
    }
    view.setUint16(p, 20, true); // needed to extract: 2.0
    view.setUint16(p + 2, 0x0800, true); // UTF-8 names
    view.setUint16(p + 4, 0, true); // stored
    view.setUint16(p + 6, dosTime, true);
    view.setUint16(p + 8, dosDate, true);
    view.setUint32(p + 10, f.crc, true);
    view.setUint32(p + 14, f.data.length, true);
    view.setUint32(p + 18, f.data.length, true);
    view.setUint16(p + 22, f.name.length, true);
    view.setUint16(p + 24, 0, true); // extra
    p += 26;
    if (central) {
      view.setUint16(p, 0, true); // comment
      view.setUint16(p + 2, 0, true); // disk
      view.setUint16(p + 4, 0, true); // internal attributes
      view.setUint32(p + 6, 0, true); // external attributes
      view.setUint32(p + 10, offset, true);
      p += 14;
    }
    out.set(f.name, p);
    p += f.name.length;
  };
  for (const f of files) {
    offsets.push(p);
    header(0x04034b50, f, false, 0);
    out.set(f.data, p);
    p += f.data.length;
  }
  const cdStart = p;
  files.forEach((f, i) => header(0x02014b50, f, true, offsets[i]!));
  const cdSize = p - cdStart;
  view.setUint32(p, 0x06054b50, true);
  view.setUint16(p + 4, 0, true);
  view.setUint16(p + 6, 0, true);
  view.setUint16(p + 8, files.length, true);
  view.setUint16(p + 10, files.length, true);
  view.setUint32(p + 12, cdSize, true);
  view.setUint32(p + 16, cdStart, true);
  view.setUint16(p + 20, 0, true);
  return out;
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
  const seen = new Set<string>();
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
    const external = u32(p + 38);
    const local = u32(p + 42);
    if (p + 46 + nameLen > bytes.length) throw new Error('The zip file is damaged (bad directory entry).');
    const path = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;

    // Names are never written to disk here, but a name that leaves the folder or is absolute marks a hostile
    // archive: refuse it rather than silently treating `../Transactions.ocf.json` as a package file.
    const normal = path.replace(/\\/g, '/');
    if (/^\/|^[A-Za-z]:/.test(normal)) throw new Error(`The zip has an entry with an absolute path ("${path}"); an OCF package holds plain .json files.`);
    const segments = normal.split('/').filter((seg) => seg !== '' && seg !== '.');
    if (segments.includes('..')) throw new Error(`The zip has an entry with a path outside its folder ("${path}"); an OCF package holds plain .json files.`);
    const base = segments[segments.length - 1] ?? '';
    if (path.endsWith('/') || path.startsWith('__MACOSX/') || segments.includes('__MACOSX') || base.startsWith('._') || !/\.json$/i.test(base)) continue;
    // A symbolic link (Unix mode S_IFLNK in the external attributes) is not a JSON file: never read its text.
    if (((external >>> 16) & 0o170000) === 0o120000) continue;
    if (seen.has(base)) throw new Error(`The zip has two files named ${base}; an OCF package has one of each.`);
    seen.add(base);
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
