export const ownerSections = [
  'overview',
  'decisions',
  'progress',
  'completed',
  'projects',
] as const;
export type OwnerSection = (typeof ownerSections)[number];
export type OwnerReason =
  | 'reconcile'
  | 'remoteUnknown'
  | 'ciFailure'
  | 'ciCancelled'
  | 'slowPush'
  | 'repairStopped'
  | 'stalled'
  | 'slowCi'
  | 'approve'
  | 'push'
  | 'review'
  | 'queued'
  | 'active'
  | 'pushing'
  | 'ci'
  | 'complete';
export interface OwnerTask {
  id: string;
  projectId: string;
  boardId: string;
  title: string;
  number: number;
  reason: OwnerReason;
  activityAt: string;
  staff: string[];
  actual: number;
  external?: number | null;
  qaPassed: number;
  tokens: number | null;
  calls: number;
  known: number;
}
export interface OwnerProject {
  id: string;
  name: string;
  decisions: number;
  progress: number;
  completed: number;
  total: number;
}
export interface OwnerPage {
  counts: Record<OwnerSection, number>;
  total: number;
  items: OwnerTask[];
  projects: OwnerProject[];
}
