import assert from 'node:assert/strict';
import test from 'node:test';
import { browserModes } from '../packages/contracts/browser.ts';
import { coversChanges } from '../apps/server/browserReview.ts';

test('기본 화면만 열어 다른 화면의 변경까지 검증한 것으로 간주하지 않는다', () => {
  const seen = new Map(browserModes.map((mode) => [mode, ['index.html', 'view.js']]));
  assert(coversChanges(['index.html', 'view.js'], seen));
  for (const paths of [['src/page.tsx'], ['other.js'], ['view.js', 'other.css'], ['server.py']])
    assert(!coversChanges(paths, seen));
  seen.set(browserModes[3], ['index.html']);
  assert(!coversChanges(['view.js'], seen));
});
