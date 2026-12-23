import { mkdirSync, existsSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { productName } from '../../packages/contracts/product.ts';
import { backupLegacy } from './backup.ts';
import { createOffice } from './server.ts';
import { runtime } from './runtimePaths.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = runtime.data;
const dist = join(root, 'dist');
if (!existsSync(join(dist, 'index.html')))
  throw new Error('먼저 npm run build 명령으로 화면을 빌드해 주세요.');
mkdirSync(dir, { recursive: true });
const db = join(dir, 'office.sqlite');
for (const path of [dir, db, db + '-wal', db + '-shm', db + '-journal']) {
  if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink())
    throw new Error('데이터 폴더와 파일은 링크를 사용할 수 없습니다.');
}
const saved = await backupLegacy(db);
if (saved) console.log('업그레이드 전 로컬 백업을 확인했습니다.', saved);
const { app } = createOffice({ database: db, dist });
try {
  const address = await app.listen({ host: '127.0.0.1', port: 3426 });
  console.log(productName + ' · 대표실  ' + address + '/board');
  console.log(
    'Codex 실제 실행 · 개발은 격리 작업본에서 진행하며 원본 반영은 대표 승인이 필요합니다.',
  );
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.once(signal, () => {
      void app.close();
    });
} catch (err) {
  await app.close();
  console.error(
    err instanceof Error && 'code' in err && err.code === 'EADDRINUSE'
      ? '3426 포트가 사용 중입니다. 이미 실행된 대표실을 확인해 주세요.'
      : '대표실을 시작할 수 없습니다.',
  );
  process.exitCode = 1;
}
