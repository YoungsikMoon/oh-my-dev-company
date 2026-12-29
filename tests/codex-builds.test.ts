import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reviewedVersion } from '../apps/server/codex-process.ts';
test('Store 26.1218.14179.0 · 같은 CLI 버전에서도 검토한 정확한 파일만 허용한다', () => {
  const digest = 'fec77e622ad6f7f56da64dfc0cfc52adc0b5e2d86fe05c70460c2ec1c3d2c330';
  const release = '26.1218.14179.0';
  assert.equal(reviewedVersion(digest, release), '0.180.0-alpha.5.1');
  assert.throws(() => reviewedVersion('0' + digest.slice(1), release), /검토/);
  assert.throws(() => reviewedVersion(release, release), /검토/);
});
