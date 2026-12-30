import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

// The native app serves only packaged JS/CSS. Keep one canonical JSON file
// for attribution and turn its texts into local, on-demand modules at build time.
const id = 'virtual:omdc-notices';
const prefix = id + '/notice-';
const batchBytes = 128 * 1024;

export function groupNotices(texts: string[]) {
  const groups: string[][] = [];
  const locations: [number, number][] = [];
  let size = 0;
  for (const text of texts) {
    const bytes = Buffer.byteLength(JSON.stringify(text)) + 1;
    // A long notice stays intact in a module of its own.
    if (!groups.length || size + bytes > batchBytes) {
      groups.push([]);
      size = 0;
    }
    const group = groups[groups.length - 1];
    locations.push([groups.length - 1, group.length]);
    group.push(text);
    size += bytes;
  }
  return { groups, locations };
}

function readNotices(path: string) {
  const { packages, scope, texts } = JSON.parse(readFileSync(path, 'utf8'));
  return { packages, scope, ...groupNotices(texts) };
}

export function noticeModules(): Plugin {
  let path: string;
  let data: ReturnType<typeof readNotices> | undefined;
  return {
    name: 'omdc-notices',
    configResolved(config) {
      path = join(config.root, 'src/thirdParty.json');
    },
    buildStart() {
      data = undefined;
    },
    resolveId(source) {
      if (source === id || source.startsWith(prefix)) return '\0' + source;
    },
    load(source) {
      if (source !== '\0' + id && !source.startsWith('\0' + prefix)) return;
      this.addWatchFile(path);
      const { packages, scope, groups, locations } = (data ??= readNotices(path));
      if (source !== '\0' + id) {
        const index = Number(source.slice(1 + prefix.length));
        return 'export default ' + JSON.stringify(groups[index]);
      }
      const loaders = groups.map((_, i) => `() => import("${prefix}${i}")`);
      return `
        export const packages = ${JSON.stringify(packages)};
        export const scope = ${JSON.stringify(scope)};
        export const locations = ${JSON.stringify(locations)};
        export const loaders = [${loaders.join(',')}];
      `;
    },
    watchChange(file) {
      if (file.replaceAll('\\', '/') === path.replaceAll('\\', '/')) data = undefined;
    },
  };
}
