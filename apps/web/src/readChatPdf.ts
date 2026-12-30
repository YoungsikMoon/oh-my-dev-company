import { t as tr } from './i18n.ts';
import { getDocument, PDFWorker } from 'pdfjs-dist';
import type { TextContent } from 'pdfjs-dist/types/src/display/api';
import { chatFileCharacters } from '../../../packages/contracts/chatFiles.ts';

class PdfProblem extends Error {}

async function extract(data: ArrayBuffer, worker: PDFWorker) {
  // Never load a document URL, render a page, follow links, or run embedded JS.
  const loading = getDocument({
    data,
    worker,
    useWorkerFetch: false,
    useSystemFonts: false,
    useWasm: false,
    disableFontFace: true,
    disableWorkerRendering: true,
    enableXfa: false,
    stopAtErrors: true,
    verbosity: 0,
  });
  try {
    const pdf = await loading.promise;
    if (pdf.numPages > 100) throw new PdfProblem(tr('chat.pdfExceeds100PagesSaveOnlyThePages'));
    let text = '';
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const reader = page.streamTextContent().getReader();
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          for (const item of (value as TextContent).items) {
            if (!('str' in item)) continue;
            text += item.str + (item.hasEOL ? '\n' : '');
            if (text.length > chatFileCharacters)
              throw new PdfProblem(tr('chat.pdfExceeds30000CharactersSaveOnlyThe'));
          }
        }
      } finally {
        void reader.cancel().catch(() => {});
        page.cleanup();
      }
      text += '\n';
    }
    if (!text.trim()) throw new PdfProblem(tr('chat.noReadableTextAttachScannedPagesAsImages'));
    return text.trim();
  } finally {
    void loading.destroy().catch(() => {});
  }
}

export async function readChatPdf(file: File, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  const data = await file.arrayBuffer();
  signal?.throwIfAborted();
  if (!new TextDecoder().decode(data.slice(0, 1024)).includes('%PDF-'))
    throw new PdfProblem(tr('chat.invalidPdfCheckTheOriginalFile'));
  // Give each file a disposable parser so a damaged PDF cannot block the next one.
  const port = new Worker(new URL('./pdfReader.ts', import.meta.url), { type: 'module' });
  const worker = PDFWorker.create({ port, verbosity: 0 });
  let timer: number | undefined;
  let stop: (() => void) | undefined;
  try {
    return await Promise.race([
      extract(data, worker),
      new Promise<never>((_, reject) => {
        stop = () => reject(signal?.reason);
        signal?.addEventListener('abort', stop, { once: true });
        port.onerror = () => reject(new PdfProblem(tr('chat.couldntLoadThePdfReaderReopenTheApp')));
        timer = window.setTimeout(
          () => reject(new PdfProblem(tr('chat.readingTookTooLongSplitThePdf'))),
          20000,
        );
      }),
    ]);
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof PdfProblem) throw error;
    if (error instanceof Error && error.name === 'PasswordException')
      throw new PdfProblem(tr('chat.passwordProtectedPdfChooseAnUnlockedCopy'));
    throw new PdfProblem(tr('chat.couldntReadThePdfAttachTextOrImages'));
  } finally {
    if (stop) signal?.removeEventListener('abort', stop);
    window.clearTimeout(timer);
    worker.destroy();
    port.terminate();
  }
}
