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
  shareAI: boolean;
  shareAgent: boolean;
  source: 'owner' | 'verified' | 'inferred';
  updatedAt: string;
  stale: boolean;
}
export interface KnowledgeView {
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
  | { op: 'delete'; revision: number; id: string }
  | {
      op: 'save';
      revision: number;
      id?: string;
      text: string;
      domainId?: string;
      postId?: string;
      sourcePostId?: string;
      shareAI: boolean;
      shareAgent: boolean;
    };
