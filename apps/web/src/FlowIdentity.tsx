import { t as tr, locale } from './i18n.ts';
import {
  CheckCircle2,
  CircleDashed,
  CirclePause,
  Code2,
  ClipboardList,
  PanelsTopLeft,
  Server,
  Shield,
  Wrench,
  FileCheck2,
  GitBranch,
  GitPullRequest,
  GitFork,
  Network,
  Palette,
  RefreshCw,
  Send,
  ShieldCheck,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import { legacyTeamNames } from '../../../packages/contracts/team';
import type { TaskView } from './graphLayout';

const historicalRoles: Record<string, [string, string, LucideIcon]> = {
  get owner() {
    return [tr('chat.owner'), tr('workflow.me'), Send] as [string, string, LucideIcon];
  },
  get lead() {
    return [tr('chat.aiDirector2'), legacyTeamNames.lead, GitFork] as [string, string, LucideIcon];
  },
  get design() {
    return [tr('workflow.design'), legacyTeamNames.design, Palette] as [string, string, LucideIcon];
  },
  get dev() {
    return [tr('projects.development'), legacyTeamNames.dev, Code2] as [string, string, LucideIcon];
  },
  get qa() {
    return [tr('workflow.qa'), legacyTeamNames.qa, ShieldCheck] as [string, string, LucideIcon];
  },
  get system() {
    return [tr('workflow.system'), tr('workflow.teamHistory'), FileCheck2] as [
      string,
      string,
      LucideIcon,
    ];
  },
};
const icons: Record<string, LucideIcon> = {
  pm: ClipboardList,
  pl: Network,
  front: PanelsTopLeft,
  security: Shield,
  ops: Server,
  skills: Wrench,
};
export function person(task: TaskView): [string, string, LucideIcon] {
  if (task.role === 'system' && task.delivery)
    return task.delivery.kind === 'ci'
      ? [task.delivery.role ?? tr('workflow.system'), 'GitHub Actions', GitPullRequest]
      : [task.delivery.role ?? tr('workflow.system'), 'GitHub', GitBranch];
  if (task.role === 'system' && task.id === 'I')
    return [tr('workflow.system'), tr('delivery.automatedChecks'), FileCheck2];
  const legacy = historicalRoles[task.role];
  const Icon = legacy?.[2] ?? icons[task.role] ?? ClipboardList;
  if (task.member) return [task.member.position, task.member.name, Icon];
  if (task.member === undefined && legacy) return legacy;
  return [tr('workflow.assignee2'), tr('workflow.unavailable'), Icon];
}

export const states: Record<string, [string, LucideIcon]> = {
  get passed() {
    return [tr('workflow.done'), CheckCircle2] as [string, LucideIcon];
  },
  get succeeded() {
    return [tr('workflow.reported'), CheckCircle2] as [string, LucideIcon];
  },
  get changes_requested() {
    return [tr('chat.revisionRequest'), RefreshCw] as [string, LucideIcon];
  },
  get running() {
    return [tr('projects.inProgress2'), CircleDashed] as [string, LucideIcon];
  },
  get queued() {
    return [tr('workflow.unassigned2'), CirclePause] as [string, LucideIcon];
  },
  get waiting() {
    return [tr('workflow.waiting'), CirclePause] as [string, LucideIcon];
  },
  get approval() {
    return [tr('workflow.ownerApprovalRequired'), CirclePause] as [string, LucideIcon];
  },
  get recorded() {
    return [tr('workflow.progressHistory'), FileCheck2] as [string, LucideIcon];
  },
  get cancelled() {
    return [tr('chat.stop'), XCircle] as [string, LucideIcon];
  },
  get cancelling() {
    return [tr('workflow.confirmingStop'), CirclePause] as [string, LucideIcon];
  },
  get reconciling() {
    return [tr('workflow.resultsNeedReview'), CirclePause] as [string, LucideIcon];
  },
  get failed() {
    return [tr('delivery.failed'), XCircle] as [string, LucideIcon];
  },
  get finalizing() {
    return [tr('workflow.preparingReport'), FileCheck2] as [string, LucideIcon];
  },
};
export const clock = (date: string) =>
  new Date(date).toLocaleTimeString(locale(), { hour12: locale() === 'en-US' });
export function taskLabel(task: TaskView, state = task.state) {
  if (task.id === 'F' && state === 'waiting') return tr('workflow.awaitingResult');
  if (state === 'recorded')
    return task.delivery?.status === 'running'
      ? tr('workflow.startRecord')
      : tr('workflow.waitRecord');
  if (task.automatic && task.role !== 'system' && !task.delivery) {
    if (state === 'queued') return tr('workflow.queued');
    if (state === 'waiting') return tr('workflow.awaitingReply');
  }
  return Object.hasOwn(states, state) ? states[state][0] : tr('workflow.unknown');
}
export function Status({ state, task }: { state: string; task?: TaskView }) {
  const [label, Icon] = Object.hasOwn(states, state)
    ? states[state]
    : [tr('workflow.unknown'), CircleDashed];
  return (
    <span
      className={'flow-status flow-' + state}
      title={Object.hasOwn(states, state) ? undefined : state}
    >
      <Icon size={14} />
      {task ? taskLabel(task, state) : label}
    </span>
  );
}
