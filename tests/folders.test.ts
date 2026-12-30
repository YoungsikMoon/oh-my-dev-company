import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempDisposableSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, parse, relative, sep } from 'node:path';
import test, { type TestContext } from 'node:test';
import { assertDistinct, inspectFolder } from '../apps/server/folders.ts';

function fixture(t: TestContext) {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'office-folders-'));
  t.after(() => temp.remove());
  const root = realpathSync.native(temp.path);
  function make(...parts: string[]) {
    const path = join(root, ...parts);
    mkdirSync(path, { recursive: true });
    return path;
  }
  return { make, root };
}

function unsafe(path: string) {
  assert.throws(
    () => inspectFolder(path),
    (error: Error & { statusCode?: number }) =>
      error.statusCode === 422 && !error.message.includes(path),
  );
}

test('일반 프로젝트에서 루트 지침과 프로젝트 스킬 파일의 상대 위치만 찾는다', (t) => {
  const { make } = fixture(t);
  const root = make('주문 목록');
  writeFileSync(join(root, 'AGENTS.md'), '실행하지 않는 내용');
  writeFileSync(join(make('주문 목록', '.agents', 'skills', '기획'), 'SKILL.md'), '예시');
  writeFileSync(join(make('주문 목록', '.codex', 'skills', '검토'), 'SKILL.md'), '예시');
  make('주문 목록', '.agents', 'skills', '누락');
  const info = inspectFolder(root + sep);
  assert.deepEqual(info, {
    path: root,
    gitRoot: null,
    gitCommon: null,
    branch: null,
    guides: ['AGENTS.md'],
    skills: ['.agents/skills/기획/SKILL.md', '.codex/skills/검토/SKILL.md'],
  });
  writeFileSync(join(root, 'Cargo.toml'), 'excluded-manifest-values');
  writeFileSync(join(root, 'package.json'), 'excluded-manifest-values');
  writeFileSync(join(root, '.env'), 'do-not-open');
  const detected = inspectFolder(root);
  assert.deepEqual(detected.markers, ['package.json', 'Cargo.toml']);
  assert.doesNotMatch(JSON.stringify(detected), /excluded-manifest-values|do-not-open/);
  const child = inspectFolder(make('주문 목록', 'src'));
  assert.throws(() => assertDistinct(info, [child]), { statusCode: 409 });
  assert.throws(() => assertDistinct(child, [info]), { statusCode: 409 });
  assert.throws(() => assertDistinct(info, [info]), { statusCode: 409 });
  assertDistinct(info, [inspectFolder(make('주문 목록-2'))]);
});

test('서로 다른 하위 폴더와 작업 트리에서도 Git 루트와 공통 디렉터리 중복을 찾는다', (t) => {
  const { make } = fixture(t);
  const root = make('project');
  const git = make('project', '.git');
  writeFileSync(join(git, 'HEAD'), 'ref: refs/heads/feature/한글\n');
  const left = inspectFolder(make('project', 'frontend'));
  const right = inspectFolder(make('project', 'backend'));
  assert.equal(left.gitRoot, root);
  assert.equal(left.gitCommon, git);
  assert.equal(left.branch, 'feature/한글');
  assert.throws(() => assertDistinct(left, [right]), { statusCode: 409 });

  const work = make('work');
  const metadata = make('project', '.git', 'worktrees', 'work');
  writeFileSync(join(work, '.git'), 'gitdir: ' + relative(work, metadata) + '\n');
  writeFileSync(join(metadata, 'commondir'), '../..\r\n');
  writeFileSync(join(metadata, 'HEAD'), 'a'.repeat(40) + '\n');
  const linked = inspectFolder(work);
  assert.equal(linked.gitRoot, work);
  assert.equal(linked.gitCommon, git);
  assert.equal(linked.branch, null);
  assert.throws(() => assertDistinct(linked, [left]), { statusCode: 409 });
  unsafe(metadata);
});

test('최상위와 인증 폴더, 상대·네트워크 경로, 잘못된 Git 메타데이터를 거부한다', (t) => {
  const { make, root } = fixture(t);
  for (const path of [
    parse(root).root,
    homedir(),
    'relative/project',
    '\\\\host\\share\\project',
    '\\\\?\\C:\\project',
    'C:project',
    make('.ssh', 'project'),
    make('.codex', 'auth'),
    make('repo', '.git', 'objects'),
  ]) {
    unsafe(path);
  }
  if (process.platform === 'win32') {
    unsafe(process.env.SystemRoot ?? 'C:\\Windows');
    unsafe(root + ':stream');
  }
  unsafe(join(root, '없음'));
  const bad = make('bad');
  writeFileSync(join(bad, '.git'), 'gitdir: ' + join(root, '.ssh', 'project'));
  unsafe(bad);
  const git = make('invalid', '.git');
  writeFileSync(join(git, 'HEAD'), 'ref: refs/heads/main\n가짜 지시\n');
  unsafe(join(root, 'invalid'));
});

test('경로 중간, Git 메타데이터, 스킬을 가리키는 링크와 정션은 따라가지 않는다', (t) => {
  const { make, root } = fixture(t);
  const target = make('target');
  make('target', 'src');
  writeFileSync(join(target, 'HEAD'), 'ref: refs/heads/main\n');
  const repo = make('repo');
  const skills = make('skills', '.agents');
  const link = (where: string) =>
    symlinkSync(target, where, process.platform === 'win32' ? 'junction' : 'dir');
  link(join(root, 'alias'));
  link(join(repo, '.git'));
  link(join(skills, 'skills'));
  unsafe(join(root, 'alias', 'src'));
  unsafe(repo);
  unsafe(join(root, 'skills'));
});
