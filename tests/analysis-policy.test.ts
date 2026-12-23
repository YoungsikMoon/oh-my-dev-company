import test from 'node:test';
import assert from 'node:assert/strict';
import { choose, verifyResult, ready } from '../apps/server/analysisPolicy.ts';
import { inboxId, inboxTool, type AiSettingsData } from '../packages/contracts/ai.ts';
const p = { instructions: '', models: [], model: '', effort: '', allow: ['s'] };
const m = {
  ...p,
  role: 'dev' as const,
  id: 'd',
  projectId: 'p',
  name: '개발',
  position: '개발',
  specialty: '집계',
  responsibility: '',
  manager: null,
  skills: ['수기 이름'],
  active: true,
};
function settings(): AiSettingsData {
  return {
    version: 3,
    system: p,
    project: { ...p, enabled: true, sources: ['a.ts'], useGuides: false },
    members: { dev: { ...p, required: [] } },
    inventory: {
      checkedAt: '1',
      items: [
        { kind: 'skill', name: '집계', id: 's', description: '', source: 'global', digest: '1' },
      ],
      warnings: [],
      guides: [],
    },
    connection: {
      version: 'v',
      ready: true,
      login: 'chatgpt',
      models: ['base', 'small-mini'].map((id, i) => ({
        id,
        name: id,
        defaultEffort: 'medium',
        efforts: ['low', 'medium', 'high'],
        isDefault: i === 0,
      })),
      message: '',
      checkedAt: '1',
    },
    recent: [],
  };
}
test('설치본과 유효 정책의 교집합 안에서 업무와 직무에 맞는 조합을 선택한다', () => {
  const d = settings();
  assert.equal(choose(d, m, '분류').model, 'small-mini');
  assert.equal(choose(d, m, '동시성').effort, 'high');
  assert.equal(choose(d, { ...m, role: 'qa' }, '집계').skills.length, 0);
  assert.deepEqual(
    choose(d, m, '집계').skills.map((i) => i.id),
    ['s'],
  );
  d.project.models = ['base'];
  assert.equal(choose(d, m, '분류').model, 'base');
  d.project.effort = 'missing';
  assert.throws(() => choose(d, m, '분류'), /조합/);
  assert.throws(() => ready(d, 2), /변경/);
});
test('자동 선택은 허용된 관련 스킬 두 개까지 필수 스킬에 더하고 비활성화하면 기존 지정만 유지한다', () => {
  const d = settings();
  const template = d.inventory!.items[0];
  const ids = ['금액', '원가', '수량'];
  d.inventory!.items.push(
    ...ids.map((id) => ({ ...template, id, name: id + ' 합계', projectId: m.projectId })),
  );
  d.project.allow = ['s', ...ids];
  d.members.dev!.required = ['s'];
  const selected = () => choose(d, m, '합계').skills.map((s) => s.id);
  assert.deepEqual(selected(), ['s']);
  d.project.autoSkills = true;
  const skills = selected();
  assert.equal(skills[0], 's');
  assert.equal(new Set(skills).size, 3);
  assert.equal(skills.length, 3);
  d.project.autoSkills = false;
  assert.deepEqual(selected(), ['s']);
});
test('도메인 추천은 허용된 업무 관련 스킬의 순위만 조정하고 명령·도구·다른 프로젝트를 추가하지 않는다', () => {
  const data = settings();
  const names = ['합계 지출', '합계 세금', '합계 수량', 'deep-research', '합계 급여', '합계 외부'];
  data.inventory!.items = names.map((name, index) => ({
    ...data.inventory!.items[0],
    id: String(index),
    name,
    projectId: index === 5 ? 'other' : m.projectId,
  }));
  data.project.allow = ['0', '1', '2', '3', '5'];
  data.project.autoSkills = true;
  data.members = {};
  const picks = (hints: string[]) =>
    choose(data, m, '합계', false, '합계', hints).skills.map((item) => item.id);
  assert.deepEqual(picks([]), ['0', '1']);
  assert.deepEqual(picks(names.slice(2)), ['2', '0']);
  data.project.autoSkills = false;
  assert.deepEqual(picks(names), []);
});
test('자동 선택은 상위 허용·출처·도구 제한을 우회하지 않는다', () => {
  const d = settings();
  const template = d.inventory!.items[0];
  d.members = {};
  d.inventory!.items.push(
    { ...template, id: 'foreign', projectId: 'other' },
    { ...template, id: 'local', projectId: m.projectId },
    { ...template, id: 'disabled', enabled: false },
    { ...template, id: 'external', dependencies: ['server'] },
    { ...template, id: 'plugin', kind: 'plugin' },
    { ...template, id: inboxId, kind: 'mcp', enabled: true },
  );
  d.system = { ...p, allow: ['disabled', 'external', 'plugin', inboxId, inboxTool] };
  d.project.autoSkills = true;
  d.project.allow = ['s', 'foreign', ...d.system.allow];
  const decision = choose(d, m, '집계');
  assert.deepEqual(decision.skills, []);
  assert.equal(decision.inbox, false);
  d.members.dev = { ...p, required: ['s'] };
  assert.throws(() => choose(d, m, '집계'), /필수/);
});
test('필수 스킬은 회수·이름 중복·다른 프로젝트의 출처와 권한에 대체되지 않는다', () => {
  const d = settings();
  d.members.dev!.required = ['s'];
  d.inventory!.items[0].projectId = 'another';
  assert.throws(() => choose(d, m, '집계'), /필수/);
  delete d.inventory!.items[0].projectId;
  d.system = { ...p, allow: [] };
  assert.throws(() => choose(d, m, '집계'), /필수/);
});
test('사용 가능 항목만 자동으로 상속하고 제한된 지침은 직원이 직접 지정했을 때만 쓴다', () => {
  const d = settings();
  const items = d.inventory!.items;
  const names = ['video-understanding', 'react-testing', 'react-patterns', 'react-performance'];
  items.splice(0, 1, ...names.map((name) => ({ ...items[0], id: name, name })));
  d.project.autoSkills = true;
  d.project.allow = names;
  d.system = { ...d.system, allow: names };
  d.members = {};
  const run = (task: string) => choose(d, m, task).skills.map((s) => s.name);
  assert.deepEqual(run('영상 분석'), []);
  assert.deepEqual(run('피그마 디자인'), []);
  assert.deepEqual(run('리액트 성능 검토'), ['react-performance', 'react-patterns']);
  d.members.dev = { ...p, allow: ['react-testing', 'video-understanding'], required: [] };
  assert.deepEqual(run('영상 분석'), []);
  assert.equal(run('리액트 테스트')[0], 'react-testing');
  d.members.dev.required = ['video-understanding'];
  assert.throws(() => run('영상 분석'), /필수 스킬.*video-understanding/);
});

