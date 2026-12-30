import type { ChatFile } from './chatFiles.ts';
import type { Mode, Workflow } from './index.ts';

export type DirectorRequest = {
  durable?: true;
  shareCommentId?: string;
  retryCommentId?: string;
  images?: string[];
  shareImages?: true;
  files?: ChatFile[];
  shareFiles?: true;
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
  kind:
    | 'comment'
    | 'answer'
    | 'clarify'
    | 'follow'
    | 'revise'
    | 'draft'
    | 'supplement'
    | 'separate'
    | 'opinion'
    | 'resume'
    | 'review';
  text: string;
  mode: Mode;
  workflow: Workflow;
  commentId?: string;
  answerId?: string;
};

export interface DirectorMessage {
  commentId: string;
  runId: string;
  requestKey: string;
  state: 'reading' | 'writing' | 'completed' | 'failed' | 'cancelled';
  preview: string;
  error: string;
  answerId: string | null;
  kind: DirectorResponse['kind'] | null;
  mode: Mode | null;
  workflow: Workflow | null;
  sharedCommentId: string | null;
  updatedAt: string;
}

export interface ReportAddendum {
  id: string;
  runId: string;
  reportId: string;
  version: number;
  answerId: string;
  commentId: string;
  body: string;
  createdAt: string;
}
