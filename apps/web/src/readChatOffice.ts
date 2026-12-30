import { t as tr } from './i18n.ts';
import { chatFileCharacters } from '../../../packages/contracts/chatFiles.ts';
import { invalidOffice, officeParts, type OfficeParts } from './officeParts.ts';

function find(node: Element, tag: string) {
  return Array.from(node.getElementsByTagNameNS('*', tag));
}

function attr(node: Element, key: string) {
  return Array.from(node.attributes).find((a) => a.localName === key)?.value;
}
function on(value?: string) {
  return value === '1' || value === 'true' || value === 'on';
}

class OfficeProblem extends Error {}

function checkLength(length: number) {
  if (length > chatFileCharacters)
    throw new OfficeProblem(tr('chat.documentExceeds30000CharactersSaveOnlyThe'));
}

function paragraphs(doc: Element, word: boolean, hidden = new Set<string>()) {
  let text = '';
  function walk(node: Element, depth: number) {
    if (depth > 64) invalidOffice();
    const tag = node.localName;
    if (['del', 'moveFrom', 'Fallback'].includes(tag)) return;
    if (word && tag === 'r' && (find(node, 'vanish').length || find(node, 'webHidden').length))
      return;
    if (word && hidden.size && ['r', 'p'].includes(tag)) {
      const style = find(node, tag + 'Style')[0];
      if (style && hidden.has(attr(style, 'val') ?? '')) return;
    }
    if (tag === 't') {
      if (node.parentElement?.localName === 'r') text += node.textContent;
    } else if (tag === 'tab' && node.parentElement?.localName === 'r') text += '\t';
    else if (tag === 'br' || tag === 'cr') text += '\n';
    else {
      const start = text.length;
      for (const child of node.children) walk(child, depth + 1);
      if (tag === 'p' && text.length > start) text += '\n';
    }
    checkLength(text.length - 1);
  }
  walk(doc, 0);
  return text.trim();
}

async function hiddenStyles(parts: OfficeParts) {
  const hidden = new Set<string>();
  if (!parts.has('word/styles.xml')) return hidden;
  const styles = await parts.xml('word/styles.xml', 'styles');
  for (const style of styles.children) {
    const id = attr(style, 'styleId');
    if (id && (find(style, 'vanish').length || find(style, 'webHidden').length)) hidden.add(id);
  }
  return hidden;
}

// Use the document's sheet/slide order, never the ZIP order. Only internal
// relationships matching a fixed Office path template are eligible.
async function pages(parts: OfficeParts, slides: boolean) {
  const folder = slides ? 'ppt/' : 'xl/';
  const root = slides ? 'presentation' : 'workbook';
  const doc = await parts.xml(folder + root + '.xml', root);
  const links = await parts.xml(folder + '_rels/' + root + '.xml.rels', 'Relationships');
  const targets = new Map<string, string>();
  const allowed = slides ? /^slides\/slide\d+\.xml$/ : /^worksheets\/sheet\d+\.xml$/;
  for (const item of find(links, 'Relationship')) {
    const id = item.getAttribute('Id');
    const target = item.getAttribute('Target');
    if (!id || !target || item.getAttribute('TargetMode') === 'External') continue;
    const relative = target.startsWith('/' + folder) ? target.slice(folder.length + 1) : target;
    if (allowed.test(relative)) targets.set(id, folder + relative);
  }
  const list = find(doc, slides ? 'sldId' : 'sheet');
  if (list.length > 200) invalidOffice();
  const result: string[] = [];
  const shared =
    !slides && parts.has('xl/sharedStrings.xml')
      ? Array.from((await parts.xml('xl/sharedStrings.xml', 'sst')).children)
          .filter((node) => node.localName === 'si')
          .map(cellText)
      : [];
  for (const [index, item] of list.entries()) {
    if (!slides && !['visible', null].includes(item.getAttribute('state'))) continue;
    const id = Array.from(item.attributes).find(
      (a) => a.localName === 'id' && a.namespaceURI,
    )?.value;
    const path = targets.get(id ?? '');
    if (!path) invalidOffice();
    const page = await parts.xml(path, slides ? 'sld' : 'worksheet');
    if (slides) {
      if (page.hasAttribute('show') && !on(page.getAttribute('show')!)) continue;
      for (const props of find(page, 'cNvPr')) {
        if (on(attr(props, 'hidden'))) props.parentElement?.parentElement?.remove();
      }
    }
    const body = slides ? paragraphs(page, false) : worksheet(page, shared);
    const title = slides ? tr('chat.slide') + (index + 1) : item.getAttribute('name');
    if (body.trim()) result.push('[' + title + ']\n' + body);
    checkLength(result.join('\n\n').length);
  }
  return result.join('\n\n');
}

function cellText(cell: Element) {
  let text = '';
  for (const child of cell.children) {
    if (child.localName === 't') text += child.textContent;
    if (child.localName === 'r') text += find(child, 't')[0]?.textContent ?? '';
  }
  return text;
}

function worksheet(sheet: Element, shared: string[]) {
  const hidden = new Uint8Array(16385);
  for (const col of find(sheet, 'col')) {
    if (on(attr(col, 'hidden')) || col.getAttribute('width') === '0') {
      const min = Number(col.getAttribute('min'));
      const max = Number(col.getAttribute('max'));
      if (min < 1 || max > 16384 || max < min) invalidOffice();
      hidden.fill(1, min, max + 1);
    }
  }
  const lines: string[] = [];
  let length = 0;
  const data = find(sheet, 'sheetData')[0];
  if (!data) invalidOffice();
  for (const row of data.children) {
    if (row.localName !== 'row') continue;
    if (on(attr(row, 'hidden')) || row.getAttribute('ht') === '0') continue;
    const values: string[] = [];
    for (const cell of row.children) {
      if (cell.localName !== 'c') continue;
      const ref = cell.getAttribute('r') ?? '';
      const letters = /^([A-Z]{1,3})[1-9]\d{0,6}$/.exec(ref)?.[1];
      if (!letters) invalidOffice();
      let column = 0;
      for (const letter of letters) column = column * 26 + letter.charCodeAt(0) - 64;
      if (column > 16384) invalidOffice();
      if (hidden[column]) continue;
      // Read cached values and inline strings only. Never evaluate a formula.
      const type = cell.getAttribute('t');
      let value =
        type === 'inlineStr'
          ? cellText(find(cell, 'is')[0] ?? cell)
          : find(cell, 'v')[0]?.textContent;
      if (!value && find(cell, 'f').length)
        throw new OfficeProblem(tr('chat.noCalculatedValueSaveTheValuesOrConvert'));
      if (!value) continue;
      if (type === 's') {
        if (!/^\d+$/.test(value) || shared[Number(value)] === undefined) invalidOffice();
        value = shared[Number(value)];
      }
      if (type === 'b') value = on(value) ? 'TRUE' : 'FALSE';
      if (value.trim()) {
        values.push(ref + '=' + value);
        length += ref.length + value.length + 2;
        checkLength(length - 1);
      }
    }
    if (values.length) lines.push(values.join('\t'));
  }
  return lines.join('\n');
}

export async function readChatOffice(file: File, extension: string) {
  try {
    const parts = await officeParts(file);
    if (extension === '.docx') {
      const doc = await parts.xml('word/document.xml', 'document');
      const body = find(doc, 'body')[0];
      if (!body) invalidOffice();
      return paragraphs(body, true, await hiddenStyles(parts));
    }
    return await pages(parts, extension === '.pptx');
  } catch (error) {
    if (error instanceof OfficeProblem) throw error;
    return invalidOffice();
  }
}
