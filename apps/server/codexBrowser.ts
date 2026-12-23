import { spawn } from 'node:child_process';
import { CodexError, codexHelper } from './codex-process.ts';

// Only the verified app-server can supply this value. Never accept a URL, a
// callback port, or a command from the web UI. Codex owns the OAuth callback.
export function loginAddress(value: unknown): string {
  const invalid = new CodexError(
    '공식 로그인 주소를 확인하지 못했습니다. Codex를 다시 점검하세요.',
  );
  if (
    typeof value !== 'string' ||
    value.length > 8192 ||
    !/^https:\/\/(auth\.openai\.com|chatgpt\.com)\//.test(value) ||
    /[^\x21-\x7e]|[\\<>"#]/.test(value)
  )
    throw invalid;
  let target: URL, callback: URL;
  try {
    target = new URL(value);
    const redirects = target.searchParams.getAll('redirect_uri');
    if (redirects.length !== 1) throw invalid;
    callback = new URL(redirects[0]);
  } catch {
    throw invalid;
  }
  if (
    callback.protocol !== 'http:' ||
    !['localhost', '127.0.0.1', '[::1]'].includes(callback.hostname) ||
    !callback.port ||
    callback.username ||
    callback.password ||
    callback.pathname !== '/auth/callback' ||
    callback.search ||
    callback.hash
  )
    throw invalid;
  return value;
}

export async function openLoginBrowser(url: string, signal: AbortSignal) {
  signal.throwIfAborted();
  // The URL includes temporary OAuth state. Send it on stdin and discard both
  // output streams. Never put the login link in command arguments or errors.
  await new Promise<void>((resolve, reject) => {
    const helper = spawn(codexHelper, ['codex-browser'], {
      windowsHide: true,
      shell: false,
      signal,
      timeout: 10000,
      stdio: ['pipe', 'ignore', 'ignore'],
      cwd: 'C:\\Windows\\System32',
      env: { SystemRoot: 'C:\\Windows', WINDIR: 'C:\\Windows', PATH: 'C:\\Windows\\System32' },
    });
    const fail = () =>
      reject(
        new CodexError(
          '기본 브라우저를 열 수 없습니다. Windows 기본 브라우저 설정을 확인하고 다시 시도하세요.',
        ),
      );
    helper.once('error', fail);
    helper.stdin.once('error', fail);
    helper.once('close', (code) => (code === 0 ? resolve() : fail()));
    helper.stdin.end(url);
  });
}

export function maskedAccount(email: unknown) {
  if (typeof email !== 'string' || email.length > 254) return;
  const parts = /^([a-z0-9])[a-z0-9._%+-]*@([a-z0-9])[a-z0-9.-]*\.[a-z]{2,}$/i.exec(email);
  if (parts) return parts[1] + '•••@' + parts[2] + '•••';
}
