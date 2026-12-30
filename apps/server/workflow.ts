import {
  workflows,
  type FlowNode,
  type Mode,
  type Role,
  type RunSettings,
  type Workflow,
} from '../../packages/contracts/index.ts';
import { excerpt, validateScenario, type scenario } from './scenario.ts';
import { builtIn } from './localDefaults.ts';

type Work = { title: string; roles: Role[]; result: string };
type Template = {
  specialist?: Work;
  author: Work;
  parallel?: boolean;
  request: string;
  review: string;
  check: string;
};

export const templates: Record<Workflow, Template> = {
  general: {
    author: {
      title: '요청 사항 정리',
      roles: ['pm', 'pl', 'ops', 'skills', 'dev', 'front', 'design', 'security'],
      result: '요청 내용을 실행 항목과 확인이 필요한 사항으로 구분했습니다.',
    },
    request: '대표 지시에서 해야 할 일과 확인할 내용을 구분해 주세요.',
    review: '누락 항목 검토',
    check: '각 요청에 대응하는 실행 항목이 있는지 대조합니다.',
  },
  development: {
    parallel: true,
    specialist: {
      title: '요구 사항 설계',
      roles: ['pm', 'design', 'pl', 'front'],
      result: '기본 흐름과 예외 상황별 완료 기준을 정리했습니다.',
    },
    author: {
      title: '기능 변경안 작성',
      roles: ['dev', 'front'],
      result: '기본 흐름의 변경안과 확인 절차를 작성했습니다.',
    },
    request: '사용자가 중간에 작업을 취소하는 경우도 설계에 포함해 주세요.',
    review: '기능 검증',
    check: '취소 시 이전 상태를 유지하는 절차가 빠져 보완을 요청합니다.',
  },
  bug: {
    specialist: {
      title: '원인과 재현 조건',
      roles: ['pl', 'ops', 'dev', 'front'],
      result: '발생 조건과 정상 동작의 차이를 기록했습니다.',
    },
    author: {
      title: '결함 수정안 작성',
      roles: ['dev', 'front'],
      result: '재현 조건을 기준으로 원인 가설과 수정안을 연결했습니다.',
    },
    request: '재현 조건에서 수정 전과 후를 비교할 수 있도록 회귀 검사를 정리해 주세요.',
    review: '회귀 검증',
    check: '같은 조건에서 기존 동작과 수정 결과를 비교할 수 있는지 검토합니다.',
  },
  analysis: {
    parallel: true,
    specialist: {
      title: '보안 경계 점검',
      roles: ['security'],
      result: '접근 권한과 데이터 노출 여부를 점검할 지점을 정리했습니다.',
    },
    author: {
      title: '코드 영향 분석',
      roles: ['dev', 'pl', 'front'],
      result: '검토할 호출 경로와 영향 범위를 분류했습니다.',
    },
    request: '호출 경로에서 권한이 달라지는 지점을 함께 확인해 주세요.',
    review: '분석 근거 검토',
    check: '영향 범위와 권한 경계의 근거, 미확인 항목을 대조합니다.',
  },
  design: {
    specialist: {
      title: '화면 동선 설계',
      roles: ['design'],
      result: '기본·빈 화면·오류 상태별 사용자 동선을 정리했습니다.',
    },
    author: {
      title: '화면 구현 검토',
      roles: ['front', 'dev'],
      result: '화면 상태별 입력 동작과 키보드 이동 순서를 정리했습니다.',
    },
    request: '오류가 발생했을 때 키보드만으로 다시 시도할 수 있는지 확인해 주세요.',
    review: '사용성 검토',
    check: '오류 상태의 복구 동선과 키보드 조작 절차를 검토합니다.',
  },
  idea: {
    specialist: {
      title: '아이디어 구체화',
      roles: ['pm', 'design', 'pl'],
      result: '대상 사용자와 해결할 문제, 기대 효과를 정리했습니다.',
    },
    author: {
      title: '기술 타당성 검토',
      roles: ['pl', 'dev', 'front'],
      result: '필요한 기술과 제약을 구분해 작은 검증 실험을 제안했습니다.',
    },
    request: '핵심 가정을 적은 비용으로 확인할 방법을 제안해 주세요.',
    review: '제안 검토',
    check: '제안한 검증 방법으로 기대 효과를 판단할 수 있는지 검토합니다.',
  },
};

