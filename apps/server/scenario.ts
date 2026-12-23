import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { FlowEvent, FlowNode, Mode, Role } from '../../packages/contracts/index.ts';

type Scenario = {
  events: Omit<FlowEvent, 'createdAt'>[];
  evidence: Record<string, string>;
};

const sample: Scenario = JSON.parse(
  readFileSync(new URL('../../examples/order-flow.json', import.meta.url), 'utf8'),
);

export function excerpt(text: string, limit: number) {
  const chars = Array.from(text.trim().replace(/\s+/g, ' '));
  return chars.length > limit ? chars.slice(0, limit).join('') + '…' : chars.join('');
}

export function scenario(input: {
  title: string;
  instruction: string;
  mode: Mode;
  round: number;
  sample?: boolean;
}): Scenario {
  const { mode, round } = input;
  const data = {
    events: structuredClone(sample.events),
    evidence: { ...sample.evidence },
  };
  if (!(input.sample && mode === 'development' && round === 1)) {
    const analysis = mode === 'analysis';
    const title = excerpt(input.title, 60);
    const request = excerpt(input.instruction, 140);
    const subject = `「${title}」 ${round}차 ${analysis ? '분석' : '개발'}`;
    const titles: Record<string, string> = {
      L: '요청 범위와 완료 기준',
      U: '사용자 관점 검토',
      D: analysis ? '분석 초안' : '변경안 작성',
      Q: '독립 검토',
      D2: analysis ? '분석 근거 보완' : '예외 처리 보완',
      Q2: '보완안 재검토',
    };

    // IDs are local to a round. Analysis has no code tree, test or commit.
    const draft = analysis ? 'analysis' : 'tree';
    const check = analysis ? 'basis' : 'test';
    const commit = `demo-commit-${round}`;
    data.evidence = {
      'criteria-1': `${subject}의 검토 기준은 “${request}”입니다.`,
      'list-1': `「${title}」의 일반 사용 상황과 예외 상황을 구분합니다.`,
      [`${draft}-1`]: `${analysis ? '분석 초안' : '변경안 예시'} — ${request}`,
      [`${check}-1`]: '기본 상황에서 기대하는 결과를 정리한 예시입니다.',
      'qa-1': '예외 상황에서 기대하는 결과와 판단 근거를 추가해 주세요.',
      [`${draft}-2`]: `「${title}」의 예외 상황을 포함한 보완안 예시입니다.`,
      [`${check}-2`]: '일반 상황과 예외 상황의 기대 결과를 구분한 예시입니다.',
      'qa-2': '모의 재검토에서 두 상황을 구분했습니다. 실제 동작은 확인하지 않았습니다.',
    };

    for (const event of data.events) {
      for (const node of event.add ?? []) node.title = titles[node.id] ?? node.title;
      if (event.message) event.message.text = '기본 상황 외에 예외 상황도 검토해 주세요.';
      if (event.evidence && analysis) {
        event.evidence = event.evidence.map((id) =>
          id.replace(/^tree-/, 'analysis-').replace(/^test-/, 'basis-'),
        );
      }
      if (analysis) delete event.verifiedTree;
      if (event.kind === 'commit.recorded') {
        if (analysis) {
          event.kind = 'analysis.recorded';
          delete event.commit;
          delete event.tree;
        } else {
          event.commit = commit;
        }
      }
      if (event.report) {
        event.report = {
          id: `c${round}`,
          kind: 'report',
          source: 'team_records',
          owner: 'lead',
          ...(analysis ? {} : { commit }),
          evidence: ['list-1', `${check}-2`, 'qa-2'],
          summary:
            `[합성 보고] ${subject} 요청 “${request}”에 대한 모의 실행입니다. ` +
            '예외 상황을 보완하고 다시 검토하는 흐름을 예시로 보여 드렸습니다. ' +
            (analysis
              ? '실제 자료 분석이나 검증은 수행하지 않았습니다.'
              : '실제 코드 수정, 검사, 커밋 및 원본 반영은 수행하지 않았습니다.'),
        };
      }
    }
  }
  validateScenario(data, mode);
  return data;
}

