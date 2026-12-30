import { t as tr } from './i18n.ts';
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
        tr('chat.excludedCount', { count: selection.length - i, limit: runLimits.frames }),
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
          throw Error(tr('chat.alreadyAttached'));
        files = checkedChatFiles([...files, next], images.length);
      }
    } catch (error) {
      signal.throwIfAborted();
      const reason =
        error instanceof Error && error.name === 'Error'
          ? error.message
          : tr('chat.couldntReadTheFileSelectItAgain');
      issues.push(file.name.slice(0, 60) + ' · ' + reason);
    }
  }
  signal.throwIfAborted();
  const added = images.length + files.length - before;
  return { images, files, added, issues };
}
