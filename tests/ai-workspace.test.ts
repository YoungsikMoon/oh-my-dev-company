import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempDisposableSync, mkdirSync, writeFileSync } from 'node:fs';
import { selectedSource } from '../apps/server/folders.ts';
import type { AiSettingsData } from '../packages/contracts/ai.ts';
import type { Project } from '../packages/contracts/index.ts';
import {
  connectionReady,
  hasSources,
  sourcesOf,
  analysisExample,
  staffSummary,
} from '../apps/web/src/aiWorkspace.ts';

test('문서 선택은 Git 없는 등록 폴더에서도 상대 경로만 반환하고 민감 파일과 범위 이탈을 거부한다', () => {
  using temp = mkdtempDisposableSync(join(tmpdir(), 'guide-'));
  const root = join(temp.path, '문서');
  mkdirSync(root);
  mkdirSync(join(root, 'docs'));
  const file = join(root, 'docs', '안내.md');
  writeFileSync(file, '프로젝트 실행 순서');
  assert.deepEqual(selectedSource(root, file), { path: 'docs/안내.md' });
  assert.deepEqual(selectedSource(root, null), { path: null });
  for (const rel of [
    '../outside.txt',
    '.env',
    'tokens.json',
    'private-key.txt',
    'big.txt',
    'bad.md',
    'unknown.pdf',
  ]) {
    const path = join(root, rel);
    writeFileSync(
      path,
      rel === 'big.txt' ? 'a'.repeat(49153) : rel === 'bad.md' ? Buffer.of(0xff) : 'test',
    );
    assert.throws(() => selectedSource(root, path));
  }
});
test('첫 분석은 기본 채널이 개발이더라도 읽기 전용이고 보관되거나 사용 불가능한 프로젝트를 건너뛴다', () => {
  const project = {
    id: 'p',
    boards: [{ active: true, id: 'dev', projectId: 'p', workflow: 'development' }],
  } as Project;
  const form = analysisExample(project)!;
  assert.equal(form.mode, 'analysis');
  assert.equal(form.projectId, 'p');
  assert.equal(form.boardId, 'dev');
  assert.equal(analysisExample({ ...project, archived: true }), undefined);
  assert.equal(analysisExample({ ...project, boards: [] }), undefined);
});
test('공유 허용과 자료가 모두 있어야 준비 상태이며 연결 정보는 별도로 확인한다', () => {
  const p = { enabled: false, sources: ['docs/a.txt'] } as AiSettingsData['project'];
  assert.equal(hasSources(p), false);
  assert.equal(hasSources({ ...p, enabled: true }), true);
  assert.equal(hasSources({ ...p, enabled: true, sources: [' '] }), false);
  assert.equal(hasSources({ ...p, enabled: true, sources: [], discoveryFolders: ['src'] }), true);
  assert.deepEqual(sourcesOf(['docs\\a.txt', 'docs/a.txt', '  ']), ['docs/a.txt']);
  assert.equal(connectionReady(null), false);
});
test('직원 목록은 설치 여부만으로 스킬과 도구를 집계하지 않고 허용 범위와 제외 대상을 고려한다', () => {
  const data = {
    system: { allow: ['a', 'b', 'server', 'server#read'], model: 'default' },
    project: { allow: ['a', 'b', 'c', 'server', 'server#read'], autoSkills: true },
    members: { qa: { allow: ['server', 'server#read'], exclude: ['b'], model: 'qa-model' } },
    inventory: {
      items: [
        ...['a', 'b', 'c'].map((id) => ({ id, name: id, kind: 'skill', digest: 'ok' })),
        { kind: 'mcp', id: 'server', tools: ['read', 'write'] },
      ],
    },
  } as unknown as AiSettingsData;
  assert.deepEqual(staffSummary(data, 'qa'), { model: 'qa-model', skills: ['a'], tools: ['read'] });
  data.project.autoSkills = false;
  assert.deepEqual(staffSummary(data, 'lead'), { model: 'default', skills: [], tools: [] });
});

test('직원 요약에는 같은 이름의 우선 출처 하나와 직접 지정한 제한적 스킬만 집계한다', () => {
  const allow = ['common', 'local', 'preview', 'video'];
  const skill = { kind: 'skill', digest: 'ok' };
  const data = {
    system: { allow },
    project: { allow, autoSkills: true },
    members: { qa: { allow: ['preview', 'video'], required: [] } },
    inventory: {
      items: [
        { ...skill, id: 'common', name: 'Skill' },
        { ...skill, id: 'local', name: 'ＳＫＩＬＬ', projectId: 'p' },
        { ...skill, id: 'preview', name: '화면 검토', skillNeed: 'preview' },
        { ...skill, id: 'video', name: '영상 분석', skillNeed: 'video' },
      ],
    },
  } as unknown as AiSettingsData;
  assert.deepEqual(staffSummary(data, 'qa').skills, ['ＳＫＩＬＬ', '화면 검토']);
  assert.deepEqual(staffSummary(data, 'dev').skills, ['ＳＫＩＬＬ']);
  data.project.autoSkills = false;
  assert.deepEqual(staffSummary(data, 'qa').skills, ['화면 검토']);
});
