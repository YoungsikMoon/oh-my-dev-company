import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QueryClient } from '@tanstack/react-query';
import type { PostDetail } from '../packages/contracts/index.ts';
import { deletionRequest, forgetTask, matchesDeletion } from '../apps/web/src/taskDeletion.ts';

const post = {
  id: 'task',
  number: 4,
  version: 7,
  round: 2,
  runId: 'latest',
  status: 'succeeded',
  approvalPending: true,
  comments: [
    { id: 'report1', runId: 'first' },
    { id: 'report2', runId: 'latest' },
  ],
} as PostDetail;

test('delete confirmation identifies the exact task and its latest conversation', () => {
  assert.deepEqual(deletionRequest(post), {
    expectedVersion: 7,
    expectedRound: 2,
    confirmNumber: 4,
    expectedLastCommentId: 'report2',
  });
  assert.equal(deletionRequest({ ...post, comments: [] }).expectedLastCommentId, null);
  assert.ok(matchesDeletion(post, { ...post }));
  assert.ok(!matchesDeletion(post, undefined));
  for (const change of [
    { id: 'other' },
    { version: 8 },
    { number: 5 },
    { round: 3 },
    { runId: 'new' },
    { approvalPending: false },
    { comments: post.comments.slice(0, 1) },
  ])
    assert.ok(!matchesDeletion(post, { ...post, ...change }));
  for (const status of ['running', 'cancelling', 'reconciling', 'unknown']) {
    const active = { ...post, status };
    assert.ok(!matchesDeletion(active, active));
  }
});

test('deletion clears all rounds and attachments from cached views, preserving other tasks on replay', () => {
  const client = new QueryClient();
  const other = { id: 'task2', runId: 'kept' };
  client.setQueryData(['post', post.id, '', ''], post);
  client.setQueryData(['post', post.id, 'project', 'board'], post);
  client.setQueryData(['chat-images', post.id, 'report2'], ['image']);
  client.setQueryData(['chat-files', post.id, 'report2'], {
    files: [{ name: 'draft.md', text: 'private' }],
  });
  client.setQueryData(['run', 'first'], { postId: post.id });
  client.setQueryData(['delivery', 'latest', 'project'], { postId: post.id });
  client.setQueryData(['run', 'earlier'], { postId: post.id });
  client.setQueryData(['post', other.id], other);
  client.setQueryData(['run', other.runId], { postId: other.id });
  client.setQueryData(['chat-images', other.id, 'c'], ['kept']);
  const lists = [
    ['list', 'all'],
    ['list', 'find', 'q'],
  ];
  for (const key of lists) client.setQueryData(key, { total: 2, items: [post, other] });
  assert.deepEqual(forgetTask(client, post.id), new Set(['first', 'latest', 'earlier']));
  assert.deepEqual(forgetTask(client, post.id), new Set());
  for (const key of lists) {
    assert.deepEqual(client.getQueryData(key), { total: 1, items: [other] });
    assert.ok(client.getQueryState(key)?.isInvalidated);
  }
  assert.deepEqual(
    client
      .getQueryCache()
      .getAll()
      .map((q) => q.queryKey),
    [['post', other.id], ['run', other.runId], ['chat-images', other.id, 'c'], ...lists],
  );
  client.clear();
});

test('an older list fetch cannot restore a deleted task in another window', async () => {
  const client = new QueryClient();
  const key = ['list', 'all'];
  const list = { total: 1, items: [post] };
  client.setQueryData(key, list);
  let cancelled = false;
  const pending = client.fetchQuery({
    queryKey: key,
    queryFn: async ({ signal }) => {
      signal.addEventListener('abort', () => {
        cancelled = true;
      });
      return list;
    },
  });
  assert.deepEqual(forgetTask(client, post.id), new Set(['latest']));
  await pending;
  assert.ok(cancelled);
  assert.deepEqual(client.getQueryData(key), { total: 0, items: [] });
  client.clear();
});
