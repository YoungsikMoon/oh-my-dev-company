import { lstatSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// Rust selects the bundled runtime by absolute path only after validating the
// release manifest next to the executable. Request fields and cwd play no role.
const root = fileURLToPath(new URL('../../', import.meta.url));

export function runtimePaths(root: string, executable: string, local: string | undefined) {
  const portable = relative(join(root, 'runtime', 'node.exe'), executable) === '';
  if (!portable)
    return {
      portable,
      data: join(root, '..', 'ai-office-os-data'),
      helper: join(root, '.runtime', 'rust-local', 'target', 'release', 'omdc-check.exe'),
    };
  if (
    !local ||
    !isAbsolute(local) ||
    !lstatSync(join(root, 'omdc-portable.json'), { throwIfNoEntry: false })?.isFile() ||
    relative(realpathSync.native(root), root)
  )
    throw new Error('앱 폴더와 Windows 사용자별 데이터 경로를 확인해 주세요.');
  return {
    portable,
    data: join(local, 'Oh My Dev Company', 'ai-office-os-data'),
    helper: join(root, 'omdc-check.exe'),
  };
}

export const runtime = runtimePaths(root, process.execPath, process.env.LOCALAPPDATA);
