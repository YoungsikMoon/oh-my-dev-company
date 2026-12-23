import type { Role, Workflow } from './index.ts';

// A domain is a project-local grouping. References are hints, never grants.
export interface DomainFields {
  name: string;
  description: string;
  icon: string;
  color: string;
  instructions: string;
  paths: string[];
  tables: string[];
  relatedIds: string[];
  roles: Role[];
  skills: string[];
  share: boolean;
}

export interface DomainMemory {
  id: string;
  text: string;
  updatedAt: string;
  postId?: string;
  runId?: string;
  title?: string;
  stale?: boolean;
  synthetic?: boolean;
}

export interface Domain extends DomainFields {
  id: string;
  projectId: string;
  position: number;
  archived: boolean;
  memories: DomainMemory[];
}

export interface DomainDraft extends DomainFields {
  presets: Workflow[];
  relatedNames?: string[];
}

export interface DomainSuggestion extends DomainDraft {
  reason: string;
  existingChannels: string[];
  existingTasks: string[];
}
export type DomainPreview = { stamp: string; context: Record<string, unknown>; model: string };
export type DomainAdvice = { items: DomainSuggestion[] } | { text: string };
export type MemorySource = { domainId: string; postId: string; runId: string };

export type DomainCommand = { version: number } & (
  | { op: 'create'; items: DomainDraft[] }
  | { op: 'update'; domainId: string; fields: DomainFields }
  | { op: 'archive'; domainId: string; archived: boolean }
  | { op: 'delete'; domainId: string; targetId: string | null; confirmName: string }
  | { op: 'order'; ids: string[] }
  | { op: 'move'; boardId: string; targetId: string | null; beforeId?: string }
  | {
      op: 'remember';
      domainId: string;
      text: string;
      memoryId?: string;
      postId?: string;
      runId?: string;
    }
  | { op: 'forget'; domainId: string; memoryId: string }
);
