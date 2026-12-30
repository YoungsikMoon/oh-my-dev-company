import { checkedChatFiles } from '../../../packages/contracts/chatFiles.ts';
import { readChatFile, chatFileAccept } from './readChatFile.ts';
import { prepareMedia, runLimits } from './skillRunFiles.ts';
import type { ChatAttachments } from './chatAttachments.ts';

const imageTypes = ['image/png', 'image/jpeg', 'image/webp'];
export const chatAccept = [...imageTypes, chatFileAccept].join(',');

// Bound work even for a folder's worth of damaged PDFs. An invalid file
// shouldn't discard the rest of the selection or replace existing items.
export async function prepareChatUpload(
  current: ChatAttachments,
  selection: File[],
  signal: AbortSignal,
  progress: (index: number, total: number) => void,
) {
  const images = [...(current.images ?? [])];
  let files = [...(current.files ?? [])];
  const before = images.length + files.length;
  const issues: string[] = [];
  for (const [i, file] of selection.entries()) {
    signal.throwIfAborted();
    if (images.length + files.length >= runLimits.frames || i >= runLimits.frames * 2) {
      issues.push(
        '나머지 ' + (selection.length - i) + '개 제외 · 한 번에 최대 6개까지 첨부하세요.',
      );
      break;
    }
    progress(i + 1, selection.length);
    try {
      if (imageTypes.includes(file.type)) {
        const [frame] = await prepareMedia([file], [], signal);
        images.push(frame.url);
      } else {
        const next = await readChatFile(file, signal);
        if (files.some((f) => f.name === next.name && f.text === next.text))
          throw Error('이미 첨부한 파일입니다.');
        files = checkedChatFiles([...files, next], images.length);
      }
    } catch (error) {
      signal.throwIfAborted();
      const reason =
        error instanceof Error && error.name === 'Error'
          ? error.message
          : '파일을 읽지 못했습니다. 다시 선택하세요.';
      issues.push(file.name.slice(0, 60) + ' · ' + reason);
    }
  }
  signal.throwIfAborted();
  const added = images.length + files.length - before;
  return { images, files, added, issues };
}
