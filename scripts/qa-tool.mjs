import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { root } from './native-tools.mjs';

// Download only a reviewed public tool. Keep the archive and extracted binary
// in the launcher's disposable workspace and check the digest before extraction.
export async function verifiedTool(url, sha256, name) {
  const qa = process.env.OMDC_QA_DIR;
  if (
    process.platform !== 'win32' ||
    process.arch !== 'x64' ||
    !qa ||
    !qa.startsWith(join(root, '.runtime', 'qa-')) ||
    realpathSync.native(process.cwd()) !== join(qa, 'project')
  ) {
    throw new Error('Windows x64에서 npm.cmd run qa로 실행하세요.');
  }
  const response = await fetch(url, { signal: AbortSignal.timeout(90000) });
  if (!response.ok) throw new Error('검사 도구 다운로드 실패 · HTTP ' + response.status);
  const archive = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(archive).digest('hex') !== sha256) {
    throw new Error(name + ' 배포본의 SHA-256이 일치하지 않습니다.');
  }
  writeFileSync('tool.zip', archive, { flag: 'wx' });
  execFileSync(join(process.env.SystemRoot, 'System32/tar.exe'), ['-xf', 'tool.zip', name], {
    windowsHide: true,
  });
  return resolve(name);
}
