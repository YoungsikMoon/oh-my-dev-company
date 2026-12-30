import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scenario } from '../apps/server/scenario.ts';
import type { Comment, PostDetail, Run } from '../packages/contracts/index.ts';
import {
  answerText,
  atChatEnd,
  canFollow,
  sendWithEnter,
  timeline,
} from '../apps/web/src/chatTimeline.ts';
import {
  blocks,
  spans,
  previewText,
  quotePreview,
  replyPreview,
  reportParagraphs,
} from '../apps/web/src/chatMarkdown.ts';

test('첨부 준비 중 뒤늦은 스크롤 이벤트는 최신 위치를 유지하고 사용자가 올라가면 해제한다', () => {
  const end = { bottom: true, top: 480 };
  const editorGrew = { scrollHeight: 880, clientHeight: 220, scrollTop: 480 };
  assert.equal(atChatEnd(editorGrew, end), true);
  assert.equal(atChatEnd({ ...editorGrew, scrollHeight: 1200 }, end), true);
  assert.equal(atChatEnd({ ...editorGrew, scrollTop: 420 }, end), false);
  assert.equal(atChatEnd(editorGrew, { bottom: false, top: 450 }), false);
  assert.equal(atChatEnd(editorGrew), false);
  assert.equal(atChatEnd({ ...editorGrew, scrollTop: 650 }), true);
});

test('답글에서 제목 기호와 인라인 서식을 걷어 내고 첫 내용과 취소 표시는 보존한다', () => {
  assert.equal(
    quotePreview('\n---\n## **검증 결과** · `src/app.ts`\n확인했습니다.'),
    '검증 결과 · src/app.ts',
  );
  assert.equal(quotePreview('> ~~기존 계획~~ 변경 안내'), '~~기존 계획~~ 변경 안내');
  assert.equal(quotePreview(''), '');
});

test('긴 AI 답변은 문단이나 문장에서 접고 코드와 짧은 답변은 그대로 보존한다', () => {
  const lead =
    '**검토 결과** — 결제 취소 주문을 제외했습니다. 중복 신청을 막았습니다. 회귀 검사와 기존 동작을 확인했습니다.';
  assert.equal(replyPreview(lead), lead);
  const long = lead + '\n\n## 근거\n' + '추가 근거입니다. '.repeat(80);
  assert.equal(replyPreview(long), lead);
  const plain = '두 가지 조건을 모두 확인했습니다. '.repeat(40);
  const preview = replyPreview(plain);
  assert.ok(plain.startsWith(preview) && preview.endsWith('습니다.') && preview.length < 520);
  const code = '  ~~~txt\n' + '행'.repeat(100) + '\n\n' + '하나입니다. '.repeat(60) + '\n~~~';
  assert.equal(replyPreview(code), code);
  const rich = reportParagraphs('**결론** — ' + plain.trim());
  assert.equal(rich[0], '**결론** — 두 가지 조건을 모두 확인했습니다.');
  assert.equal(rich.join(' '), '**결론** — ' + plain.trim());
});

test('긴 한국어 보고 문단은 문장 경계에서만 나누며 숫자와 파일명, 인라인 서식을 보존한다', () => {
  const prose = '사용량이 19.2% 줄었습니다. v1.2.3의 src/sample.ts 파일에서 결과를 확인했습니다. '
    .repeat(3)
    .trim();
  const parts = reportParagraphs(prose);
  assert.ok(parts.length > 1);
  assert.equal(parts[0], '사용량이 19.2% 줄었습니다.');
  assert.ok(parts.every((part) => part.endsWith('다.')));
  assert.equal(parts.join(' '), prose);
  for (const text of ['**' + prose + '**', '\x60' + prose + '\x60', '[자료](a.md) ' + prose])
    assert.deepEqual(reportParagraphs(text), [text]);
});

const date = (n: number) => new Date(n * 1000).toISOString();
function fixture() {
  const title = '주문 목록',
    instruction = '조건을 유지해 주세요.';
  const { events, evidence } = scenario({
    title,
    instruction,
    round: 1,
    mode: 'development',
    sample: true,
  });
  const run: Run = {
    id: 'r1',
    postId: 'b1',
    projectId: 'p1',
    round: 1,
    title,
    instruction,
    status: 'succeeded',
    seq: events.length,
    createdAt: date(0),
    events: events.map((e) => ({ ...e, createdAt: date(e.seq) })),
    evidence,
  };
  const report: Comment = {
    id: 'c1',
    postId: 'b1',
    runId: 'r1',
    round: 1,
    mode: 'development',
    parentId: null,
    body: '최종 보고',
    kind: 'report',
    createdAt: date(17),
    read: false,
  };
  const post: PostDetail = {
    id: 'b1',
    title,
    instruction,
    mode: 'development',
    projectId: 'p1',
    boardId: 'board',
    workflow: 'general',
    criteria: '',
    restrictions: '',
    number: 1,
    version: 3,
    round: 1,
    runId: 'r1',
    status: 'succeeded',
    createdAt: date(0),
    updatedAt: date(17),
    comments: [report],
    commentCount: 1,
    unread: true,
    preview: '',
    previewAt: date(17),
    assignees: [],
    reviewing: false,
    reworking: false,
    waitingForAnswer: false,
    approvalPending: false,
  };
  return { run, post, report };
}

