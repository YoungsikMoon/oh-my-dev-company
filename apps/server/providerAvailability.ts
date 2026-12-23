import { accessSync, constants, statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';

const windows = process.platform === 'win32';

// Presence on PATH says nothing about login, compatibility or permission to execute.
export function providerAvailability(searchPath = process.env.PATH ?? '') {
  const dirs = searchPath
    .split(delimiter)
    .map((dir) => (windows ? dir.trim().replace(/^"(.*)"$/, '$1') : dir))
    .filter((dir) => (windows ? /^[A-Za-z]:[\\/]/.test(dir) : isAbsolute(dir)));

  function found(command: string) {
    const names = windows ? [command + '.exe', command + '.cmd'] : [command];
    return dirs.some((dir) =>
      names.some((name) => {
        const file = join(dir, name);
        try {
          if (!statSync(file, { throwIfNoEntry: false })?.isFile()) return false;
          if (!windows) accessSync(file, constants.X_OK);
          return true;
        } catch {
          return false;
        }
      }),
    );
  }

  return { claude: found('claude'), gemini: found('gemini') };
}
