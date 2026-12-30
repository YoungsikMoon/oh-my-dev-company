import { reserved, privateText } from './sourceNames.ts';

// Keep the wire format to the previewed text. No bytes, local paths or file handles.
export type ChatFile = { name: string; text: string };
export const chatFileCharacters = 30_000;
export const chatDocumentExtensions = ['.docx', '.pptx', '.xlsx', '.pdf'];
export const chatFileExtensions = [
  ...chatDocumentExtensions,
  ...(
    'txt md markdown mdx rst log csv tsv json jsonc jsonl ndjson yaml yml xml toml ini sql ' +
    'diff patch graphql gql proto html htm css scss sass less js mjs cjs jsx ts mts cts tsx ' +
    'vue svelte py pyi java kt kts go rs cs cpp cxx cc c h hpp swift dart rb php sh bash ps1 ' +
    'scala lua r'
  )
    .split(' ')
    .map((ext) => '.' + ext),
];

export function chatFileExtension(name: string) {
  if (
    typeof name !== 'string' ||
    name.length > 255 ||
    !name ||
    name !== name.trim() ||
    /[<>:"|?*\\/\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(name) ||
    /^(?:con(?:in\$|out\$)?|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i.test(name)
  )
    throw new Error('경로나 특수 문자가 없는 파일 이름을 사용하세요.');
  if (name.startsWith('.') || reserved.test(name) || privateText(name))
    throw new Error('숨김 파일이나 민감한 설정 파일은 첨부할 수 없습니다.');
  const extension = name.slice(name.lastIndexOf('.')).toLowerCase();
  if (!chatFileExtensions.includes(extension))
    throw new Error(
      '지원하지 않는 형식입니다. 텍스트, 코드, CSV, PDF, DOCX, XLSX, PPTX로 저장해 주세요.',
    );
  return extension;
}

// Apply the same limits to browser previews and requests made directly to the API.
export function checkedChatFiles(value: unknown, imageCount = 0): ChatFile[] {
  if (!Array.isArray(value) || value.length < 1) throw new Error('첨부할 파일을 선택하세요.');
  if (!Number.isInteger(imageCount) || imageCount < 0 || imageCount + value.length > 6)
    throw new Error('이미지와 파일을 합쳐 한 번에 6개까지 첨부할 수 있습니다.');
  let total = 0;
  return Array.from(value, (item) => {
    if (
      !item ||
      typeof item !== 'object' ||
      Array.isArray(item) ||
      !Object.hasOwn(item, 'name') ||
      !Object.hasOwn(item, 'text') ||
      Object.keys(item).length !== 2 ||
      typeof item.text !== 'string'
    )
      throw new Error('파일 이름과 본문을 확인하세요.');
    chatFileExtension(item.name);
    total += item.text.length;
    if (total > chatFileCharacters)
      throw new Error(
        '파일 본문은 합계 30,000자까지 첨부할 수 있습니다. 필요한 부분만 선택하세요.',
      );
    if (!item.text.trim() || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\p{Cs}]/u.test(item.text))
      throw new Error('비어 있거나 읽을 수 없는 파일입니다. 텍스트가 있는 파일을 선택하세요.');
    if (privateText(item.text))
      throw new Error('인증 정보로 보이는 내용이 있습니다. 민감한 내용을 지운 뒤 첨부하세요.');
    return { name: item.name, text: item.text };
  });
}
