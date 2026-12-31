import assert from 'node:assert/strict';
import { test } from 'node:test';
import { simulate } from '../apps/server/workflow.ts';
import { presets, type Role, type RunSettings } from '../packages/contracts/index.ts';
import { scenario } from '../apps/server/scenario.ts';
import {
  projectFlow,
  graphFrame,
  graphSize,
  routeName,
  taskTitle,
  timelineLength,
  deliveryHistory,
} from '../apps/web/src/graphLayout.ts';
import type { Mode, Run } from '../packages/contracts/index.ts';
import type { GitHubRun } from '../apps/web/src/GitHubRun.tsx';

function fixture(round = 1, mode: Mode = 'development'): Run {
  const title = '주문 목록 복원';
  const instruction = round === 1 ? '검색 조건을 유지해 주세요.' : '모바일 흐름을 분석해 주세요.';
  const { events, evidence } = scenario({ title, instruction, round, mode, sample: round === 1 });
  return {
    id: 'run-' + round,
    postId: 'post',
    round,
    title,
    instruction,
    projectId: 'orders',
    status: 'succeeded',
    seq: events.length,
    createdAt: new Date(0).toISOString(),
    events: events.map((event) => ({
      ...event,
      createdAt: new Date(event.seq * 1000).toISOString(),
    })),
    evidence,
  };
}

