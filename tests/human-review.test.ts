import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkTotals, fileLabel, parseReviewDiff } from '../apps/web/src/reviewDiff.ts';
import { taskProgress, taskTitle, type TaskView } from '../apps/web/src/graphLayout.ts';
import { githubStatus, recordedCommitUrl } from '../apps/web/src/githubStatus.ts';
import type { TargetResult } from '../apps/web/src/GitHubRun.tsx';
import { setPreferences, t } from '../apps/web/src/i18n.ts';

test('이동은 검토한 두 경로가 모두 있을 때만 하나로 묶고 두 원문의 줄을 보존한다', () => {
  const src = 'lib/기존.ts';
  const dst = 'src/새 파일.ts';
  const digest = 'a'.repeat(40);
  const zero = '0'.repeat(40);
  const patch = [
    'diff --git a/' + src + ' b/' + src,
    'deleted file mode 100644',
    'index ' + digest + '..' + zero,
    '--- a/' + src,
    '+++ /dev/null',
    '@@ -1,2 +0,0 @@',
    '-old',
    '-value',
    'diff --git a/' + dst + ' b/' + dst,
    'new file mode 100644',
    'index ' + zero + '..' + digest,
    '--- /dev/null',
    '+++ b/' + dst,
    '@@ -0,0 +1 @@',
    '+new',
    '',
  ].join('\n');
  assert.equal(parseReviewDiff(patch)?.files.length, 2);
  assert.equal(parseReviewDiff(patch, [{ from: src, to: 'other.ts' }])?.files.length, 2);
  const moved = parseReviewDiff(patch, [{ from: src, to: dst }]);
  assert.ok(moved);
  assert.equal(moved.files.length, 1);
  const [file] = moved.files;
  assert.equal(file.path, dst);
  assert.equal(file.movedFrom, src);
  assert.deepEqual([file.added, file.removed, moved.added, moved.removed], [1, 2, 1, 2]);
  assert.deepEqual(
    file.hunks.flatMap((h) => h.lines.map((l) => l.text)),
    ['-old', '-value', '+new'],
  );
  assert.equal(parseReviewDiff(patch.trimEnd(), [{ from: src, to: dst }]), null);
});

test('기록된 검사 상태를 우선하며 누락된 비교와 이전 실패를 구분한다', () => {
  assert.deepEqual(
    checkTotals(
      ['Passed · compiler', '통과 · 실행', '실패 · 이전 상태'],
      ['failed', 'unverified', 'passed'],
    ),
    { failed: 1, partial: 1, passed: 1 },
  );
  assert.deepEqual(
    checkTotals([
      'Passed · a (failed before the change)',
      'Failed · b',
      'Below target · c',
      'Passed · d (syntax error before the change prevented comparison)',
      '미확인 · e',
    ]),
    { passed: 1, failed: 2, partial: 2 },
  );
  assert.deepEqual(checkTotals([]), { failed: 0, partial: 0, passed: 0 });
});

test('파일명은 보존하고 역할은 알려진 형식만 표시한다', () => {
  const folder = 'a/'.repeat(150) + '메일';
  assert.deepEqual(fileLabel(folder + '/send.ts'), { name: 'send.ts', folder, role: '' });
  assert.equal(fileLabel('tests/mail.test.ts').role, t('delivery.testFile'));
  assert.equal(fileLabel('test.ts.bak').role, '');
  assert.equal(fileLabel('mail.css').role, t('delivery.styleFile'));
});

test('보고 대기와 대표 승인을 구별하고 과거 단계에서 현재 진행을 추정하지 않는다', () => {
  const node = {
    id: 'D',
    role: 'dev',
    messages: [],
    files: ['input.ts'],
    state: 'running',
  } as unknown as TaskView;
  for (const display of ['en', 'ko'] as const) {
    try {
      setPreferences({ display, ai: 'auto' });
      const legacy = { ...node, title: '격리 개발 및 테스트' };
      assert.equal(
        taskTitle(legacy),
        display === 'en' ? 'Develop and test in isolation' : '격리 개발 및 테스트',
      );
      assert.equal(legacy.title, '격리 개발 및 테스트');
      assert.equal(
        taskTitle({ ...node, title: '격리 개발 및 테스트 · 메일' }),
        '격리 개발 및 테스트 · 메일',
      );
      assert.equal(taskProgress(node), t('workflow.workingOnChanges'));
      assert.equal(taskProgress({ ...node, state: 'waiting', id: 'F' }), '');
      assert.equal(taskProgress({ ...node, state: 'approval' }), t('workflow.waitingForOwner'));
      assert.equal(taskProgress({ ...node, state: 'recorded' }), '');
      assert.equal(
        taskProgress({ ...node, state: 'running', reworkOf: 'D' }),
        t('workflow.revisingWork'),
      );
      assert.equal(taskProgress({ ...node, state: 'waiting' }), t('workflow.waitingForTeam'));
      assert.equal(taskProgress({ ...node, state: 'failed' }), '');
    } finally {
      setPreferences({ display: 'ko', ai: 'display' });
    }
  }
});

test('GitHub 반영 여부와 모든 대상의 검사 통과 여부를 별도로 확인한다', () => {
  const ok = { status: 'succeeded' } as TargetResult;
  const failed = { status: 'failed', commitUrl: 'recorded', detail: 'Passed' } as TargetResult;
  const mixed = { status: 'succeeded' as const, results: [ok, failed], stages: [] };
  assert.ok(githubStatus(mixed).includes(t('delivery.remoteFailed')));
  assert.ok(githubStatus(mixed).includes('1/2'));
  const unverified = githubStatus({
    ...mixed,
    status: 'incomplete',
    results: [ok, { ...failed, status: 'incomplete', issue: 'timeout' }],
  });
  assert.ok(unverified.includes(t('delivery.partialSuccess')));
  assert.ok(unverified.includes(t('delivery.remoteIncomplete')));
  assert.ok(!unverified.includes(t('delivery.remoteFailed')));
  assert.ok(!unverified.includes(t('delivery.remotePassed')));
  assert.ok(
    githubStatus({ ...mixed, status: 'unknown' }).includes(
      t('workflow.githubDeliveryIsUncertainAvoidDuplicatePushes'),
    ),
  );
  assert.ok(githubStatus({ ...mixed, results: [ok] }).includes(t('delivery.remotePassed')));
  assert.ok(!githubStatus({ ...mixed, results: [] }).includes(t('delivery.remotePassed')));
});

test('저장소와 커밋이 모두 일치하는 GitHub 기록만 연결한다', () => {
  const target = { repo: 'org/mail' };
  const commit = 'a'.repeat(40);
  const commitUrl = 'https://github.com/org/mail/commit/' + commit;
  assert.equal(recordedCommitUrl({ target, commitUrl }, commit), commitUrl);
  assert.equal(recordedCommitUrl({ target }, commit), undefined);
  assert.equal(recordedCommitUrl({ target, commitUrl }), undefined);
  assert.equal(recordedCommitUrl({ target, commitUrl }, 'b'.repeat(40)), undefined);
  assert.equal(recordedCommitUrl({ target: { repo: 'other/mail' }, commitUrl }, commit), undefined);
  assert.equal(
    recordedCommitUrl({ target, commitUrl: commitUrl + '?redirect=other' }, commit),
    undefined,
  );
});
