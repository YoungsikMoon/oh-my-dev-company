import { chooseModel } from './analysisPolicy.ts';
import { codexCapacity } from './codexCapacity.ts';
import { runText as tr } from './responseLanguage.ts';
import type { TeamSession } from './teamSession.ts';
import type { TeamTurn } from './teamTurn.ts';

// Re-evaluate after acquiring a slot. Other employees may have spent calls
// since assignment. Input bytes are a workload hint, never a price or quota.
export function teamModel(session: TeamSession, turn: TeamTurn) {
  const { budget, task, paths, guides, revision } = session;
  const { member, stage, unit, material, handoff, skills, rework, correcting, attach } = turn;
  const { data } = session.runtime;
  const { live, restrictions } = session.request;
  const remaining = live.turns - budget.count;
  const limited = codexCapacity() === 1;
  const input = [
    task,
    handoff,
    restrictions ?? '',
    data.system.instructions,
    data.project.instructions,
    member.instructions,
    ...guides.map((g) => g.text),
    ...skills.map((s) => s.text),
    ...(stage === 'lead' ? paths : new Set(material.map((s) => s.text))),
  ];
  const kib = Math.ceil(input.reduce((n, s) => n + Buffer.byteLength(s), 0) / 1024);
  const files = unit?.assignment.files.length ?? 0;
  const job = unit?.assignment.task ?? task;
  const retry = rework || correcting || !!revision;
  // Do not let unrelated colleague summaries or source content choose a model.
  const sensitive =
    member.role === 'security' ||
    /권한|격리|동시|보안|트랜잭션|결제|데이터\s*(?:손실|삭제)|마이그레이션|회귀|정밀|security|concurren|permission|payment|migration|transaction|data loss|regression/i.test(
      task + ' ' + job,
    );
  const complex =
    files > 1 ||
    kib >= 32 ||
    attach ||
    !!unit?.assignment.after.length ||
    /아키텍처|리팩터|통합|의존성|원인 분석|architecture|refactor|integration|root cause/i.test(job);
  const simple =
    !files &&
    !retry &&
    !complex &&
    (/요약|문구|분류|오탈자|summar|classif|typo|proofread/i.test(job) ||
      (turn.support && (limited || remaining <= 1) && kib <= 4));
  const level =
    stage === 'qa' || sensitive || (complex && !limited && remaining > 1)
      ? 'high'
      : simple
        ? 'low'
        : 'medium';
  const reason = [
    stage === 'qa'
      ? tr('독립 검증', 'Independent QA')
      : sensitive
        ? tr('오류 영향이 큰 업무', 'High-impact task')
        : complex
          ? tr('복합 작업 또는 큰 문맥', 'Complex task or large context')
          : simple
            ? tr('간단한 읽기 작업', 'Light read-only task')
            : tr('일반 업무', 'Routine task'),
    retry && tr('이전 결과 보완', 'Revising prior work'),
    files && tr('수정 ' + files + '개', files + ' edit targets'),
    tr('예상 입력 문맥 약 ', 'Estimated text context ~') + kib + ' KiB',
    tr('이번 호출 후 잔여 ' + remaining + '회', remaining + ' calls left after this turn'),
    limited && tr('계정 동시 실행 제한', 'Account concurrency limited'),
  ]
    .filter(Boolean)
    .join(' · ');
  return chooseModel(data, member, task, rework, { level, reason });
}