function unavailable(message: string): never {
  throw Object.assign(new Error(message), { statusCode: 409 });
}

function assign(settings: RunSettings, template: Template) {
  const active = new Set(settings.members.filter((m) => m.active).map((m) => m.role));
  if (!active.has('lead')) unavailable('업무를 배정할 기술이사를 활성화해 주세요.');
  if (!active.has('qa')) unavailable('독립 검토를 맡을 품질 검증 담당자를 활성화해 주세요.');
  for (const author of template.author.roles) {
    if (!active.has(author)) continue;
    const specialist = template.specialist?.roles.find(
      (role) => role !== author && active.has(role),
    );
    if (!template.specialist || specialist) return { author, specialist };
  }
  const tasks = [template.specialist?.title, template.author.title].filter(Boolean).join(' 및 ');
  unavailable(`${workflows[settings.workflow]} 업무의 ${tasks}에 필요한 담당자를 활성화해 주세요.`);
}

type Plan = ReturnType<typeof scenario>;
type Step = Plan['events'][number];

function demoTemplate(base: Template): Template {
  const work = (entry: Work): Work => ({
    ...entry,
    title: builtIn(entry.title, true),
    result: builtIn(entry.result, true),
  });
  return {
    ...base,
    author: work(base.author),
    ...(base.specialist && { specialist: work(base.specialist) }),
    request: builtIn(base.request, true),
    review: builtIn(base.review, true),
    check: builtIn(base.check, true),
  };
}