test('채팅은 해당 회차의 확인된 결과와 대화만 순서대로 보여 주고 그래프 노드를 보존한다', () => {
  const { run, post } = fixture();
  const rows = timeline(post, [run]);
  assert.equal(rows[0].body, post.instruction);
  assert.equal(rows.at(-1)?.kind, 'report');
  assert.equal(rows.filter((r) => r.kind === 'report').length, 1);
  assert.equal(rows.find((r) => r.progress?.state === 'changes_requested')?.progress?.task.id, 'Q');
  assert.ok(rows.some((r) => r.progress?.task.id === 'D2'));
  const early = timeline(post, [{ ...run, seq: 3 }]);
  assert.deepEqual(
    early.map((r) => r.kind),
    ['instruction', 'report'],
  );
  const other = timeline(post, [
    { ...run, postId: 'different' },
    { ...run, projectId: 'different' },
    { ...run, round: 2 },
  ]);
  assert.deepEqual(other, early);
});

test('질문과 답변에는 공개된 요약만, 대표의 답변 초안에는 편집 가능한 인용과 기존 글이 남는다', () => {
  const { run, post } = fixture();
  const q = run.events.find((e) => e.message)!;
  q.message = { from: 'D', to: 'U', kind: 'question', text: '검색 조건도 보존할까요?\n내부 참고' };
  run.settings = {
    boardId: 'board',
    boardName: '업무',
    workflow: 'general',
    collaboration: '',
    criteria: '',
    restrictions: '',
    members: [],
    live: { version: 1, turns: 6, stamp: 'fixture' },
  };
  run.events.push({
    seq: ++run.seq,
    kind: 'message.sent',
    status: 'running',
    createdAt: date(8),
    message: { from: 'U', to: 'D', kind: 'answer', text: '네, 보존하세요.\n원본 배정 내역' },
  });
  const rows = timeline(post, [run]);
  const question = rows.find((r) => r.progress?.delivery === 'question')!;
  assert.equal(question.body, '검색 조건도 보존할까요?');
  const answer = rows.find((r) => r.progress?.delivery === 'answer')!;
  assert.equal(answer.body, '네, 보존하세요.');
  const draft = answerText(question, '기존 초안');
  assert.equal(draft, '> 1차 질문 · 검색 조건도 보존할까요?\n\n기존 초안');
  assert.equal(answerText(question, draft), draft);
  assert.equal(answerText(answer, draft), draft);
});

test('원본 반영은 실개발 보고의 저장된 반영 시각이 있을 때만 표시한다', () => {
  const { post, report } = fixture();
  report.appliedAt = date(20);
  assert.equal(
    timeline(post, []).some((r) => r.kind === 'applied'),
    false,
  );
  report.actual = 1;
  assert.equal(timeline(post, []).at(-1)?.createdAt, date(20));
  report.mode = 'analysis';
  assert.equal(
    timeline(post, []).some((r) => r.kind === 'applied'),
    false,
  );
});

test('최신 종료 보고와 버전이 일치할 때만 추가 지시를 허용한다', () => {
  const { post, report } = fixture();
  assert.equal(canFollow(post, report, 3), true);
  assert.equal(canFollow(post, report, 2), false);
  assert.equal(canFollow(post, { ...report, kind: 'note' }, 3), false);
  assert.equal(canFollow({ ...post, status: 'running' }, report, 3), false);
  assert.equal(canFollow({ ...post, runId: 'r2', round: 2 }, report, 3), false);
  assert.equal(canFollow({ ...post, comments: [] }, report, 3), false);
});

test('한글 조합, Shift+Enter, 키 자동 반복은 전송하지 않는다', () => {
  const e = { key: 'Enter', shiftKey: false, repeat: false, isComposing: false, keyCode: 13 };
  assert.ok(sendWithEnter(e));
  for (const value of [
    { isComposing: true },
    { keyCode: 229 },
    { repeat: true },
    { shiftKey: true },
    { key: 'a' },
  ])
    assert.equal(sendWithEnter({ ...e, ...value }), false);
});

test('마크다운은 코드 원문과 표를 보존하고 외부 링크와 HTML은 텍스트로만 처리한다', () => {
  const text = '<b>제목</b> ![이미지](https://example.invalid/i) [링크](file:///example)';
  assert.deepEqual(spans(text), [{ kind: 'text', text }]);
  const b = blocks(
    '# 제목\n\n- 항목\n\n```ts\r\nconst t = "**원문**";\r\n```\r\n| A | B |\n| --- | --- |\n| 1 | 2 |',
  );
  assert.deepEqual(
    b.map((x) => x.kind),
    ['heading', 'list', 'code', 'table'],
  );
  assert.deepEqual(b[2], { kind: 'code', lang: 'ts', text: 'const t = "**원문**";' });
  assert.equal(previewText('짧은 글'), '짧은 글');
  assert.ok(previewText('내용\n'.repeat(40)).endsWith('…'));
  assert.equal(previewText('가'.repeat(820)).length, 721);
  const long = '가'.repeat(660) + '입니다. ' + '나'.repeat(100);
  assert.equal(previewText(long, true), '가'.repeat(660) + '입니다. …');
  assert.equal(previewText(long).length, 721);
});
