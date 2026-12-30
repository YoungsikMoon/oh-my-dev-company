export interface KnowledgeFile {
  path: string;
  language: string;
  test: boolean;
  imports: string[];
  symbols: string[];
  roles?: string[];
  usedBy?: string[];
}
export interface KnowledgeMemory {
  id: string;
  text: string;
  domainId?: string;
  postId?: string;
  sourcePostId?: string;
  sourceVerified?: boolean;
  shareAI: boolean;
  shareAgent: boolean;
  expired?: boolean;
  conflictIds?: string[];
  similarIds?: string[];
  createdAt?: string;
  verifiedAt?: string;
  files?: string[];
  commit?: string;
  source: 'owner' | 'verified' | 'inferred';
  updatedAt: string;
  stale: boolean;
}
export interface ProjectStructure {
  packages: { path: string; tools: string[] }[];
  workflows: number;
  partial: boolean;
}
export interface MemorySuggestion {
  postId: string;
  title: string;
  text: string;
  domainId: string;
  verifiedAt: string;
  files: string[];
  commit?: string;
  similarIds: string[];
  conflictIds: string[];
  stamp: string;
}
export type MemoryAction =
  'added' | 'changed' | 'deleted' | 'renewed' | 'merged' | 'hidden' | 'dismissed';
export interface KnowledgeView {
  suggestions?: MemorySuggestion[];
  changes?: { id: string; action: MemoryAction; at: string }[];
  structure?: ProjectStructure;
  runtimes?: { python: boolean; rust: boolean };
  revision: number;
  updatedAt?: string;
  commit?: string;
  stale: boolean;
  truncated: boolean;
  reused: number;
  scanned: number;
  files: KnowledgeFile[];
  memories: KnowledgeMemory[];
  history: {
    postId: string;
    title: string;
    domainId?: string;
    updatedAt: string;
    verified: boolean;
    covered?: boolean;
    files?: string[];
  }[];
}
export type KnowledgeInput =
  | { op: 'read' }
  | { op: 'refresh' | 'reset'; revision: number }
  | { op: 'dismiss'; revision: number; sourcePostId: string; proposalStamp: string }
  | { op: 'delete'; revision: number; id: string }
  | {
      op: 'save';
      proposalStamp?: string;
      renew?: boolean;
      mergeId?: string;
      revision: number;
      id?: string;
      text: string;
      domainId?: string;
      postId?: string;
      sourcePostId?: string;
      shareAI: boolean;
      shareAgent: boolean;
    };