export function simulate(input: {
  title: string;
  instruction: string;
  round: number;
  mode: Mode;
  settings: RunSettings;
}): Plan {
  const { settings, round, mode } = input;
  const { workflow, criteria, restrictions, collaboration } = settings;
  const en = settings.responseLanguage === 'en';
  const template = en ? demoTemplate(templates[workflow]) : templates[workflow];
  const { specialist, author } = assign(settings, template);
  const recheck = workflow === 'development';
  const sequential = !template.parallel;
  const analysis = mode === 'analysis';
  const revision = recheck ? 2 : 1;
  const draft = analysis ? 'analysis' : 'tree';
  const check = analysis ? 'basis' : 'test';
  const title = excerpt(input.title, 60);
  const instruction = excerpt(input.instruction, 140);
  const subject = en
    ? `“${title}” · Round ${round} · ${builtIn(workflows[workflow], true)}`
    : `「${title}」 ${round}차 ${workflows[workflow]}`;
  const events: Step[] = [];
  const evidence: Plan['evidence'] = {
    'criteria-1': [
      subject,
      instruction,
      collaboration && (en ? 'Workflow · ' : '협업 방식 · ') + collaboration,
      criteria && (en ? 'Acceptance criteria · ' : '완료 기준 · ') + criteria,
      restrictions && (en ? 'Constraints · ' : '제한 사항 · ') + restrictions,
    ]
      .filter(Boolean)
      .join('\n'),
    [`${draft}-1`]: `${subject} · ${template.author.result}`,
    [`${check}-1`]: (en ? 'Check against · ' : '확인 기준 · ') + (criteria || instruction),
    'qa-1': template.check,
  };
  function record(step: Omit<Step, 'seq' | 'status'>, status = 'running') {
    events.push({ ...step, seq: events.length + 1, status });
  }
  function node(id: string, role: Role, task: string, ...parents: string[]): FlowNode {
    return { id, role, title: task, parents, state: 'queued' };
  }
  function start(task: FlowNode) {
    record({
      kind: 'attempt.started',
      changes: { [task.id]: 'running' },
      attempt: { id: 'a-' + task.id, node: task.id, role: task.role },
    });
  }
  function finish(task: FlowNode, ids: string[], add: FlowNode[] = [], reworkOf?: string) {
    const approved = task.role === 'qa' && !reworkOf;
    record({
      kind: 'attempt.finished',
      finish: 'a-' + task.id,
      changes: { [task.id]: reworkOf ? 'changes_requested' : 'passed' },
      evidence: ids,
      ...(add.length && { add }),
      ...(reworkOf && { reworkOf }),
      ...(approved && !analysis && { verifiedTree: 'tree-' + revision }),
    });
  }
  record(
    {
      kind: 'round.created',
      add: [
        { id: 'S', role: 'owner', title: builtIn('업무 지시', en), parents: [], state: 'passed' },
        { id: 'F', role: 'system', title: builtIn('최종 보고', en), parents: [], state: 'waiting' },
      ],
    },
    'queued',
  );
  const lead = node('L', 'lead', en ? 'Assign work' : '업무 배정', 'S');
  const first =
    specialist && template.specialist
      ? node('U', specialist, template.specialist.title, 'L')
      : undefined;
  const second = node('D', author, template.author.title, sequential && first ? first.id : lead.id);
  const review = node('Q', 'qa', template.review, ...(sequential ? ['D'] : ['U', 'D']));
  record({ kind: 'plan.requested', add: [lead] });
  start(lead);
  finish(lead, ['criteria-1'], first ? (sequential ? [first] : [first, second]) : [second]);
  if (first && template.specialist) {
    evidence['list-1'] = template.specialist.result;
    start(first);
    if (sequential) finish(first, ['list-1'], [second]);
  }
  start(second);
  record({
    kind: 'message.sent',
    message: sequential
      ? { from: first?.id ?? 'L', to: 'D', kind: 'handoff', text: template.request }
      : { from: 'D', to: 'U', kind: 'advice', text: template.request },
  });
  if (first && !sequential) finish(first, ['list-1']);
  finish(second, [draft + '-1', check + '-1'], [review]);
  start(review);
  if (recheck) {
    const fix = node('D2', author, en ? 'Improve cancellation' : '취소 동작 보완', 'Q');
    const retry = node('Q2', 'qa', en ? 'Review the revision' : '수정안 재검토', 'D2');
    evidence[draft + '-2'] = en
      ? 'Added a way to preserve the previous state when cancelling.'
      : '중간에 취소해도 이전 상태를 유지하는 절차를 추가했습니다.';
    evidence[check + '-2'] = en
      ? 'Added a check to compare states after cancelling during processing.'
      : '처리 도중 취소한 뒤 이전 상태와 비교하는 항목을 추가했습니다.';
    evidence['qa-2'] = en
      ? 'The revision covers cancellation and compares the previous state.'
      : '수정안에 취소 절차와 상태 비교 항목이 모두 포함됐습니다.';
    finish(review, ['qa-1'], [fix], 'D');
    start(fix);
    finish(fix, [draft + '-2', check + '-2'], [retry]);
    start(retry);
    finish(retry, ['qa-2']);
  } else finish(review, ['qa-1']);
  const commit = 'demo-commit-' + round;
  record(
    analysis
      ? { kind: 'analysis.recorded' }
      : { kind: 'commit.recorded', commit, tree: 'tree-' + revision },
    'finalizing',
  );
  record(
    {
      kind: 'round.closed',
      changes: { F: 'passed' },
      report: {
        id: 'c' + round,
        kind: 'report',
        source: 'team_records',
        owner: 'lead',
        ...(analysis ? {} : { commit }),
        evidence: [first ? 'list-1' : 'criteria-1', check + '-' + revision, 'qa-' + revision],
        summary: en
          ? `[Simulated report] ${subject} · “${instruction}”\n${template.author.result} ${recheck ? evidence['qa-2'] : template.check}\nNo actual analysis, edits, checks or commits were performed.`
          : `[합성 보고] ${subject} · “${instruction}”\n${template.author.result} ${recheck ? evidence['qa-2'] : template.check}\n실제 분석·수정·검증·커밋은 수행하지 않았습니다.`,
      },
    },
    'succeeded',
  );
  const result = { events, evidence };
  validateScenario(result, mode, { specialist, author, recheck, sequential });
  return result;
}
