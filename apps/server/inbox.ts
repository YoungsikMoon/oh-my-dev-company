import { productName, productVersion } from '../../packages/contracts/product.ts';
import { spawn } from 'node:child_process';
import { lstatSync, realpathSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const script = fileURLToPath(new URL('./inbox-server.ts', import.meta.url));
const protocolVersion = '2025-06-18';
const invalid = '인계 도구 응답을 확인하지 못했습니다.';
const cancelled = '인계 도구 실행을 중단했습니다.';

function launch() {
  const file = lstatSync(script);
  if (!file.isFile() || file.nlink !== 1 || realpathSync.native(script) !== script)
    throw new Error(invalid);
  return spawn(
    process.execPath,
    ['--permission', '--allow-fs-read=' + script, '--experimental-strip-types', script],
    {
      cwd: dirname(script),
      shell: false,
      windowsHide: true,
      env: {},
      stdio: ['pipe', 'pipe', 'ignore'],
    },
  );
}

export async function readInbox(handoff: string, signal: AbortSignal): Promise<string> {
  if (signal.aborted) throw new Error(cancelled);
  if (typeof handoff !== 'string' || Buffer.byteLength(handoff) > 16 * 1024)
    throw new Error('인계문은 16 KiB 이하로 작성해 주세요.');

  let child;
  try {
    child = launch();
  } catch {
    throw new Error(invalid);
  }
  const done = new Promise<number | null>((resolve) => {
    child.once('close', resolve);
    child.once('error', () => resolve(null));
  });
  const stop = () => {
    if (!child.killed) child.kill();
  };
  child.stdin.on('error', stop);
  const limit = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
  limit.addEventListener('abort', stop, { once: true });
  const send = (method: string, id?: number, params: object = {}) => {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, id, params }) + '\n');
  };

  try {
    send('initialize', 1, {
      protocolVersion,
      clientInfo: { name: 'ai-office-os', title: productName, version: productVersion },
      capabilities: {},
      initializationOptions: { handoff },
    });
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let pending = '';
    let size = 0;
    let expected = 1;
    let answer: string | undefined;
    for await (const chunk of child.stdout) {
      size += chunk.length;
      if (size > 128 * 1024) throw new Error(invalid);
      pending += decoder.decode(chunk, { stream: true });
      let end;
      while ((end = pending.indexOf('\n')) >= 0) {
        const msg = JSON.parse(pending.slice(0, end));
        pending = pending.slice(end + 1);
        if (msg?.jsonrpc !== '2.0' || msg.id !== expected || 'error' in msg || !msg.result)
          throw new Error(invalid);
        const result = msg.result;
        if (expected === 1) {
          if (
            result.protocolVersion !== protocolVersion ||
            result.serverInfo?.name !== 'office' ||
            !isDeepStrictEqual(result.capabilities, { tools: {} })
          )
            throw new Error(invalid);
          send('notifications/initialized');
          send('tools/list', 2);
        } else if (expected === 2) {
          const [tool] = result.tools;
          if (
            !Array.isArray(result.tools) ||
            result.tools.length !== 1 ||
            result.nextCursor ||
            tool.name !== 'office_inbox' ||
            tool.annotations?.readOnlyHint !== true ||
            !isDeepStrictEqual(tool.inputSchema, {
              type: 'object',
              properties: {},
              additionalProperties: false,
            })
          )
            throw new Error(invalid);
          send('tools/call', 3, { name: 'office_inbox', arguments: {} });
          child.stdin.end();
        } else {
          if (
            expected !== 3 ||
            !isDeepStrictEqual(result, {
              content: [{ type: 'text', text: handoff }],
              isError: false,
            })
          )
            throw new Error(invalid);
          answer = result.content[0].text;
        }
        expected++;
      }
    }
    if (decoder.decode() || pending || answer === undefined || (await done) !== 0 || limit.aborted)
      throw new Error(invalid);
    return answer;
  } catch {
    throw new Error(signal.aborted ? cancelled : invalid);
  } finally {
    limit.removeEventListener('abort', stop);
    if (child.exitCode === null && child.signalCode === null) stop();
    await done;
  }
}
