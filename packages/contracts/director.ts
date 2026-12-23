import type { Mode, Workflow } from './index.ts';

export type DirectorRequest = {
  images?: string[];
  shareImages?: true;
  purpose: 'chat' | 'draft';
  text: string;
  parentId?: string;
  version: number;
  projectVersion?: number;
  expectedVersion: number;
  lastCommentId: string | null;
  runId: string;
};
export type DirectorResponse = {
  postId: string;
  kind: 'comment' | 'answer' | 'clarify' | 'follow' | 'revise' | 'draft';
  text: string;
  mode: Mode;
  workflow: Workflow;
  commentId?: string;
  answerId?: string;
};
