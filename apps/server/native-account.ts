import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';

// One JSON line starts the operation. Keep reading the pipe for its lifetime:
// EOF means the caller disconnected or the app is shutting down.
export async function readAccountCommand<T>(
  input: Readable,
  run: (request: unknown, signal: AbortSignal) => Promise<T>,
) {
  const controller = new AbortController();
  const lines = createInterface({ input, crlfDelay: Infinity });
  const stop = () => {
    controller.abort();
    lines.close();
  };
  input.once('end', stop).once('close', stop).once('error', stop);
  process.once('SIGINT', stop).once('SIGTERM', stop);
  try {
    for await (const line of lines) {
      controller.signal.throwIfAborted();
      return await run(JSON.parse(line), controller.signal);
    }
    throw new Error('계정 요청을 받기 전에 연결이 끊어졌습니다.');
  } finally {
    process.off('SIGINT', stop).off('SIGTERM', stop);
    input.off('end', stop).off('close', stop).off('error', stop);
    lines.close();
    input.destroy();
  }
}
