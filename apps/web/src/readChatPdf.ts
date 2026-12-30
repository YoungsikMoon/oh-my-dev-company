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
    if (pdf.numPages > 100)
      throw new PdfProblem('PDF는 100쪽까지 읽습니다. 필요한 쪽만 저장해 주세요.');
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
              throw new PdfProblem('PDF 본문이 30,000자를 넘습니다. 필요한 쪽만 저장해 주세요.');
          }
        }
      } finally {
        void reader.cancel().catch(() => {});
        page.cleanup();
      }
      text += '\n';
    }
    if (!text.trim())
      throw new PdfProblem(
        'PDF에 읽을 수 있는 텍스트가 없습니다. 스캔한 쪽은 이미지로 첨부하세요.',
      );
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
    throw new PdfProblem('PDF 형식이 아닙니다. 원본 파일을 확인하세요.');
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
        port.onerror = () =>
          reject(new PdfProblem('PDF 읽기 기능을 불러오지 못했습니다. 앱을 다시 열어 주세요.'));
        timer = window.setTimeout(
          () => reject(new PdfProblem('PDF 읽기가 지연됩니다. 문서를 나눠 첨부하세요.')),
          20000,
        );
      }),
    ]);
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof PdfProblem) throw error;
    if (error instanceof Error && error.name === 'PasswordException')
      throw new PdfProblem('암호로 잠긴 PDF입니다. 잠금을 해제한 사본을 선택하세요.');
    throw new PdfProblem('PDF 본문을 읽지 못했습니다. 텍스트나 이미지로 첨부하세요.');
  } finally {
    if (stop) signal?.removeEventListener('abort', stop);
    window.clearTimeout(timer);
    worker.destroy();
    port.terminate();
  }
}
