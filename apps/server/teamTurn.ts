import { runText as tr } from './responseLanguage.ts';
import type { Unit } from './autoTeam.ts';
import type { Replan } from './goalLoop.ts';
import type { Member } from '../../packages/contracts/index.ts';
import { choose, type Stage } from './analysisPolicy.ts';
import { focusMaterials, materialHints } from './teamMaterials.ts';
import { assignedMemories } from './teamContext.ts';
import { domainContext } from './domainContext.ts';
import { skillPlan } from '../../packages/contracts/skillRun.ts';
import { planTools } from './teamSkillTools.ts';
import type { TeamSession } from './teamSession.ts';

export type TurnArgs = [
  stage: Stage,
  member: Member,
  node: string,
  label: string,
  transfers: Record<string, string>,
  rework?: boolean,
  unit?: Unit,
  replanning?: Replan,
];

export type TeamTurn = ReturnType<typeof assignTurn>;

// Assign work and announce the handoff before waiting for an execution slot.
export function assignTurn(session: TeamSession, ...input: TurnArgs) {
  const [stage, member, node, label, transfers, rework = false, unit, replanning] = input;
  const {
    auto,
    dev,
    dual,
    sources,
    task,
    reviewFiles,
    stages,
    findChannel,
    scope,
    noFiles,
    ownerTask,
    skillText,
    automation,
    toolTitle,
    images,
    budget,
    report,
  } = session;
  const { live, settings, members, instruction, restrictions } = session.request;
  const { check, data, publish } = session.runtime;
  check();
  const handoff = Object.values(transfers).join('\n');
  const support = unit ? !unit.assignment.files.length : node === 'X' || node === 'H';
  const allowQuestion = auto ? !!unit?.targets?.length : node === 'D' && live.turns === 6;
  const resuming = !!unit?.resuming || (node === 'D2' && 'H' in transfers);
  const editing = dev && stage === 'analyst' && !support;
  const planning = dual && stage === 'lead';
  const available =
    unit?.sources ??
    (support ? sources : dev && stage === 'qa' ? dev.reviewSources : (dev?.sources ?? sources));
  const material =
    dev && auto && !rework && !resuming
      ? stage === 'qa'
        ? focusMaterials(
            available,
            task,
            dev.changedFiles,
            reviewFiles,
            materialHints(restrictions),
          )
        : editing && unit && !unit.assignment.after.length
          ? focusMaterials(
              available,
              task,
              unit.assignment.files,
              [],
              [unit.assignment.task, materialHints(restrictions)].join(' '),
            )
          : available
      : available;
  if (dev && stage === 'analyst') for (const source of material) reviewFiles.add(source.path);
  const excluded = available.filter((s) => !material.includes(s));
  if (stage === 'qa') report.qaManifest = excluded.length;
  const autoLead = auto && stage === 'lead' && !replanning;
  const correcting = autoLead && node === 'L2';
  const route = (stage === 'qa' ? stages.qa : unit?.assignment.route) ?? settings.route;
  const destination = findChannel(route);
  const local = destination?.scope ?? scope;
  const domain = local
    ? domainContext(
        route?.boardId === settings.boardId || !destination
          ? { ...local, channel: settings.boardName, collaboration: settings.collaboration }
          : local,
        task + ' ' + (unit?.assignment.task ?? ''),
        members,
        noFiles ? [] : material,
      )
    : undefined;
  const omittedMemories: number[] = [];
  const firstAssignment =
    !noFiles &&
    !settings.ciRepair &&
    !rework &&
    !resuming &&
    !unit?.answering &&
    (node === 'L' || (stage === 'analyst' && node !== 'H'));
  if (domain) {
    domain.memories = assignedMemories(
      domain.memories,
      firstAssignment,
      omittedMemories,
      unit?.assignment.task ?? (node === 'X' ? transfers.L : undefined),
      unit?.assignment.files,
    );
  }
  if (stage === 'lead' && domain && !correcting)
    report.activity.push(
      tr('도메인 맥락 반영', 'Used domain context') +
        (domain.memories.length
          ? tr(
              ' · 관련 지식 ' + domain.memories.length + '건 참고',
              ' · Relevant notes · ' + domain.memories.length,
            )
          : ''),
    );
  const hints = local?.domain.skills;
  const decision = choose(
    data,
    member,
    stage === 'lead' ? task : task + ' ' + handoff,
    rework,
    ownerTask,
    hints,
  );
  const skills = decision.skills.flatMap((s) => {
    try {
      return [{ item: s, text: skillText(s, member.role) }];
    } catch (error) {
      if (data.members[member.role]?.required.includes(s.id)) throw error;
      decision.skipped.unshift(s.name + ' · 선택 스킬의 출처 또는 내용 변경, 사용 범위 확인 필요');
      return [];
    }
  });
  const primary = node === 'D';
  const tools = primary
    ? planTools(
        automation,
        skills.map((s) => s.item),
        toolTitle,
        instruction,
        restrictions ?? '',
        budget.reserved,
      )
    : undefined;
  const attach =
    images.length > 0 &&
    (primary ||
      stage === 'qa' ||
      (rework && stage === 'analyst') ||
      node === 'D2' ||
      (node.startsWith('W') && skills.some((s) => skillPlan(s.item).mode === 'media')));
  if (tools) {
    session.tools.documentFormat = tools.document;
    decision.skipped.push(...tools.skipped);
    if (!attach && skills.some((s) => skillPlan(s.item).mode === 'media'))
      decision.skipped.push('장면 분석 · 첨부 이미지 없음, 전달된 텍스트만 검토');
  }
  if (decision.skipped.length) report.omitted = true;
  const parents = Object.keys(transfers);
  const messages = parents
    .filter((from) => transfers[from])
    .map((from) => ({
      from,
      to: node,
      kind:
        replanning?.consult || unit?.answering || (node === 'H' && from === 'D')
          ? 'question'
          : resuming
            ? 'answer'
            : 'handoff',
      text: transfers[from],
    }));
  publish({
    kind: 'task.assigned',
    add: [
      {
        id: node,
        role: member.role,
        title: label,
        parents,
        state: 'queued',
        ...(route && { route }),
        ...(unit && { assignment: unit.assignment.task }),
        ...(unit?.assignment.worker && { worker: unit.assignment.worker }),
        ...(unit?.assignment.files.length && { files: unit.assignment.files }),
      },
    ],
    ...(resuming
      ? { changes: { [unit?.resuming ?? 'D']: 'passed' } }
      : correcting
        ? { reworkOf: 'L' }
        : unit?.reworkOf || (rework && node === 'D2')
          ? { reworkOf: unit?.reworkOf ?? 'D' }
          : {}),
    ...(messages[0] && { message: messages[0] }),
  });
  for (const message of messages.slice(1)) publish({ kind: 'message.sent', message });

  return {
    stage,
    member,
    node,
    rework,
    unit,
    replanning,
    handoff,
    support,
    allowQuestion,
    resuming,
    editing,
    planning,
    material,
    excluded,
    autoLead,
    correcting,
    destination,
    domain,
    omittedMemories,
    hints,
    decision,
    skills,
    primary,
    tools,
    attach,
    messages,
  };
}
