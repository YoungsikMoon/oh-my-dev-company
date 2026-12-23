import { escapeText, officeFile, officeRels, relationships } from './skillArchive.ts';
import type { Report } from './skillReport.ts';
import { reject } from './projects.ts';

const a = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const ns =
  ' xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="' +
  a +
  '" xmlns:r="' +
  officeRels +
  '"';
const masterMap = '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>';
const tree =
  '<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
  '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const end = '</p:spTree></p:cSld>';

function theme() {
  const palette = {
    dk1: '19253A',
    lt1: 'FFFFFF',
    dk2: '295161',
    lt2: 'EDF4F8',
    accent1: '136952',
    accent2: '275880',
    accent3: '765686',
    accent4: '945325',
    accent5: '526338',
    accent6: '85394B',
    hlink: '275880',
    folHlink: '765686',
  };
  const colors = Object.entries(palette)
    .map(([key, color]) => '<a:' + key + '><a:srgbClr val="' + color + '"/></a:' + key + '>')
    .join('');
  const fonts =
    '<a:latin typeface="Malgun Gothic"/><a:ea typeface="Malgun Gothic"/><a:cs typeface="Arial"/>';
  // DrawingML style matrices require at least three entries per list.
  const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  return (
    '<a:theme xmlns:a="' +
    a +
    '" name="OMDC"><a:themeElements><a:clrScheme name="OMDC">' +
    colors +
    '</a:clrScheme><a:fontScheme name="OMDC"><a:majorFont>' +
    fonts +
    '</a:majorFont><a:minorFont>' +
    fonts +
    '</a:minorFont></a:fontScheme><a:fmtScheme name="OMDC"><a:fillStyleLst>' +
    fill.repeat(3) +
    '</a:fillStyleLst><a:lnStyleLst>' +
    ('<a:ln w="12700">' + fill + '</a:ln>').repeat(3) +
    '</a:lnStyleLst><a:effectStyleLst>' +
    '<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3) +
    '</a:effectStyleLst><a:bgFillStyleLst>' +
    fill.repeat(3) +
    '</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>'
  );
}

function shape(
  id: number,
  name: string,
  lines: string[],
  y: number,
  height: number,
  size: number,
  color: string,
) {
  return (
    '<p:sp><p:nvSpPr><p:cNvPr id="' +
    id +
    '" name="' +
    name +
    '"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>' +
    '<p:spPr><a:xfrm><a:off x="710000" y="' +
    y +
    '"/><a:ext cx="10750000" cy="' +
    height +
    '"/></a:xfrm>' +
    '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody>' +
    '<a:bodyPr lIns="0" rIns="0" tIns="0" bIns="0"><a:normAutofit/></a:bodyPr><a:lstStyle/>' +
    lines
      .map(
        (value) =>
          '<a:p><a:pPr><a:spcAft><a:spcPts val="450"/></a:spcAft><a:buNone/></a:pPr>' +
          '<a:r><a:rPr lang="ko-KR" sz="' +
          size +
          '" b="' +
          Number(id === 2) +
          '"><a:solidFill><a:srgbClr val="' +
          color +
          '"/></a:solidFill><a:latin typeface="Malgun Gothic"/><a:ea typeface="Malgun Gothic"/></a:rPr><a:t>' +
          escapeText(value) +
          '</a:t></a:r></a:p>',
      )
      .join('') +
    '</p:txBody></p:sp>'
  );
}

// Split before a wide Korean line overflows. Keep Unicode code points intact.
function wrap(value: string, limit: number) {
  const lines: string[] = [];
  let line = '',
    width = 0;
  for (const char of value) {
    const units = char.charCodeAt(0) < 128 ? 0.62 : 1;
    if (width + units > limit) {
      lines.push(line);
      line = '';
      width = 0;
    }
    line += char;
    width += units;
  }
  if (line) lines.push(line);
  return lines;
}

function pages(title: string, blocks: Report) {
  const all: { heading: string; lines: string[] }[] = [];
  let heading = title;
  let lines: string[] = [];
  function flush() {
    if (all.length >= 320) reject('발표 자료가 320장을 초과합니다. 내용을 나눠 저장하세요.');
    all.push({ heading, lines });
    lines = [];
  }
  function add(text: string) {
    for (const line of wrap(text, 35)) {
      if (lines.length === 9) flush();
      lines.push(line);
    }
  }
  for (const block of blocks) {
    if ('rows' in block) {
      for (const row of block.rows) add(row.join('  |  '));
    } else if (block.heading && block.text) {
      if (lines.length || heading !== title) flush();
      const [first, ...rest] = wrap(block.text, 26);
      heading = first;
      rest.forEach(add);
    } else if (block.text.trim()) add(block.text);
  }
  if (lines.length || heading || !all.length) flush();
  return all;
}

export function slideReport(title: string, blocks: Report) {
  const slides = pages(title, blocks);
  const main = 'ppt/presentation.xml';
  const parts: Record<string, [string, string]> = {
    [main]: [
      'presentationml.presentation.main',
      '<p:presentation' +
        ns +
        '><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>' +
        slides
          .map((_, i) => '<p:sldId id="' + (i + 256) + '" r:id="rId' + (i + 2) + '"/>')
          .join('') +
        '</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>',
    ],
    'ppt/slideMasters/slideMaster1.xml': [
      'presentationml.slideMaster',
      '<p:sldMaster' +
        ns +
        '>' +
        tree +
        end +
        '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>' +
        '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>',
    ],
    'ppt/slideLayouts/slideLayout1.xml': [
      'presentationml.slideLayout',
      '<p:sldLayout' +
        ns +
        ' type="blank" preserve="1">' +
        tree +
        end +
        masterMap +
        '</p:sldLayout>',
    ],
    'ppt/theme/theme1.xml': ['theme', theme()],
  };
  const rels: Record<string, string> = {
    'ppt/_rels/presentation.xml.rels': relationships(
      ['slideMaster', 'slideMasters/slideMaster1.xml'],
      ...slides.map((_, i): [string, string] => ['slide', 'slides/slide' + (i + 1) + '.xml']),
    ),
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': relationships(
      ['slideLayout', '../slideLayouts/slideLayout1.xml'],
      ['theme', '../theme/theme1.xml'],
    ),
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': relationships([
      'slideMaster',
      '../slideMasters/slideMaster1.xml',
    ]),
  };
  slides.forEach(({ heading, lines }, i) => {
    const file = 'slide' + (i + 1) + '.xml';
    const compact = heading.length > 26;
    parts['ppt/slides/' + file] = [
      'presentationml.slide',
      '<p:sld' +
        ns +
        '>' +
        tree +
        shape(2, '제목', [heading], 400000, 1000000, compact ? 1500 : 2800, '136952') +
        shape(3, '본문', lines.length ? lines : [''], 1500000, 4550000, 2100, '19253A') +
        shape(
          4,
          '쪽 번호',
          [i + 1 + ' / ' + slides.length + '     ' + title],
          6200000,
          485000,
          1050,
          '52647A',
        ) +
        end +
        masterMap +
        '</p:sld>',
    ];
    rels['ppt/slides/_rels/' + file + '.rels'] = relationships([
      'slideLayout',
      '../slideLayouts/slideLayout1.xml',
    ]);
  });
  return officeFile(title, main, parts, rels);
}
