export type DraftScope =
  | { kind: 'task'; domainId?: string; boardId?: string }
  | { kind: 'comment'; postId: string; parentId?: string };
export type DraftRequest = { scope: DraftScope } & (
  | { op: 'read' }
  | { op: 'save'; revision: number; text: string }
  | { op: 'prepare'; revision: number; text: string; requestKey: string }
  | { op: 'clear'; revision: number }
);
export type DraftResult = {
  revision: number;
  text?: string;
  updatedAt?: string;
  replyIds?: string[];
  uncertain?: boolean;
};
