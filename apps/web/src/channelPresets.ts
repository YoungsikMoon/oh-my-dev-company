import { presets, type Workflow } from '../../../packages/contracts/index.ts';

export const workflowOptions = Object.keys(presets) as Workflow[];

type ChannelPreset = {
  label: string;
  hint: string;
  channels: readonly Workflow[];
};

export const channelPresets: readonly ChannelPreset[] = [
  {
    label: '간편 시작',
    hint: '처음이라면 일반 업무 한 곳에 모아 두고, 필요할 때 나눠 보세요.',
    channels: ['general'],
  },
  {
    label: '기획·디자인',
    hint: '아이디어를 모으고 화면 설계와 사용성 검토를 따로 관리합니다.',
    channels: ['general', 'design', 'idea'],
  },
  {
    label: '제품 개발',
    hint: '아이디어부터 개발, 화면 설계, 오류 수정까지 업무별로 나눕니다.',
    channels: workflowOptions,
  },
  {
    label: '유지보수',
    hint: '운영 중 발견한 오류와 정기 코드 점검을 구분해 관리합니다.',
    channels: ['general', 'bug', 'analysis'],
  },
];

export const channelExamples: Record<Workflow, string> = {
  general: '자료 정리, 주간 보고',
  development: '새 기능 추가, 기존 기능 개선',
  bug: '오류 재현, 원인 파악과 수정',
  analysis: '코드 품질, 보안 점검',
  design: '화면 구성, 사용성 개선',
  idea: '신규 제안, 개발 가능성 검토',
};

// Keep the preview and creation order identical. The first channel is the default for new tasks.
export function toggleChannel(selected: readonly Workflow[], key: Workflow) {
  const next = selected.includes(key)
    ? selected.filter((item) => item !== key)
    : [...selected, key];
  return workflowOptions.filter((item) => next.includes(item));
}
