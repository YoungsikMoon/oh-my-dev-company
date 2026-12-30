import { t as tr } from './i18n.ts';
import { useState } from 'react';
import type { Comment, Project } from '../../../packages/contracts/index.ts';
import { type Draft, type Composer } from './Conversation';
import { analysisExample } from './aiWorkspace';
import { newDiscussion, type TaskEditor } from './taskPlanning';
import { clearSubmitted, editorSlot, taskContext, writeDraft, type TaskDrafts } from './taskDrafts';
import type { Workspace } from './useWorkspace';

export type WorkspaceDrafts = ReturnType<typeof useWorkspaceDrafts>;

export function useWorkspaceDrafts(workspace: Workspace, notify: (message: string) => void) {
  const {
    open,
    post,
    project,
    board,
    domain,
    choices,
    view,
    list,
    desk: { menu },
  } = workspace;
  const [writing, setWriting] = useState<string>();
  const [forms, setForms] = useState<TaskDrafts>({});
  const form = writing ? forms[writing]?.form : undefined;
  const [targets, setTargets] = useState<Record<string, Composer | undefined>>({});
  const [drafts, setDrafts] = useState<Record<string, Draft & { sentAs?: string }>>({});

  const target = Object.hasOwn(targets, open) ? targets[open] : undefined;
  const draftKey =
    open +
    '@' +
    (target
      ? JSON.stringify([target.type, target.target.id, target.intent, target.seed])
      : 'comment');
  const draft: Draft = drafts[draftKey] ?? {
    text: target?.seed ?? '',
    mode:
      target?.mode ??
      post?.comments.find((c) => c.kind === 'report' && c.runId === post.runId)?.mode ??
      post?.mode ??
      'analysis',
  };
  function updateDraft(change: Partial<Draft>) {
    setDrafts((old) => ({
      ...old,
      [draftKey]: { ...(old[draftKey] ?? draft), ...change, sentAs: undefined },
    }));
  }
  function choose(next?: Composer) {
    setTargets((prev) => ({ ...prev, [open]: next }));
  }
  function forget(id: string) {
    setDrafts((old) =>
      Object.fromEntries(Object.entries(old).filter(([key]) => !key.startsWith(id + '@'))),
    );
    const derived = 'separate@' + id + '@';
    setForms((old) =>
      Object.fromEntries(Object.entries(old).filter(([key]) => !key.startsWith(derived))),
    );
    setWriting((old) => (old?.startsWith(derived) ? undefined : old));
    setTargets((old) => {
      const next = { ...old };
      delete next[id];
      return next;
    });
  }
  function compose() {
    const selected =
      !view.panel && open ? (post ?? list.data?.items.find((item) => item.id === open)) : undefined;
    const { projectId } = taskContext(project, board, selected);
    const initial = newDiscussion(choices, projectId, board, domain);
    if (initial.discussion) initial.discussion.recovery = { boardId: board || undefined };
    const scope = editorSlot(initial)!;
    if (!forms[scope]) {
      setForms((prev) => writeDraft(prev, scope, initial));
    }
    menu(false);
    setWriting(scope);
  }
  function composeExample(p: Project, withoutFiles?: boolean) {
    const initial = analysisExample(p, withoutFiles);
    if (!initial) return;
    // Keep the guided example independent from unfinished channel drafts.
    const scope = JSON.stringify(['first-analysis', p.id, initial.boardId]);
    if (!forms[scope]) setForms((prev) => writeDraft(prev, scope, initial));
    setWriting(scope);
  }
  function openSeparate(answer: Comment) {
    if (!post || !answer.director || answer.postId !== post.id) return;
    const initial = newDiscussion(choices, post.projectId);
    if (initial.projectId !== post.projectId || !initial.discussion) {
      notify(tr('desk.checkTheProjectAndChannelForThisDiscussion'));
      return;
    }
    // Keep this draft apart from unrelated drafts and leave the
    // project-wide planning step free to suggest a different channel.
    const scope = 'separate@' + post.id + '@' + answer.id;
    if (!forms[scope]) {
      initial.discussion.input = answer.body;
      setForms((prev) => writeDraft(prev, scope, initial));
    }
    setWriting(scope);
  }
  function editForm(next: TaskEditor) {
    if (!writing) return;
    const destination = editorSlot(next) ?? writing;
    setForms((prev) =>
      destination !== writing && prev[destination] ? prev : writeDraft(prev, destination, next),
    );
    if (destination !== writing) setWriting(destination);
  }
  function markComment(key: string) {
    // A single draft can become a note or a new round. Clear only the submitted draft.
    setDrafts((prev) => ({ ...prev, [draftKey]: { ...draft, sentAs: key } }));
  }
  function clearComment(requestKey: string, postId: string) {
    setDrafts((prev) => {
      const key = Object.keys(prev).find((id) => prev[id].sentAs === requestKey);
      if (!key) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setTargets((prev) => ({ ...prev, [postId]: undefined }));
  }
  function markTask(key: string) {
    if (writing && form) setForms((prev) => writeDraft(prev, writing, form, key));
  }
  function closeTask() {
    setWriting(undefined);
  }
  function clearTask(key: string) {
    closeTask();
    setForms((prev) => clearSubmitted(prev, key));
  }
  return {
    writing,
    form,
    editForm,
    closeTask,
    compose,
    composeExample,
    openSeparate,
    draft,
    target,
    choose,
    updateDraft,
    forget,
    markComment,
    clearComment,
    markTask,
    clearTask,
  };
}
