import type { ChatFile } from './chatFiles.ts';
import type { Mode, Workflow } from './index.ts';

export const taskPlanLimits = {
  messages: 48,
  user: 3000,
  director: 6000,
  total: 32000,
  text: 2000,
  options: 4,
  option: 160,
  title: 90,
  instruction: 3000,
  criteria: 1000,
  restrictions: 1000,
} as const;

export interface TaskPlanRequest {
  purpose: 'discuss' | 'draft';
  version: number;
  projectVersion: number;
  boardId?: string;
  domainId?: string;
  messages: { role: 'user' | 'director'; text: string }[];
  images?: string[];
  shareImages?: true;
  files?: ChatFile[];
  shareFiles?: true;
}

export interface TaskPlanDraft {
  title: string;
  instruction: string;
  criteria: string;
  restrictions: string;
  mode: Mode;
  workflow: Workflow;
  boardId: string;
}

export interface TaskPlanResult {
  kind: 'question' | 'answer' | 'draft';
  text: string;
  options: string[];
  draft?: TaskPlanDraft;
}

export type TaskPlanEvent = { type: 'status'; text: string } | { type: 'delta'; text: string };
