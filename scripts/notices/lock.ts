import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Check source releases on any host, including machines without Rust installed.
// Bumping only the app's own version does not change its dependencies.
export function dependencyDigest(root: string) {
  const read = (path: string) =>
    readFileSync(join(root, path), 'utf8').trim().replace(/\r\n?/g, '\n');
  const npm = JSON.parse(read('package-lock.json')).packages;
  delete npm[''].version;
  const hash = createHash('sha256').update(JSON.stringify(npm));
  for (const app of ['native', 'desktop']) {
    const cargo = read('apps/' + app + '/Cargo.lock');
    hash.update(
      cargo.replace(/(name = "oh-my-dev-company(?:-desktop)?"\n)version = "[^"\n]+"/g, '$1'),
    );
  }
  return hash.digest('hex');
}
