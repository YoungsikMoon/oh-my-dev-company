// Original OMDC pixel art. Run with Node 24 to rebuild the Windows app icon.
import { writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

const colors = { '.': 0, '#': 0x4946c8ff, '+': 0x333099ff, W: 0xffffffff, M: 0x71f5d1ff };
const pixels = [
  '...##########...',
  '.##############.',
  '.#########MMMM#.',
  '###WWWW###MMMM##',
  '###WWWW###MMMM##',
  '###WWWW###MMMM##',
  '###WWWW###++++##',
  '###++++#########',
  '################',
  '###WWWW##WWWW###',
  '###WWWW##WWWW###',
  '###WWWW##WWWW###',
  '###WWWW##WWWW###',
  '.##++++##++++##.',
  '.##############.',
  '...##########...',
];

function chunk(name, data = Buffer.alloc(0)) {
  const bytes = Buffer.alloc(data.length + 12);
  bytes.writeUInt32BE(data.length);
  bytes.write(name, 4, 'ascii');
  data.copy(bytes, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
  return bytes;
}

function png(size) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size);
  header.writeUInt32BE(size, 4);
  header.set([8, 6], 8); // 8-bit RGBA
  const stride = 1 + size * 4; // One zero-valued PNG filter byte per row
  const rows = Buffer.alloc(size * stride);
  const scale = size / pixels.length;
  for (let y = 0; y < size; y++) {
    const row = pixels[Math.floor(y / scale)];
    for (let x = 0; x < size; x++) {
      rows.writeUInt32BE(colors[row[Math.floor(x / scale)]], y * stride + 1 + x * 4);
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND'),
  ]);
}

const sizes = [16, 32, 48, 64, 128, 256];
const directory = Buffer.alloc(6 + 16 * sizes.length);
directory.writeUInt16LE(1, 2); // ICO
directory.writeUInt16LE(sizes.length, 4);
let offset = directory.length;
const images = sizes.map((size, i) => {
  const image = png(size);
  const pos = 6 + i * 16;
  const side = size === 256 ? 0 : size;
  directory.set([side, side, 0, 0, 1, 0, 32, 0], pos);
  directory.writeUInt32LE(image.length, pos + 8);
  directory.writeUInt32LE(offset, pos + 12);
  offset += image.length;
  return image;
});

const target = new URL('../apps/desktop/icons/icon.ico', import.meta.url);
writeFileSync(target, Buffer.concat([directory, ...images]));