test('같은 이름은 한 자리만 쓰며 필수, 직접 지정, 프로젝트 전용, 허용 순으로 결정한다', () => {
  const d = settings();
  const items = d.inventory!.items;
  items.push(
    { ...items[0], id: 'other' },
    { ...items[0], id: 'local', projectId: 'p' },
    { ...items[0], id: 'sum', name: '합계' },
  );
  d.project.allow = ['other', 's', 'local', 'sum'];
  d.system = { ...d.system, allow: ['other', 's', 'sum'] };
  d.project.autoSkills = true;
  const member = d.members.dev!;
  const run = () =>
    choose(d, m, '집계 합계')
      .skills.map((x) => x.id)
      .sort();
  assert.deepEqual(run(), ['s', 'sum']);
  member.allow = [];
  assert.deepEqual(run(), ['local', 'sum']);
  member.exclude = ['local'];
  assert.deepEqual(run(), ['other', 'sum']);
  member.allow = ['s', 'other'];
  member.required = ['s'];
  assert.deepEqual(run(), ['s', 'sum']);
  member.required.push('other');
  assert.throws(run, /같은 이름/);
});

test('모델의 결과는 승인된 경로의 원문·번호와 대조한다. 인용 원문은 증거에 복제하지 않는다', () => {
  const src = [{ path: 'a.ts', text: '// test\nconst total = 1;' }];
  const raw = (line: number, quote: string) =>
    JSON.stringify({
      status: 'done',
      summary: '검토',
      role: '',
      citations: [{ line, path: 'a.ts', quote }],
    });
  assert.throws(() => verifyResult(raw(1, 'const total = 1;'), 'qa', src, []), /인용/);
  assert.throws(() => verifyResult(raw(2, 'const total = 10;'), 'analyst', src, []), /인용/);
  const out = verifyResult(raw(2, 'const total = 1;'), 'analyst', src, []);
  assert.match(out.references[0], /^a.ts:2/);
  assert.doesNotMatch(JSON.stringify(out), /total/);
  assert.throws(() => verifyResult(raw(2, 'const total = 1;'), 'lead', src, ['dev']), /담당자/);
});
