import { crc32, deflateRawSync } from 'node:zlib';

// Small synthetic XML fixtures with real deflated parts and checksums.
export function officeZip(entries: Record<string, string>) {
  const files: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  const xml = { '[Content_Types].xml': '<Types/>', ...entries };
  for (const [name, text] of Object.entries(xml)) {
    const path = Buffer.from(name);
    const content = Buffer.from(text);
    const compressed = deflateRawSync(content);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(8, 8);
    header.writeUInt32LE(crc32(content), 14);
    header.writeUInt32LE(compressed.length, 18);
    header.writeUInt32LE(content.length, 22);
    header.writeUInt16LE(path.length, 26);
    const item = Buffer.alloc(46);
    item.writeUInt32LE(0x02014b50);
    header.copy(item, 6, 4);
    item.writeUInt32LE(offset, 42);
    files.push(header, path, compressed);
    directory.push(item, path);
    offset += header.length + path.length + compressed.length;
  }
  const table = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(directory.length / 2, 8);
  end.writeUInt16LE(directory.length / 2, 10);
  end.writeUInt32LE(table.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...files, table, end]);
}

export function officeExamples() {
  return [
    {
      name: '업무.docx',
      expect: '업무 계획\n검수',
      data: officeZip({
        'word/document.xml':
          '<w:document xmlns:w="urn:word"><w:body><w:p><w:r><w:t>업무 </w:t></w:r><w:r><w:t>계획</w:t></w:r><w:del><w:r><w:t>삭제</w:t></w:r></w:del></w:p><w:p><w:r><w:rPr><w:vanish/></w:rPr><w:t>숨김</w:t></w:r><w:r><w:t>검수</w:t></w:r></w:p></w:body></w:document>',
        'word/comments.xml': '<comments>내부 주석</comments>',
      }),
    },
    {
      name: '일정.xlsx',
      expect: '[진행]\nA1=검토\tC1=4\nA2=테스트',
      data: officeZip({
        'xl/workbook.xml':
          '<workbook xmlns:r="urn:rels"><sheets><sheet name="진행" r:id="a"/><sheet name="숨김" state="veryHidden" r:id="b"/></sheets></workbook>',
        'xl/_rels/workbook.xml.rels':
          '<Relationships><Relationship Id="a" Target="/xl/worksheets/sheet2.xml"/><Relationship Id="b" Target="worksheets/sheet1.xml"/></Relationships>',
        'xl/sharedStrings.xml':
          '<sst><si><t>검토</t><rPh><t>발음</t></rPh></si><si><t>사용 안 함</t></si></sst>',
        'xl/worksheets/sheet1.xml':
          '<worksheet><sheetData><row><c r="A1"><v>0</v></c></row></sheetData></worksheet>',
        'xl/worksheets/sheet2.xml':
          '<worksheet><cols><col min="2" max="2" hidden="1"/></cols><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="B1"><v>1</v></c><c r="C1"><f>2+2</f><v>4</v></c></row><row><c r="A2" t="inlineStr"><is><t>테스트</t></is></c></row><row hidden="1"><c r="A3"><v>2</v></c></row></sheetData></worksheet>',
      }),
    },
    {
      name: '계획.pptx',
      expect: '[슬라이드 1]\n할 일',
      data: officeZip({
        'ppt/presentation.xml':
          '<p:presentation xmlns:r="urn:rels" xmlns:p="urn:ppt"><p:sldIdLst><p:sldId id="442" r:id="a"/><p:sldId id="271" r:id="b"/></p:sldIdLst></p:presentation>',
        'ppt/_rels/presentation.xml.rels':
          '<Relationships><Relationship Id="a" Target="slides/slide2.xml"/><Relationship Id="b" Target="slides/slide1.xml"/></Relationships>',
        'ppt/slides/slide1.xml': '<sld show="0"><p><r><t>숨김</t></r></p></sld>',
        'ppt/slides/slide2.xml':
          '<sld><p><r><t>할 일</t></r></p><sp><nvSpPr><cNvPr hidden="1"/></nvSpPr><p><r><t>숨긴 도형</t></r></p></sp></sld>',
        'ppt/notesSlides/notesSlide2.xml': '<p><r><t>발표자 노트</t></r></p>',
      }),
    },
  ];
}