// Validate the successful synthetic path before any of its events are stored.
// Only existing nodes may be parents. This preserves a DAG rooted at S after
// every addition, with all current leaves connected to F by the renderer.
export function validateScenario(
  { events, evidence }: Scenario,
  mode: Mode,
  assignment: { specialist?: Role; author: Role; recheck: boolean; sequential?: boolean } = {
    specialist: 'design',
    author: 'dev',
    recheck: true,
  },
): void {
  const { specialist, author, recheck, sequential } = assignment;
  const revision = recheck ? 2 : 1;
  const turns = recheck ? 6 : specialist ? 4 : 3;
  assert(new Set([specialist, author, 'lead', 'qa']).size === 4, '독립 담당자 누락');
  const roles = new Map(
    Object.entries({
      S: 'owner',
      F: 'system',
      L: 'lead',
      U: specialist,
      D: author,
      Q: 'qa',
      D2: author,
      Q2: 'qa',
    }),
  );
  const nodes = new Map<string, FlowNode>();
  const attempts = new Set<string>();
  const active = new Map<string, FlowNode>();
  const submitted = new Set<string>();
  const analysis = mode === 'analysis';
  let rework: string | undefined;
  let approved = false;
  let verifiedTree: string | undefined;
  let commit: string | undefined;
  let finalized = false;

  for (const [index, event] of events.entries()) {
    const { kind, seq, attempt, finish, changes, message, report } = event;
    const added = event.add ?? [];
    const closing = kind === 'round.closed';
    const recording = kind === (analysis ? 'analysis.recorded' : 'commit.recorded');
    assert(seq === index + 1, '이벤트 순번 오류');
    assert(
      !analysis ||
        (kind !== 'commit.recorded' &&
          event.commit === undefined &&
          event.tree === undefined &&
          event.verifiedTree === undefined &&
          !report?.commit),
      '분석에 커밋 정보를 기록할 수 없습니다',
    );
    assert((kind === 'round.created') === (index === 0), '시작 이벤트 오류');
    assert(closing === finalized && (!closing || seq === events.length), '종료 순서 오류');
    assert(
      event.status ===
        (closing ? 'succeeded' : recording ? 'finalizing' : index === 0 ? 'queued' : 'running'),
      '회차 상태 오류',
    );

    assert(Boolean(attempt) === (kind === 'attempt.started'), '시작 시도 오류');
    assert(Boolean(finish) === (kind === 'attempt.finished'), '종료 시도 오류');
    assert(Boolean(message) === (kind === 'message.sent'), '대화 이벤트 오류');
    assert(Boolean(report) === closing, '보고 시점 오류');
    assert(
      Object.keys(changes ?? {}).length === (attempt || finish || closing ? 1 : 0),
      '상태 변경 오류',
    );
    assert(!event.evidence || finish, '근거 제출 시점 오류');
    assert(!event.reworkOf || finish, '보완 요청 시점 오류');
    assert(!event.verifiedTree || (finish && !analysis), '검증 대상 시점 오류');
    assert((!event.tree && !event.commit) || (recording && !analysis), '커밋 시점 오류');

    if (attempt) {
      assert(attempts.size < 6 && active.size < 2, '실행 한도 초과');
      const node = nodes.get(attempt.node);
      assert(
        node?.state === 'queued' && node.role === attempt.role && changes?.[node.id] === 'running',
        '실행 대상 오류',
      );
      assert(attempt.id && !attempts.has(attempt.id), '시도 중복');
      assert(
        node.role !== 'dev' || !Array.from(active.values()).some((n) => n.role === 'dev'),
        '동시 쓰기 금지',
      );
      attempts.add(attempt.id);
      node.state = 'running';
      active.set(attempt.id, node);
    } else if (finish) {
      const node = active.get(finish);
      assert(node && node.state === 'running', '미실행 시도 종료');
      active.delete(finish);
      assert(event.evidence?.length, '작업 근거 누락');
      for (const id of event.evidence) {
        assert(
          Object.hasOwn(evidence, id) && evidence[id]?.trim() && !submitted.has(id),
          '작업 근거 오류',
        );
        submitted.add(id);
      }
      const state = changes?.[node.id];
      assert(state === 'passed' || state === 'changes_requested', '작업 결과 오류');
      node.state = state;
      if (state === 'changes_requested') {
        assert(
          recheck && node.id === 'Q' && !rework && attempts.size <= 4,
          '재작업 한도 또는 역할 오류',
        );
        assert(
          event.reworkOf === 'D' &&
            node.parents.includes('D') &&
            added.length === 1 &&
            added[0].id === 'D2' &&
            added[0].parents.includes(node.id),
          '재작업 연결 오류',
        );
        rework = added[0].id;
      } else if (node.role === 'qa') {
        assert(
          recheck ? node.id === 'Q2' && rework && node.parents.includes(rework) : node.id === 'Q',
          '검토 단계 오류',
        );
        assert(analysis || event.verifiedTree === `tree-${revision}`, '검증 대상 오류');
        verifiedTree = event.verifiedTree;
        approved = true;
      }
      assert(!event.reworkOf || state === 'changes_requested', 'QA 반려 없는 재작업');
      assert(!event.verifiedTree || approved, 'QA 승인 없는 검증 대상');
      if (node.role === 'lead') assert(event.evidence.includes('criteria-1'), '완료 기준 누락');
      if (node.id === 'U') assert(event.evidence.includes('list-1'), '점검표 누락');
      if (node.role === 'qa')
        assert(event.evidence.includes(node.id === 'Q' ? 'qa-1' : 'qa-2'), 'QA 근거 누락');
      if (node.id === 'D' || node.id === 'D2') {
        const version = node.id === rework ? 2 : 1;
        assert(
          event.evidence.includes(`${analysis ? 'analysis' : 'tree'}-${version}`) &&
            event.evidence.includes(`${analysis ? 'basis' : 'test'}-${version}`),
          '작업 버전의 근거 누락',
        );
      }
    } else if (message) {
      assert(
        message.from !== message.to &&
          (sequential
            ? message.kind === 'handoff' &&
              nodes.get(message.from)?.state === 'passed' &&
              nodes.get(message.to)?.parents.includes(message.from)
            : nodes.get(message.from)?.state === 'running') &&
          nodes.get(message.to)?.state === 'running' &&
          message.text.trim() &&
          !added.length,
        '대화 대상 오류',
      );
    } else if (recording) {
      assert(
        approved && !active.size && !added.length && attempts.size === turns,
        '최종 검토 누락',
      );
      if (!analysis) {
        assert(
          event.commit && verifiedTree && event.tree === verifiedTree,
          '검증과 커밋 대상 불일치',
        );
        commit = event.commit;
      }
      finalized = true;
    } else if (report) {
      assert(
        changes?.F === 'passed' &&
          !added.length &&
          report.kind === 'report' &&
          report.summary.trim() &&
          report.source === 'team_records' &&
          report.owner === 'lead' &&
          report.commit === commit,
        '종료 보고 오류',
      );
      assert(
        report.evidence?.includes(specialist ? 'list-1' : 'criteria-1') &&
          report.evidence.includes(`qa-${revision}`) &&
          report.evidence.includes(`${analysis ? 'basis' : 'test'}-${revision}`) &&
          report.evidence.every((id) => submitted.has(id)),
        '보고 근거 오류',
      );
    } else {
      assert(index === 0 || (kind === 'plan.requested' && seq === 2), '알 수 없는 이벤트');
    }

    for (const node of added) {
      assert(
        roles.get(node.id) === node.role && !nodes.has(node.id) && node.title.trim(),
        '노드 역할·중복·제목 오류',
      );
      if (index === 0) {
        assert(
          !node.parents.length &&
            ((node.id === 'S' && node.state === 'passed') ||
              (node.id === 'F' && node.state === 'waiting')),
          '시작·종료 노드 오류',
        );
      } else {
        if (node.id === 'D2') assert(rework === 'D2' && event.reworkOf === 'D', '재작업 시점 오류');
        if (node.id === 'Q2')
          assert(rework === 'D2' && node.parents.includes(rework), '재검토 시점 오류');
        assert(
          node.state === 'queued' &&
            node.parents.length &&
            new Set(node.parents).size === node.parents.length,
          '선행 작업 누락 또는 중복',
        );
        for (const id of node.parents) {
          const parent = nodes.get(id);
          assert(
            parent?.state === 'passed' ||
              (parent?.state === 'changes_requested' && node.id === rework && event.reworkOf),
            '선행 작업 연결 오류',
          );
        }
        if (node.id === 'D' && sequential)
          assert(node.parents.includes(specialist ? 'U' : 'L'), '담당자 인계 누락');
        if (node.id === 'Q') {
          assert(
            (sequential || node.parents.includes('U')) && node.parents.includes('D'),
            'QA 합류 누락',
          );
        }
      }
      nodes.set(node.id, { ...node });
    }
    assert(nodes.has('S') && nodes.has('F'), '시작·종료 누락');
  }
  assert(
    events.length === turns * 2 + 5 && events.at(-1)?.report && nodes.size === turns + 2,
    '종료 보고 누락',
  );
}