test('모든 시점에 시작과 끝이 하나이며 모든 경로가 왼쪽에서 오른쪽으로 이어진다', () => {
  const run = fixture();
  for (let at = 1; at <= 17; at++) {
    const { nodes, edges } = projectFlow(run, at);
    const ids = nodes.map((n) => n.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.deepEqual(
      ids.filter((id) => !edges.some((e) => e.target === id)),
      ['S'],
    );
    assert.deepEqual(
      ids.filter((id) => !edges.some((e) => e.source === id)),
      ['F'],
    );
    assert.equal(nodes.find((n) => n.id === 'F')?.row, 0, '종료 노드는 독립 열의 가운데에 배치');
    const columns = new Map(nodes.map((node) => [node.id, node.column]));
    for (const edge of edges) {
      assert.ok(columns.get(edge.source)! < columns.get(edge.target)!, '순환 또는 잘못된 연결');
      assert.equal(edge.temporary, at < 17 && edge.target === 'F');
    }
    const leaves =
      at === 1
        ? ['S']
        : at < 4
          ? ['L']
          : at < 9
            ? ['U', 'D']
            : at < 11
              ? ['Q']
              : at < 13
                ? ['D2']
                : ['Q2'];
    assert.deepEqual(
      edges.filter((edge) => edge.target === 'F').map((edge) => edge.source),
      leaves,
    );
  }
  const final = projectFlow(run, 17);
  assert.equal(final.nodes.length, 8);
  assert.equal(final.turns, 6);
  assert.equal(final.reworks, 1);
  assert.deepEqual(
    final.edges.filter((e) => e.target === 'Q').map((e) => e.source),
    ['U', 'D'],
  );
});

test('완료한 회차를 되감으면 당시까지 수신한 기록과 동일한 화면 데이터만 남는다', () => {
  const run = fixture();
  for (let at = run.seq; at > 0; at--) {
    const events = run.events.slice(0, at);
    const ids = events.flatMap((event) => event.evidence ?? []);
    const evidence = Object.fromEntries(ids.map((id) => [id, run.evidence[id]]));
    const partial = { ...run, seq: at, status: events.at(-1)!.status, events, evidence };
    const view = projectFlow(run, at);
    assert.deepEqual(view, projectFlow(partial, at));
    assert.equal(Boolean(view.commit), at >= 16);
    assert.equal(Boolean(view.report), at === 17);
    assert.equal(
      view.nodes.some((n) => n.verifiedTree),
      at >= 15,
    );
    assert.equal(
      view.nodes.some((n) => n.id === 'D2'),
      at >= 11,
    );
    assert.deepEqual(
      view.nodes.filter((n) => n.messages.length).map((n) => n.id),
      at >= 7 ? ['U', 'D'] : [],
    );
    assert.deepEqual(
      view.nodes.find((n) => n.id === 'D')?.evidence ?? [],
      at >= 9 ? ['tree-1', 'test-1'] : [],
    );
    assert.deepEqual(
      view.nodes.find((n) => n.id === 'D2')?.evidence ?? [],
      at >= 13 ? ['tree-2', 'test-2'] : [],
    );
    assert.deepEqual(
      view.nodes.find((n) => n.id === 'F')?.evidence,
      at === 17 ? ['list-1', 'test-2', 'qa-2'] : [],
    );
  }
});

test('개발과 후속 분석이 동일한 노드 ID를 사용해도 근거와 커밋을 섞지 않는다', () => {
  const development = fixture();
  const analysis = fixture(2, 'analysis');
  const first = projectFlow(development, 17);
  const second = projectFlow(analysis, 17);
  assert.deepEqual(second.nodes.find((n) => n.id === 'D2')?.evidence, ['analysis-2', 'basis-2']);
  assert.equal(second.commit, undefined);
  assert.equal(second.nodes.find((n) => n.id === 'Q2')?.verifiedTree, undefined);
  assert.deepEqual(first.nodes.find((n) => n.id === 'D2')?.evidence, ['tree-2', 'test-2']);
  assert.equal(first.commit?.tree, 'tree-2');
  assert.deepEqual(projectFlow(development, 17), first);
});

test('병렬 작업 중 중단·실패하면 같은 끝점에서 경로를 고정하고 성공 근거를 표시하지 않는다', () => {
  for (const status of ['cancelled', 'failed']) {
    const run = fixture();
    run.events = run.events.slice(0, 6);
    run.seq = 7;
    run.status = status;
    run.events.push({
      seq: 7,
      kind: 'round.closed',
      status,
      createdAt: new Date(7000).toISOString(),
      changes: { U: status, D: status, F: status },
      report: { summary: status },
    });
    const view = projectFlow(run, 7);
    const end = view.nodes.find((n) => n.id === 'F')!;
    assert.equal(end.title, status === 'cancelled' ? '중단 보고' : '실패 보고');
    assert.equal(end.state, status);
    assert.deepEqual(end.evidence, []);
    assert.deepEqual(
      view.edges.filter((e) => e.target === 'F').map((e) => e.source),
      ['U', 'D'],
    );
    assert.ok(view.edges.every((e) => !e.temporary));
    assert.equal(projectFlow(run, 6).nodes.find((n) => n.id === 'F')?.state, 'waiting');
  }
});

function designRound(round: number) {
  const run = fixture(round, 'analysis');
  const roles: Role[] = ['lead', 'design', 'front', 'qa'];
  const settings: RunSettings = {
    boardId: 'design',
    boardName: '화면 개선',
    workflow: 'design',
    criteria: round + '차 기준',
    restrictions: '외부 공유 금지',
    collaboration: presets.design.collaboration,
    members: roles.map((role) => ({
      role,
      projectId: run.projectId,
      id: role,
      name: round + '차 ' + role,
      position: round + '차 직책',
      specialty: '',
      responsibility: '화면 점검',
      manager: null,
      instructions: '지침 ' + round,
      skills: ['리뷰'],
      active: true,
    })),
  };
  const plan = simulate({ ...run, mode: 'analysis', settings });
  return {
    ...run,
    settings,
    seq: plan.events.length,
    evidence: plan.evidence,
    events: plan.events.map((event) => ({ ...event, createdAt: run.createdAt })),
  };
}

test('같은 프로젝트·직원·노드 ID라도 회차에 저장된 직책과 지침만 해당 작업이 생성된 뒤 노출한다', () => {
  const first = designRound(1);
  const next = designRound(2);
  const assigned = (run: Run, at = run.seq) => projectFlow(run, at).nodes.find((n) => n.id === 'D');
  assert.equal(assigned(first, 5), undefined);
  assert.equal(assigned(first, 6)?.member?.name, '1차 front');
  assert.equal(assigned(first, 6)?.messages.length, 0);
  assert.equal(assigned(first, 8)?.messages[0].kind, 'handoff');
  assert.equal(assigned(next)?.member?.position, '2차 직책');
  assert.equal(assigned(first)?.member?.instructions, '지침 1');
  assert.ok(first.evidence['criteria-1'].includes('1차 기준'));
  assert.ok(!first.evidence['criteria-1'].includes('2차 기준'));
  next.settings.members.find((m) => m.role === 'front')!.projectId = 'other';
  assert.equal(assigned(next)?.member, null);
  next.settings.members = [];
  assert.equal(assigned(next)?.member, null);
  assert.equal(assigned(fixture())?.member, undefined);
});

test('자동 배정·실행·동료 답변 대기를 구분하고 통합 검사는 호출 인원에서 제외한다', () => {
  const run: Run = designRound(1);
  run.settings!.live = { auto: true, turns: 14, version: 1, stamp: 'test' };
  run.events = [];
  function emit(event: Omit<Run['events'][number], 'seq' | 'status' | 'createdAt'>) {
    run.events.push({
      ...event,
      seq: run.events.length + 1,
      status: 'running',
      createdAt: run.createdAt,
    });
    return projectFlow(run, run.events.length);
  }
  function node(id: string, role: string, parents: string[], state = 'queued') {
    return { id, role, parents, state, title: id };
  }
  function start(id: string, role: string) {
    return emit({
      kind: 'attempt.started',
      attempt: { id, node: id, role },
      changes: { [id]: 'running' },
    });
  }
  function finish(id: string, state = 'passed') {
    return emit({ kind: 'attempt.finished', finish: id, changes: { [id]: state } });
  }
  emit({
    kind: 'round.created',
    add: [node('S', 'owner', [], 'passed'), node('F', 'system', [], 'waiting')],
  });
  emit({ kind: 'task.assigned', add: [node('L', 'lead', ['S'])] });
  start('L', 'lead');
  const assigned = emit({
    kind: 'attempt.finished',
    finish: 'L',
    changes: { L: 'passed' },
    activity: { node: 'L', state: '업무 배정 완료', names: ['front', 'design'] },
  });
  assert.deepEqual(
    assigned.team?.workers.map((w) => w.name),
    ['1차 front', '1차 design'],
  );
  assert.ok(assigned.team?.workers.every((w) => !w.task));
  emit({ kind: 'task.assigned', add: [node('D', 'front', ['L']), node('W1', 'design', ['L'])] });
  const active = start('D', 'front');
  assert.equal(active.team?.running, 1);
  assert.equal(active.team?.queued, 1);
  assert.equal(active.team?.waiting, 0);
  assert.equal(start('W1', 'design').team?.running, 2);
  finish('W1');
  finish('D', 'waiting');
  emit({
    kind: 'task.assigned',
    add: [node('H1', 'design', ['D'])],
    message: { from: 'D', to: 'H1', kind: 'question', text: '기준은 무엇인가요?' },
  });
  const answering = start('H1', 'design');
  assert.equal(answering.team?.waiting, 1);
  assert.match(answering.nodes.find((n) => n.id === 'D')?.waitReason ?? '', /1차 design/);
  assert.equal(answering.team?.workers[1].task?.id, 'H1');
  assert.equal(answering.team?.running, 1);
  finish('H1');
  emit({ kind: 'task.assigned', add: [node('R1', 'front', ['H1'])], changes: { D: 'passed' } });
  assert.equal(start('R1', 'front').team?.waiting, 0);
  finish('R1');
  const inspection = emit({
    kind: 'integration.started',
    add: [node('I', 'system', ['R1', 'W1'], 'running')],
    activity: { node: 'I', names: [], state: '수정안 통합 및 검사' },
  });
  assert.equal(inspection.team?.check?.id, 'I');
  assert.equal(inspection.team?.check?.member, undefined);
  assert.equal(inspection.team?.running, 0);
  assert.equal(inspection.team?.workers.length, 2);
  assert.equal(inspection.turns, 5);
  assert.deepEqual(
    inspection.edges.filter((e) => e.target === 'I').map((e) => e.source),
    ['R1', 'W1'],
  );
  emit({
    kind: 'integration.finished',
    changes: { I: 'passed' },
    activity: { node: 'I', names: ['통과 · 예시'], state: '검사 통과 · 작업본 커밋' },
  });
  emit({ kind: 'task.assigned', add: [node('Q', 'qa', ['I'])] });
  assert.equal(start('Q', 'qa').team?.running, 1);
  finish('Q');
  const final = emit({
    kind: 'round.closed',
    changes: { F: 'succeeded' },
    report: { summary: '검토 완료' },
  });
  assert.equal(final.turns, 6);
  assert.equal(final.team?.check?.state, 'passed');
  assert.equal(final.team?.workers.length, 2);
  assert.equal(projectFlow(run, 3).team?.workers.length, 0);
  assert.deepEqual(projectFlow(run, answering.last!.seq), answering);
  assert.equal(projectFlow(fixture(), 4).team, undefined);
});

test('같은 채널만 상단에 모으고 이관이나 명칭 변경이 처음 나타난 시점부터 개별 경로를 표시한다', () => {
  const run = fixture();
  assert.equal(projectFlow(run, run.seq).commonRoute, '');
  const route = { domainId: 'design', domainName: '화면', boardId: 'review', boardName: '검토' };
  run.settings = { ...designRound(1).settings, route };
  const initial = projectFlow(run, run.seq);
  assert.equal(initial.commonRoute, '화면 / 검토');
  const repair = initial.nodes.find((node) => node.id === 'D2')!;
  assert.equal(taskTitle(repair), '보완 1차 · ' + repair.title);
  const automatic = '자동 보완 1회 · 수정';
  assert.equal(taskTitle({ ...repair, title: automatic }), automatic);

  const event = run.events.find((event) => event.add?.some((node) => node.id === 'D2'))!;
  const added = event.add!.find((node) => node.id === 'D2')!;
  for (const change of [{ boardId: 'other' }, { domainId: 'other' }, { boardName: '재검토' }]) {
    added.route = { ...route, ...change };
    assert.equal(projectFlow(run, event.seq - 1).commonRoute, '화면 / 검토');
    assert.equal(projectFlow(run, event.seq).commonRoute, '');
  }
});

test('도메인 간 병렬 경로와 보완 이력, 대표 승인, GitHub·CI를 시점별로 한 그래프에 복원한다', () => {
  const run = fixture();
  run.mode = 'development';
  const home = { domainId: 'plan', domainName: '기획', boardId: 'order', boardName: '요청' };
  const qa = { domainId: 'test', domainName: '품질', boardId: 'qa', boardName: '코드 검토' };
  const ops = { domainId: 'ops', domainName: '운영', boardId: 'ship', boardName: '원격 반영' };
  run.settings = {
    ...designRound(1).settings,
    route: home,
    live: { auto: true, turns: 14, version: 1, stamp: 'test' },
  };
  for (const event of run.events)
    for (const n of event.add ?? []) if (n.id.startsWith('Q')) n.route = qa;
  run.events.at(-1)!.report!.owner = 'lead';
  const local = projectFlow(run, run.seq);
  assert.equal(local.nodes.at(-1)?.member?.name, '1차 lead');
  assert.deepEqual(local.nodes.at(-1)?.route, home);
  assert.equal(routeName(local.nodes.find((n) => n.id === 'Q')!), '품질 / 코드 검토');
  assert.ok(local.edges.filter((e) => e.target === 'Q').every((e) => e.transfer));
  assert.equal(local.nodes.find((n) => n.id === 'D2')?.reworkNumber, 1);
  const report = {
    kind: 'report' as const,
    id: local.report?.id ?? 'report',
    postId: run.postId,
    round: run.round,
    runId: run.id,
    mode: run.mode,
    parentId: null,
    body: '보고',
    createdAt: run.createdAt,
    read: false,
  };
  const post = {
    id: run.postId,
    projectId: run.projectId,
    runId: run.id,
    approvalPending: true,
    comments: [report],
  };
  assert.equal(deliveryHistory(run, { ...post, id: 'wrong' }), undefined);
  const approval = deliveryHistory(run, post);
  assert.equal(timelineLength(run, approval), run.seq + 1);
  const waiting = projectFlow(run, run.seq + 1, approval);
  assert.equal(waiting.status, 'approval');
  assert.equal(waiting.team?.waiting, 0);
  assert.equal(waiting.nodes.at(-1)?.state, 'waiting');
  const applied = {
    ...post,
    approvalPending: false,
    comments: [{ ...report, appliedAt: '2026-10-20T09:30:00Z' }],
  };
  const unattended = structuredClone(run);
  unattended.events.at(-1)!.report!.localApplication = 'applied';
  const automated = deliveryHistory(unattended, applied);
  assert.equal(automated?.stages.length, 1);
  assert.equal(automated?.stages[0]?.automaticLocal, true);
  const appliedFlow = projectFlow(unattended, unattended.seq + 1, automated);
  assert.equal(
    appliedFlow.nodes.find((node) => node.id === 'github-source-applied')?.role,
    'system',
  );
  assert.ok(!appliedFlow.nodes.some((node) => node.id === 'github-source'));
  assert.equal(appliedFlow.status, 'succeeded');
  const localOnly = deliveryHistory(run, applied);
  assert.deepEqual(projectFlow(run, run.seq + 1, localOnly), waiting);
  assert.equal(projectFlow(run, run.seq + 2, localOnly).status, 'succeeded');
  const time = '2026-10-20T09:31:00Z';
  const remote: GitHubRun = {
    revision: 2,
    enabled: true,
    status: 'failed',
    report: '필수 검사 실패',
    results: [],
    stages: [
      {
        id: 'owner',
        kind: 'approval',
        status: 'succeeded',
        title: '대표 승인',
        time,
        detail: '원격 반영',
      },
      {
        id: 'push',
        kind: 'push',
        status: 'unknown',
        title: 'SHA 대조',
        time,
        detail: '응답 유실',
        route: ops,
      },
      {
        id: 'pushed',
        kind: 'push',
        status: 'succeeded',
        title: '원격 확인',
        time,
        detail: 'SHA 일치',
        route: ops,
      },
      {
        id: 'run',
        kind: 'ci',
        status: 'running',
        title: '검사',
        time,
        detail: '실행 중',
        route: qa,
      },
      { id: 'stop', kind: 'ci', status: 'failed', title: '검사', time, detail: '실패', route: qa },
      {
        id: 'decision',
        kind: 'decision',
        status: 'failed',
        title: '대표 판단',
        time,
        detail: '검토 요청',
      },
    ],
  };
  const all = deliveryHistory(run, applied, remote);
  const length = timelineLength(run, all);
  assert.equal(length, run.seq + 8);
  assert.deepEqual(projectFlow(run, run.seq, all), local);
  assert.deepEqual(projectFlow(run, run.seq + 1, all), waiting);
  assert.equal(projectFlow(run, run.seq + 4, all).status, 'reconciling');
  const live = projectFlow(run, length - 2, all);
  assert.equal(live.status, 'running');
  assert.equal(live.deliveryReport, undefined);
  assert.equal(live.nodes.filter((n) => n.state === 'running').length, 1);
  assert.equal(live.nodes.at(-2)?.route?.boardId, 'qa');
  const final = projectFlow(run, length, all);
  assert.equal(final.deliveryReport, '필수 검사 실패');
  assert.equal(final.nodes.at(-1)?.state, 'failed');
  assert.equal(final.nodes.at(-1)?.route?.boardId, 'order');
  assert.deepEqual(
    final.nodes.filter((n) => !final.edges.some((e) => e.source === n.id)).map((n) => n.id),
    ['F'],
  );
  assert.deepEqual(
    final.nodes.filter((n) => !final.edges.some((e) => e.target === n.id)).map((n) => n.id),
    ['S'],
  );
  assert.ok(final.nodes.every((n) => n.state !== 'running'));
  assert.deepEqual(final.team, local.team);
  assert.ok(final.edges.some((edge) => edge.transfer && edge.target === 'github-run'));
  for (const status of ['succeeded', 'cancelled'] as const) {
    const rerun = projectFlow(run, length, { ...all!, status });
    assert.equal(rerun.nodes.at(-1)?.state, status);
  }
});

test('긴 업무 흐름과 동시 작업 여덟 줄을 화면과 하단 조작 영역 안에 맞춘다', () => {
  const { width, height, columnStep, rowStep } = graphSize;
  for (const [w, h] of [
    [900, 570],
    [332, 330],
  ]) {
    for (const focus of [
      undefined,
      { first: 4, last: 5 },
      { first: 4, last: 4, selected: { row: 3.5, zoom: 1.2 } },
    ]) {
      const { x, y, zoom } = graphFrame(w, h, 14, 8, focus);
      const left = (focus?.first ?? 0) * columnStep;
      const right = (focus?.last ?? 14) * columnStep + width;
      const top = (focus?.selected?.row ?? -3.5) * rowStep;
      const bottom = (focus?.selected?.row ?? 3.5) * rowStep + height;
      assert.ok(w / 2 + (left - x) * zoom >= 21);
      assert.ok(w / 2 + (right - x) * zoom <= w - 21);
      assert.ok(h / 2 + (top - y) * zoom >= 17);
      assert.ok(h / 2 + (bottom - y) * zoom <= h - 77);
      if (focus?.selected) assert.equal(zoom, focus.selected.zoom);
    }
  }
});
