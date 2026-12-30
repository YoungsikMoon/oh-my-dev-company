import { t as tr } from './i18n.ts';
import {
  chatDocumentExtensions,
  chatFileExtension,
  chatFileExtensions,
  checkedChatFiles,
  type ChatFile,
} from '../../../packages/contracts/chatFiles.ts';

export const chatFileAccept = chatFileExtensions.join(',');

async function readPlainText(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const encoding =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? 'utf-16le'
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? 'utf-16be'
        : 'utf-8';
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw new Error(tr('chat.saveAsUtf8OrUtf16With'));
  }
}

export async function readChatFile(file: File, signal?: AbortSignal): Promise<ChatFile> {
  signal?.throwIfAborted();
  const extension = chatFileExtension(file.name);
  const document = chatDocumentExtensions.includes(extension);
  if (!file.size) throw new Error(tr('chat.emptyFilesCantBeAttached'));
  if (file.size > (document ? 10 * 1024 * 1024 : 120 * 1024))
    throw new Error(
      document
        ? tr('chat.documentsMustBe10MibOrSmaller')
        : tr('chat.textFilesMustBe120KibOrSmaller'),
    );
  const text =
    extension === '.pdf'
      ? await (await import('./readChatPdf.ts')).readChatPdf(file, signal)
      : document
        ? await (await import('./readChatOffice.ts')).readChatOffice(file, extension)
        : await readPlainText(file);
  return checkedChatFiles([{ name: file.name, text: text.replace(/\r\n?/g, '\n') }])[0];
}
