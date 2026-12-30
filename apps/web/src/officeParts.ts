import { t as tr } from './i18n.ts';
// Read selected Open XML parts in memory. Never unpack a directory, execute
// macros, follow external relationships, or inflate media and embedded files.
const maxEntry = 4 * 1024 * 1024;
const maxTotal = 12 * 1024 * 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true });

export function invalidOffice(): never {
  throw new Error(tr('chat.chooseAValidOfficeDocumentWithoutAPassword'));
}

type Entry = { at: number; size: number; packed: number; method: number; crc: number };
function directory(data: DataView) {
  const u16 = (p: number) => data.getUint16(p, true);
  const u32 = (p: number) => data.getUint32(p, true);
  const nameAt = (p: number, length: number) => utf8.decode(new Uint8Array(data.buffer, p, length));
  let end = data.byteLength - 22;
  while (
    end >= 0 &&
    data.byteLength - end <= 65557 &&
    (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== data.byteLength)
  )
    end--;
  if (end < 0 || u32(end) !== 0x06054b50 || u32(end + 4) !== 0 || u16(end + 8) !== u16(end + 10))
    invalidOffice();
  const count = u16(end + 10);
  const start = u32(end + 16);
  if (count > 4096 || start + u32(end + 12) !== end) invalidOffice();
  const parts = new Map<string, Entry>();
  let p = start;
  for (let i = 0; i < count; i++) {
    if (u32(p) !== 0x02014b50 || u16(p + 8) & 1) invalidOffice();
    const length = u16(p + 28);
    const name = nameAt(p + 46, length);
    const local = u32(p + 42);
    const method = u16(p + 10);
    const packed = u32(p + 20);
    const at = local + 30 + length + u16(local + 28);
    if (
      !length ||
      parts.has(name) ||
      u32(local) !== 0x04034b50 ||
      u16(local + 6) !== u16(p + 8) ||
      u16(local + 8) !== method ||
      u16(local + 26) !== length ||
      at + packed > start ||
      nameAt(local + 30, length) !== name ||
      /(?:^|\/)vbaProject\.bin$/i.test(name)
    )
      invalidOffice();
    parts.set(name, { at, packed, method, size: u32(p + 24), crc: u32(p + 16) });
    p += 46 + length + u16(p + 30) + u16(p + 32);
  }
  if (p !== end || !parts.has('[Content_Types].xml')) invalidOffice();
  return parts;
}

const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let i = 0; i < 8; i++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  return value;
});

async function readPart(buffer: ArrayBuffer, entry: Entry) {
  const { at, packed, size, method, crc } = entry;
  if (method !== 8 && method !== 0) invalidOffice();
  // Limit the input per pull as well as the output, so even a malicious
  // stream cannot make the browser inflate the entire archive in one pass.
  let position = at;
  const data = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (position === at + packed) return controller.close();
      const length = Math.min(8192, at + packed - position);
      controller.enqueue(new Uint8Array(buffer, position, length));
      position += length;
    },
  });
  const reader = (
    method === 8 ? data.pipeThrough(new DecompressionStream('deflate-raw')) : data
  ).getReader();
  // The ZIP header is untrusted. Stop at its declared size even if the
  // decompressor has additional data, before allocating or parsing any more.
  const decoded = new Uint8Array(size);
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.length > size) invalidOffice();
      decoded.set(value, offset);
      offset += value.length;
    }
  } finally {
    await reader.cancel();
  }
  let check = 0xffffffff;
  for (const byte of decoded) check = (check >>> 8) ^ crcTable[(check ^ byte) & 255];
  if (offset !== size || ~check >>> 0 !== crc) invalidOffice();
  return utf8.decode(decoded);
}

export async function officeParts(file: File) {
  const buffer = await file.arrayBuffer();
  const parts = directory(new DataView(buffer));
  let remaining = maxTotal;
  return {
    has: (name: string) => parts.has(name),
    async xml(path: string, root: string) {
      const entry = parts.get(path);
      if (!entry || entry.size > maxEntry || entry.size > remaining) invalidOffice();
      remaining -= entry.size;
      const xml = await readPart(buffer, entry);
      if (/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(xml)) invalidOffice();
      // Bound DOM size independently of bytes. A very small tag can
      // otherwise create hundreds of thousands of nodes in one part.
      let tags = 0;
      for (let i = xml.indexOf('<'); i !== -1; i = xml.indexOf('<', i + 1)) {
        if (xml[i + 1] !== '/' && ++tags > 100_000) invalidOffice();
      }
      const doc = new DOMParser().parseFromString(xml, 'application/xml');
      if (
        doc.documentElement.localName !== root ||
        doc.getElementsByTagNameNS('*', 'parsererror').length
      )
        invalidOffice();
      return doc.documentElement;
    },
  };
}
export type OfficeParts = Awaited<ReturnType<typeof officeParts>>;
