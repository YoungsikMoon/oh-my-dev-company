import type { ReportBrief, ReportExplanation } from '../../packages/contracts/reportBrief.ts';
import { privateText } from '../../packages/contracts/sourceNames.ts';
import { cleanMessage } from './analysisPolicy.ts';
import type { Submission } from './autoTeam.ts';
import { checkStatus, checkText } from './checkStatus.ts';
import type { Development } from './development.ts';
import { runText as tr } from './responseLanguage.ts';

const line = { type: 'string' };
const list = { type: 'array', items: line };
const properties = {
  conclusion: line,
  changes: list,
  impact: line,
  problem: line,
  solution: line,
  risks: list,
  unverified: list,
  next: line,
} satisfies Record<keyof ReportExplanation, unknown>;

export const explanationSchema = {
  type: 'object',
  additionalProperties: false,
  required: Object.keys(properties),
  properties,
};

// Older providers may return just a summary. Drop malformed commentary locally
// instead of asking for another turn, and never merge model keys into a report.
export function readExplanation(value: unknown): ReportExplanation | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const item = value as Record<string, unknown>;
  const used = new Set<string>();
  function sentence(raw: unknown) {
    if (typeof raw !== 'string' || raw.length > 240 || privateText(raw)) return '';
    const text = cleanMessage(raw).replace(/\s+/g, ' ');
    if (used.has(text)) return '';
    used.add(text);
    return text;
  }
  const lines = (raw: unknown) =>
    Array.isArray(raw) ? raw.slice(0, 5).map(sentence).filter(Boolean) : [];
  return {
    conclusion: sentence(item.conclusion),
    risks: lines(item.risks),
    unverified: lines(item.unverified),
    next: sentence(item.next),
    impact: sentence(item.impact),
    problem: sentence(item.problem),
    solution: sentence(item.solution),
    changes: lines(item.changes),
  };
}

export function reportBrief(
  findings: Submission,
  review: Submission,
  dev: Pick<Development, 'checks' | 'timings' | 'passed'> | undefined,
  scope: { noFiles: boolean; omitted: boolean; qaManifest: number },
): ReportBrief {
  const checks = (dev?.checks ?? []).map((text) => ({ status: checkStatus(text), text }));
  const failed = checks.some((c) => c.status === 'failed');
  const skipped = review === findings;
  const passed = !skipped && review.status === 'done' && !failed && (!dev || dev.passed);
  // Rework can replace a candidate entirely. Only use the last review and
  // measurements of the current working copy, never a previous success.
  const explanation = !skipped && !failed ? review.brief : undefined;
  const conclusion = passed
    ? explanation?.conclusion || findings.summary
    : failed
      ? tr(
          '검사에서 문제가 발견돼 원본에 반영할 수 없습니다.',
          'A check failed. The changes cannot be applied to the original.',
        )
      : skipped
        ? tr(
            '검사를 마치지 못해 독립 검토를 보류했습니다.',
            'Independent review is on hold because checks were incomplete.',
          )
        : tr('검토 결과 보완이 필요합니다.', 'The review found work still to do.');
  const unverified = new Set(explanation?.unverified);
  for (const check of checks)
    if (check.status === 'unverified') unverified.add(checkText(check.text));
  if (!dev && !scope.noFiles)
    unverified.add(
      tr(
        '공유된 파일만 검토했습니다. 프로그램을 실행해 확인하지 않았습니다.',
        'Only the shared files were reviewed. The program was not run.',
      ),
    );
  if (scope.omitted || (!skipped && scope.qaManifest))
    unverified.add(
      tr(
        '일부 자료나 도구가 제외됐습니다. 업무 흐름에서 범위를 확인하세요.',
        'Some material or tools were excluded. See the workflow for details.',
      ),
    );
  for (const check of review.goalReview?.checks ?? [])
    if (check.verdict === 'unknown') unverified.add(check.reason);
  const performance: ReportBrief['performance'] = [];
  if (dev)
    for (const [criterion, timing] of dev.timings) {
      if (timing.verdict !== 'unknown' && timing.medians && timing.runsPerBatch)
        performance.push({ criterion, ...timing.medians, runsPerBatch: timing.runsPerBatch });
    }
  return {
    conclusion,
    ...(!dev && passed && findings.summary !== conclusion && { deliverable: findings.summary }),
    changes: passed && dev ? (explanation?.changes ?? []) : [],
    impact: passed ? (explanation?.impact ?? '') : '',
    problem: explanation?.problem ?? '',
    solution: passed ? (explanation?.solution ?? '') : '',
    risks: explanation?.risks ?? [],
    unverified: [...unverified],
    next:
      skipped || failed
        ? tr(
            '검사 기록을 확인하고 보완을 요청하세요.',
            'Review the check records and request a fix.',
          )
        : review.goalReview?.next || explanation?.next || (!passed ? review.summary : ''),
    review: skipped ? 'skipped' : passed ? 'passed' : 'failed',
    approval: passed && dev ? 'pending' : 'none',
    checks,
    performance,
    references: [...new Set([...findings.references, ...review.references])],
  };
}

// Keep the plain-text channel useful for report search, CLI excerpts and older
// clients without making them parse the technical appendix to find a decision.
export function reportLines(brief: ReportBrief) {
  const section = (title: string, items: string[]) =>
    items.length ? ['', '### ' + title, ...items.map((item) => '- ' + item)] : [];
  return [
    brief.conclusion,
    ...(brief.impact ? [brief.impact] : []),
    ...section(tr('확인이 필요한 사항', 'Needs attention'), [...brief.risks, ...brief.unverified]),
    ...(brief.next ? [tr('다음 조치 · ', 'Next step · ') + brief.next] : []),
    ...(brief.problem ? ['', tr('문제 · ', 'Problem · ') + brief.problem] : []),
    ...(brief.solution ? [tr('해결 · ', 'Solution · ') + brief.solution] : []),
    ...section(tr('주요 변경 사항', 'Key changes'), brief.changes),
    ...(brief.deliverable ? ['', brief.deliverable] : []),
  ];
}
