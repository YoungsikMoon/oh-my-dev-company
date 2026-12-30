import assert from 'node:assert/strict';
import test from 'node:test';
import type { Project } from '../packages/contracts/index.ts';
import type { TaskPlanResult } from '../packages/contracts/taskPlan.ts';
import {
  acceptPlan,
  demoPlan,
  newDiscussion,
  practiceProject,
  planCapacity,
  planMessages,
  promptText,
  readPlanStream,
  resumeDiscussion,
} from '../apps/web/src/taskPlanning.ts';

const board = {
  id: 'dev',
  name: '기능 개발',
  active: true,
  archived: false,
  projectId: 'a',
  domainId: 'survey',
  workflow: 'development',
};
const project = {
  id: 'a',
  name: '예시',
  archived: false,
  domains: [{ id: 'survey', projectId: 'a', archived: false }],
  boards: [board, { ...board, id: 'other', domainId: null }],
} as unknown as Project;
const request = '설문 응답을 엑셀로 내려받고 싶어요.';
const answer: TaskPlanResult = {
  kind: 'question',
  text: '범위를 알려주세요.',
  options: ['현재 페이지', '검색 결과 전체'],
};
const draft: TaskPlanResult = {
  kind: 'draft',
  text: '검색 조건을 반영했습니다.',
  options: [],
  draft: {
    boardId: 'dev',
    title: '설문 엑셀 내보내기',
    instruction: '필터를 반영해 엑셀을 생성하세요.',
    mode: 'development',
    workflow: 'development',
    criteria: '전체 건수를 비교합니다.',
    restrictions: '원본 반영 금지',
  },
};
test('업무 의논에서 미리 본 자료는 해당 메시지에만 남고 이후 의논과 지시 본문에 섞이지 않는다', () => {
  const form = newDiscussion([project], 'a', 'dev');
  const attachments = {
    images: ['sample-frame'],
    files: [{ name: '회의.txt', text: '첨부 본문' }],
  };
  form.discussion!.attachments = attachments;
  const messages = planMessages(form.discussion!, request);
  const first = acceptPlan(form, project, messages, answer);
  assert.equal(first.discussion?.attachments, undefined);
  assert.deepEqual(first.discussion?.history, { 0: attachments });
  const next = planMessages(first.discussion!, '초안으로 작성해 주세요.');
  assert.doesNotMatch(JSON.stringify(next), /sample-frame|첨부 본문|회의/);
  const review = acceptPlan(first, project, next, draft);
  assert.doesNotMatch(promptText(review), /sample-frame|첨부 본문|회의/);
  assert.deepEqual(resumeDiscussion(review).discussion?.history, { 0: attachments });
});
const frame = (r: unknown) => JSON.stringify(r) + '\n';
const headers = { 'Content-Type': 'application/x-ndjson; charset=utf-8' };
test('첫 실행 연습은 실제 프로젝트 없이 예시 도메인과 채널에서만 의논하고 초안을 검토한다', () => {
  const sample = practiceProject();
  const form = newDiscussion([sample]);
  assert.equal(sample.folder, null);
  assert.equal(sample.domains?.[0].share, false);
  assert.equal(sample.domains?.[0].id, sample.boards[0].domainId);
  const messages = planMessages(form.discussion!, request);
  const options = { projectVersion: sample.version, version: 0, messages };
  const reply = demoPlan({ ...options, purpose: 'discuss' }, sample.boards);
  assert.equal(reply.kind, 'question');
  const proposal = demoPlan({ ...options, purpose: 'draft' }, sample.boards);
  const preview = acceptPlan(form, sample, messages, proposal);
  assert.equal(preview.discussion!.view, 'draft');
  assert.equal(preview.boardId, sample.boards[0].id);
  assert.equal(preview.mode, 'analysis');
  assert.equal(sample.total, 0);
});
test('첫 요청으로 검토할 초안을 만들 수 있고 기술이사가 질문하면 실행 단계로 넘어가지 않는다', () => {
  const form = newDiscussion([project], 'a', undefined, 'survey');
  const messages = planMessages(form.discussion!, request);
  const review = acceptPlan(form, project, messages, draft);
  assert.equal(review.discussion?.view, 'draft');
  assert.equal(review.discussion?.messages.length, 2);
  assert.equal(review.restrictions, draft.draft!.restrictions);
  assert.equal(review.boardId, 'dev');
  const clarify = acceptPlan(form, project, messages, answer);
  assert.equal(clarify.discussion?.view, undefined);
  assert.equal(clarify.discussion?.hasDraft, false);
  assert.deepEqual(clarify.discussion?.options, answer.options);
});
test('대화 한도를 넘기기 전에 안내하고, 명시적으로 정한 범위만 전송해도 원래 대화와 수정된 초안을 복원한다', () => {
  const form = newDiscussion([project], 'a', undefined, 'survey');
  const earlier = Array.from({ length: 21 }, (_, i) => [
    { role: 'user' as const, text: i ? '중간 답변 ' + i : request },
    { role: 'director' as const, text: '중간 안내 ' + i },
  ]).flat();
  const review = acceptPlan(
    form,
    project,
    [...earlier, { role: 'user', text: '초안으로 정리해 주세요.' }],
    draft,
  );
  const d = resumeDiscussion({ ...review, instruction: '필터를 유지해 주세요.' }).discussion!;
  d.messages.push(...earlier.slice(-4));
  d.hasDraft = false;
  const near = planCapacity(d);
  assert.equal(near.count, 48);
  assert.equal(near.near, true);
  assert.equal(near.full, false);
  d.input = '건수도 검증해 주세요.';
  const over = planCapacity(d);
  assert.equal(over.full, true);
  assert.throws(() => planMessages(d, d.input), /길어졌습니다/);
  assert.equal(over.shorten?.from, 43);
  const shorter = { ...d, contextFrom: over.shorten!.from };
  const sent = planMessages(shorter, d.input);
  assert.equal(sent[0].text, request);
  assert.match(sent[1].text, /필터를 유지해 주세요/);
  assert.match(sent[1].text, /원본 반영 금지/);
  assert.deepEqual(sent.slice(2, -1), d.messages.slice(-4));
  assert.equal(sent.at(-1)?.text, d.input);
  assert.equal(sent.length, 7);
  const next = acceptPlan({ ...review, discussion: shorter }, project, sent, answer).discussion!;
  assert.deepEqual(next.messages.slice(0, 48), d.messages);
  assert.equal(next.messages.length, 50);
  assert.equal(planCapacity(next).count, 8);
  assert.equal(planCapacity({ ...next, contextFrom: undefined }).count, 50);
  assert.equal(next.domainId, d.domainId);
});
test('초안 없이 글자 수 한도를 넘긴 대화도 처음 요청과 최근 메시지로 이어간다', () => {
  const d = newDiscussion([project], 'a').discussion!;
  d.messages = Array.from({ length: 7 }, () => [
    { role: 'user' as const, text: '질'.repeat(3000) },
    { role: 'director' as const, text: '응'.repeat(2000) },
  ]).flat();
  const capacity = planCapacity(d);
  assert.equal(capacity.chars, 35000);
  assert.equal(capacity.full, true);
  assert.equal(capacity.shorten?.from, 10);
  const trimmed = { ...d, contextFrom: capacity.shorten!.from };
  assert.equal(planCapacity(trimmed).chars, 13000);
  assert.equal(planMessages(trimmed, '계속 진행해 주세요.').length, 6);
  assert.equal(d.messages.length, 14);
});
test('지시 내용만으로 의논하고, 답변과 사용자가 편집한 초안을 다음 요청에 포함한다', () => {
  const start = newDiscussion([project], 'a', 'dev');
  assert.equal(start.discussion!.domainId, 'survey');
  assert.equal(start.discussion!.boardId, undefined);
  const messages = planMessages(start.discussion!, request);
  const first = acceptPlan(start, project, messages, answer);
  assert.equal(first.discussion!.view, undefined);
  assert.equal(first.title, '');
  assert.deepEqual(first.discussion!.options, answer.options);
  const next = planMessages(first.discussion!, '검색 결과 전체');
  assert.deepEqual(
    next.map((m) => m.role),
    ['user', 'director', 'user'],
  );
  const review = acceptPlan(first, project, next, draft);
  assert.equal(review.discussion!.view, 'draft');
  assert.equal(review.title, draft.draft!.title);
  assert.equal(review.boardId, 'dev');
  assert.equal(review.mode, 'development');
  const edited = resumeDiscussion({ ...review, instruction: '선택한 행만 저장' });
  const again = resumeDiscussion({
    ...edited,
    discussion: { ...edited.discussion!, view: 'draft' },
  });
  assert.equal(again.discussion!.messages.length, 4);
  assert.match(again.discussion!.messages.at(-1)!.text, /선택한 행만 저장/);
  assert.match(promptText(edited), /원본 반영 금지/);
  assert.doesNotMatch(promptText(edited), /범위를 알려주세요/);
});
test('다른 도메인이나 닫힌 채널로 초안을 임의 등록하지 않는다', () => {
  const form = newDiscussion([project], 'a', undefined, 'survey');
  const messages = planMessages(form.discussion!, request);
  for (const boardId of ['other', 'removed']) {
    assert.throws(() =>
      acceptPlan(form, project, messages, { ...draft, draft: { ...draft.draft!, boardId } }),
    );
  }
  assert.throws(() => planMessages(form.discussion!, ' '));
  assert.throws(() => planMessages(form.discussion!, '가'.repeat(3001)));
  assert.throws(() => acceptPlan(form, { ...project, archived: true }, messages, draft));
});
test('한글 바이트와 여러 줄이 섞여도 최종 결과 전부터 진행 상황과 답변을 전달한다', async () => {
  const encoder = new TextEncoder();
  const parts = encoder.encode(
    frame({ type: 'status', text: '연결 중' }) + frame({ type: 'delta', text: '첫째 줄\n다음 줄' }),
  );
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const response = new Response(
    new ReadableStream<Uint8Array>({
      start(c) {
        stream = c;
      },
    }),
    { headers },
  );
  const events: string[] = [];
  const pending = readPlanStream(response, (e) => events.push(e.text));
  for (const b of parts) stream.enqueue(Uint8Array.of(b));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(events, ['연결 중', '첫째 줄\n다음 줄']);
  stream.enqueue(encoder.encode(frame({ type: 'result', value: draft })));
  stream.close();
  assert.deepEqual(await pending, draft);
});
test('중간에 끊긴 스트림이나 잘못된 초안은 실행 가능한 결과로 전달하지 않는다', async () => {
  const final = frame({ type: 'result', value: draft });
  for (const s of [
    '',
    frame({ type: 'delta', text: '진행 중' }),
    final.trim(),
    final + final,
    frame({ type: 'reasoning', text: 'private' }) + final,
    frame({ type: 'result', value: { ...draft, draft: { ...draft.draft!, mode: 'write' } } }),
    frame({ type: 'result', value: { ...draft, draft: null } }),
  ]) {
    await assert.rejects(readPlanStream(new Response(s, { headers }), () => {}));
  }
  await assert.rejects(
    readPlanStream(
      new Response(frame({ type: 'error', message: '로그인이 필요합니다.' }), { headers }),
      () => {},
    ),
    /로그인/,
  );
});
