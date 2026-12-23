import { crc32, deflateRawSync } from 'node:zlib';

// A small, bounded ZIP of server-defined OOXML parts. There are no caller-supplied
// paths, data descriptors, executable bits or external relationships.
function archive(parts: Record<string, string>) {
  const files: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [path, xml] of Object.entries(parts)) {
    const name = Buffer.from(path);
    const content = Buffer.from('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + xml);
    const compressed = deflateRawSync(content);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(8, 8);
    header.writeUInt16LE(33, 12); // DOS date 1980-01-01
    header.writeUInt32LE(crc32(content), 14);
    header.writeUInt32LE(compressed.length, 18);
    header.writeUInt32LE(content.length, 22);
    header.writeUInt16LE(name.length, 26);
    files.push(header, name, compressed);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    header.copy(entry, 6, 4);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, name);
    offset += header.length + name.length + compressed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(central.length / 2, 8);
  end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...files, directory, end]);
}

export const officeRels = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const pkg = 'http://schemas.openxmlformats.org/package/2006';
const office = 'application/vnd.openxmlformats-officedocument.';

export function relationships(...links: [type: string, target: string][]) {
  return (
    '<Relationships xmlns="' +
    pkg +
    '/relationships">' +
    links
      .map(
        ([type, target], i) =>
          '<Relationship Id="rId' +
          (i + 1) +
          '" Type="' +
          (type === 'metadata/core-properties' ? pkg + '/relationships' : officeRels) +
          '/' +
          type +
          '" Target="' +
          target +
          '"/>',
      )
      .join('') +
    '</Relationships>'
  );
}

export function escapeText(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export function officeFile(
  title: string,
  main: string,
  parts: Record<string, [type: string, xml: string]>,
  rels: Record<string, string> = {},
) {
  const files: Record<string, string> = {
    '_rels/.rels': relationships(
      ['officeDocument', main],
      ['metadata/core-properties', 'docProps/core.xml'],
    ),
    'docProps/core.xml':
      '<cp:coreProperties xmlns:cp="' +
      pkg +
      '/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>' +
      escapeText(title) +
      '</dc:title></cp:coreProperties>',
    ...rels,
  };
  let types =
    '<Types xmlns="' +
    pkg +
    '/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>';
  for (const [path, [type, xml]] of Object.entries(parts)) {
    files[path] = xml;
    types += '<Override PartName="/' + path + '" ContentType="' + office + type + '+xml"/>';
  }
  files['[Content_Types].xml'] = types + '</Types>';
  return archive(files);
}
