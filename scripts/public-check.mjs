import { fileURLToPath } from 'node:url';
import { checkHistory, publicFiles } from './public-files.ts';
const root = fileURLToPath(new URL('../', import.meta.url));
const files = publicFiles(root);
const { commits, addresses } = await checkHistory(root);
console.log('Source files', files.length, '· local commits scanned', commits);
if (addresses)
  console.warn(
    'Review author/committer privacy before sharing history. Commits with other email domains',
    addresses,
  );
