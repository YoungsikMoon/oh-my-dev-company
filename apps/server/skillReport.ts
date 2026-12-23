import { escapeText, officeFile, officeRels, relationships } from './skillArchive.ts';
import { reject } from './projects.ts';

type Block = { text: string; heading: boolean } | { rows: string[][] };
function pipeRow(line: string) {
  return line
    .trim()
    .replace(/^\||\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((value) => value.trim().replaceAll('\\|', '|'));
}

// Keep prose and code as data. Tables in ordinary Markdown or TSV can be edited
// as real cells; no Markdown renderer, embedded HTML or remote resources run.
export function reportBlocks(text: string) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  for (let i = 0; i < lines.length;) {
    const value = lines[i++];
    if (value.includes('\t')) {
      const rows = [value.split('\t')];
      while (lines[i]?.includes('\t')) rows.push(lines[i++].split('\t'));
      blocks.push({ rows });
    } else if (
      value.includes('|') &&
      lines[i]?.includes('|') &&
      pipeRow(lines[i]).every((cell) => /^:?-{3,}:?$/.test(cell))
    ) {
      const rows = [pipeRow(value)];
      i++;
      while (lines[i]?.includes('|')) rows.push(pipeRow(lines[i++]));
      blocks.push({ rows });
    } else {
      const heading = /^#{1,6}\s+/.test(value);
      blocks.push({
        heading,
        text: heading ? value.replace(/^#{1,6}\s+/, '') : value.replace(/^[-*+] +/, '• '),
      });
    }
  }
  return blocks;
}

export type Report = ReturnType<typeof reportBlocks>;

export function htmlReport(title: string, blocks: Report) {
  const body = blocks
    .map((block) => {
      if ('rows' in block)
        return (
          '<table>' +
          block.rows
            .map((row, index) => {
              const cell = index ? 'td' : 'th';
              return (
                '<tr>' +
                row
                  .map((value) => '<' + cell + '>' + escapeText(value) + '</' + cell + '>')
                  .join('') +
                '</tr>'
              );
            })
            .join('') +
          '</table>'
        );
      return block.heading
        ? '<h2>' + escapeText(block.text) + '</h2>'
        : '<p>' + escapeText(block.text) + '</p>';
    })
    .join('\n');
  return Buffer.from(
    '<!doctype html><html lang="ko"><head><meta charset="utf-8">' +
      "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\">" +
      '<meta name="viewport" content="width=device-width,initial-scale=1"><title>' +
      escapeText(title) +
      '</title><style>' +
      'body{max-width:850px;margin:auto;padding:1.5rem;color:#19253a;font:16px/1.65 "Malgun Gothic",sans-serif;overflow-wrap:anywhere}' +
      'aside{font-size:14px;background:#f1f5fa;padding:12px}h1,h2{line-height:1.35;break-after:avoid}h1{border-bottom:2px solid #136952;padding-bottom:.5em}h2{font-size:1.3em;color:#136952}' +
      'p{margin:.3em 0;white-space:pre-wrap;min-height:.6em}table{border-collapse:collapse;width:100%;margin:1em 0}tr{break-inside:avoid}th,td{padding:.4em;text-align:left;border:1px solid #bccad5}th{background:#edf4f8}' +
      '@page{margin:18mm}@media print{aside{display:none}body{padding:0;font-size:11pt}}</style></head><body>' +
      '<aside>본문을 눌러 수정할 수 있습니다. 변경 내용은 원본에 저장되지 않습니다. Ctrl+P를 누르고 인쇄 대상에서 PDF로 저장을 선택하세요.</aside>' +
      '<main contenteditable="plaintext-only" spellcheck="false"><h1>' +
      escapeText(title) +
      '</h1>' +
      body +
      '</main></body></html>',
  );
}

function paragraph(value: string, kind: 'title' | 'section' | 'body' | 'header' = 'body') {
  const size = { title: 36, section: 27, body: 22, header: 22 }[kind];
  const heading = kind === 'title' || kind === 'section';
  return (
    '<w:p><w:pPr>' +
    (heading ? '<w:keepNext/>' : '') +
    '<w:spacing w:before="' +
    (heading ? 180 : 40) +
    '" w:after="90"/>' +
    (kind === 'section' ? '<w:outlineLvl w:val="0"/>' : '') +
    '</w:pPr><w:r><w:rPr><w:rFonts w:ascii="Malgun Gothic" w:hAnsi="Malgun Gothic" w:eastAsia="Malgun Gothic"/>' +
    (kind !== 'body' ? '<w:b/>' : '') +
    '<w:color w:val="' +
    (kind === 'section' ? '136952' : '19253A') +
    '"/><w:sz w:val="' +
    size +
    '"/><w:lang w:eastAsia="ko-KR"/></w:rPr><w:t xml:space="preserve">' +
    escapeText(value) +
    '</w:t></w:r></w:p>'
  );
}

function wordTable(rows: string[][]) {
  const cols = Math.max(...rows.map((row) => row.length));
  // Wide or very sparse sheets are more readable as text than tiny page columns.
  if (cols > 8) return rows.map((row) => paragraph(row.join(' | '))).join('');
  const width = Math.floor(9360 / cols);
  const edges = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
    .map((edge) => '<w:' + edge + ' w:val="single" w:sz="4" w:color="C6D2DA"/>')
    .join('');
  return (
    '<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>' +
    edges +
    '</w:tblBorders></w:tblPr><w:tblGrid>' +
    ('<w:gridCol w:w="' + width + '"/>').repeat(cols) +
    '</w:tblGrid>' +
    rows
      .map(
        (row, index) =>
          '<w:tr>' +
          (index ? '' : '<w:trPr><w:tblHeader/></w:trPr>') +
          row
            .map(
              (value) =>
                '<w:tc><w:tcPr><w:tcW w:w="' +
                width +
                '" w:type="dxa"/>' +
                (index ? '' : '<w:shd w:val="clear" w:fill="EDF4F8"/>') +
                '</w:tcPr>' +
                paragraph(value, index ? 'body' : 'header') +
                '</w:tc>',
            )
            .join('') +
          '</w:tr>',
      )
      .join('') +
    '</w:tbl><w:p/>'
  );
}

export function wordReport(title: string, blocks: Report) {
  const body = blocks
    .map((block) =>
      'rows' in block
        ? wordTable(block.rows)
        : paragraph(block.text, block.heading ? 'section' : 'body'),
    )
    .join('');
  const main = 'word/document.xml';
  return officeFile(title, main, {
    [main]: [
      'wordprocessingml.document.main',
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
        paragraph(title, 'title') +
        body +
        '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>' +
        '<w:pgMar w:top="1200" w:right="1273" w:bottom="1200" w:left="1273" w:header="600" w:footer="600" w:gutter="0"/>' +
        '</w:sectPr></w:body></w:document>',
    ],
  });
}

const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
function column(index: number) {
  let name = '';
  while (index > 0) {
    index--;
    name = String.fromCharCode(65 + (index % 26)) + name;
    index = Math.floor(index / 26);
  }
  return name;
}

export function sheetReport(title: string, blocks: Report) {
  let number = 0;
  const widths: number[] = [];
  function row(values: string[], header: boolean) {
    if (values.length > 16384) reject('Excel 한 행에 16,384개 이하의 열을 넣어 주세요.');
    number++;
    const cells = values
      .map((value, index) => {
        if (value.length > 32767) reject('Excel 한 셀의 내용을 32,767자 이내로 나눠 주세요.');
        widths[index] = Math.max(
          widths[index] ?? 14,
          Math.min(68, 3 + value.replace(/[^\x00-\x7f]/g, 'xx').length),
        );
        const start = '<c r="' + column(index + 1) + number + '" s="' + Number(header) + '"';
        if (!header && value.length <= 15 && /^-?(0|[1-9]\d*)(\.\d+)?$/.test(value))
          return start + ' t="n"><v>' + value + '</v></c>';
        // Inline strings never become Excel formulas. Escape OOXML's own control syntax too.
        return (
          start +
          ' t="inlineStr"><is><t xml:space="preserve">' +
          escapeText(value.replace(/_(?=x[0-9a-f]{4}_)/gi, '_x005F_')) +
          '</t></is></c>'
        );
      })
      .join('');
    return '<row r="' + number + '">' + cells + '</row>';
  }
  const data = blocks
    .map((block) =>
      'rows' in block
        ? block.rows.map((cells, i) => row(cells, !i)).join('')
        : row([block.text], block.heading),
    )
    .join('');
  const columns = widths
    .map(
      (width, i) =>
        '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + width + '" customWidth="1"/>',
    )
    .join('');
  const main = 'xl/workbook.xml';
  const styles =
    '<styleSheet xmlns="' +
    spreadsheet +
    '"><fonts count="2">' +
    '<font><sz val="11"/><name val="Malgun Gothic"/></font><font><b/><sz val="11"/><name val="Malgun Gothic"/></font></fonts>' +
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDBEEE8"/></patternFill></fill></fills>' +
    '<borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="2">' +
    [0, 1]
      .map(
        (i) =>
          '<xf numFmtId="0" fontId="' +
          i +
          '" fillId="' +
          i * 2 +
          '" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>',
      )
      .join('') +
    '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  return officeFile(
    title,
    main,
    {
      [main]: [
        'spreadsheetml.sheet.main',
        '<workbook xmlns="' +
          spreadsheet +
          '" xmlns:r="' +
          officeRels +
          '"><sheets><sheet name="업무 결과" sheetId="1" r:id="rId1"/></sheets></workbook>',
      ],
      'xl/worksheets/sheet1.xml': [
        'spreadsheetml.worksheet',
        '<worksheet xmlns="' +
          spreadsheet +
          '"><cols>' +
          columns +
          '</cols><sheetData>' +
          data +
          '</sheetData></worksheet>',
      ],
      'xl/styles.xml': ['spreadsheetml.styles', styles],
    },
    {
      'xl/_rels/workbook.xml.rels': relationships(
        ['worksheet', 'worksheets/sheet1.xml'],
        ['styles', 'styles.xml'],
      ),
    },
  );
}
