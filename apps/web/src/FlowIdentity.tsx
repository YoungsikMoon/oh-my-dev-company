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
  GitFork,
  Network,
  Palette,
  RefreshCw,
  Send,
  ShieldCheck,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import { defaultTeam } from '../../../packages/contracts/team';
import type { TaskView } from './graphLayout';

const historicalRoles: Record<string, [string, string, LucideIcon]> = {
  owner: ['대표', '나', Send],
  lead: ['기술이사', defaultTeam.lead.name, GitFork],
  design: ['디자인', defaultTeam.design.name, Palette],
  dev: ['개발', defaultTeam.dev.name, Code2],
  qa: ['품질 검증', defaultTeam.qa.name, ShieldCheck],
  system: ['시스템', '팀 기록', FileCheck2],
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
  if (task.role === 'system' && task.id === 'I') return ['시스템', '자동 검사', FileCheck2];
  const legacy = historicalRoles[task.role];
  const Icon = legacy?.[2] ?? icons[task.role] ?? ClipboardList;
  if (task.member) return [task.member.position, task.member.name, Icon];
  if (task.member === undefined && legacy) return legacy;
  return ['담당자', '정보 없음', Icon];
}

export const states: Record<string, [string, LucideIcon]> = {
  passed: ['완료', CheckCircle2],
  succeeded: ['보고 완료', CheckCircle2],
  changes_requested: ['보완 요청', RefreshCw],
  running: ['진행 중', CircleDashed],
  queued: ['배정 대기', CirclePause],
  waiting: ['대기 중', CirclePause],
  cancelled: ['중단', XCircle],
  cancelling: ['중단 확인 중', CirclePause],
  reconciling: ['결과 확인 필요', CirclePause],
  failed: ['실패', XCircle],
  finalizing: ['보고 준비', FileCheck2],
};
export const clock = (date: string) =>
  new Date(date).toLocaleTimeString('ko-KR', { hour12: false });
export function taskLabel(task: TaskView, state = task.state) {
  if (task.automatic && task.role !== 'system') {
    if (state === 'queued') return '실행 대기';
    if (state === 'waiting') return '답변 대기';
  }
  return states[state]?.[0] ?? state;
}
export function Status({ state, task }: { state: string; task?: TaskView }) {
  const [label, Icon] = states[state] ?? [state, CircleDashed];
  return (
    <span className={'flow-status flow-' + state}>
      <Icon size={14} />
      {task ? taskLabel(task, state) : label}
    </span>
  );
}
