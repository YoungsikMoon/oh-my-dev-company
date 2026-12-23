import { useState } from 'react';
import {
  automationCandidate,
  diagnoseSkill,
  skillLabels,
} from '../../../packages/contracts/skillAvailability.ts';
import {
  catalogSource,
  type AiGlobalSettings,
  type CatalogItem,
} from '../../../packages/contracts/ai.ts';
import { Editor } from './ManagementForms';
import { kinds, type CatalogScope, type Kind } from './catalogModel';
import {
  bulkRemovable,
  catalogUpdates,
  removeRecords,
  reviewSkill,
  visibleChanges,
  type ChangeRow,
  type Selection,
} from './catalogChangeModel';
import './catalogChanges.css';

const sections = {
  review: '변경 검토 필요',
  ambiguous: '같은 이름 · 출처 확인 필요',
  missing: '검색에서 찾지 못한 항목',
  retained: '업데이트 후 지정 유지',
};
const explanations = {
  review: '이전 지정이 새 항목으로 옮겨지지 않았습니다. 변경 사항과 출처를 확인하세요.',
  ambiguous:
    '이름은 같지만 출처가 다르거나 후보를 하나로 좁히지 못했습니다. 목록에서 출처를 확인하고 직접 선택하세요.',
  missing:
    '검색 범위와 검색 중 주의 사항을 확인하세요. 다시 검색해도 보이지 않으면 불필요한 지정만 정리할 수 있습니다.',
  retained: '업데이트된 항목에 기존 지정이 유지됐습니다. 별도로 저장할 필요가 없습니다.',
};
const label = (item: CatalogItem) => item.name + (item.version ? ' · ' + item.version : '');
function difference(row: ChangeRow) {
  const { before, after } = row;
  if (before?.kind !== 'skill' || !after) return '';
  if (before.digest && after.digest && before.digest !== after.digest) return '스킬 본문 변경';
  if (before.digest && before.digest === after.digest) return '스킬 본문 동일';
  return '본문 비교 정보 없음';
}
function Metadata({ title, item }: { title: string; item: CatalogItem }) {
  return (
    <div className="catalog-history-side">
      <small>{title}</small>
      <strong>{label(item)}</strong>
      <p>{item.description || '설명 없음'}</p>
      <p>출처 · {catalogSource(item)}</p>
      <p>활성 상태 · {item.enabled === undefined ? '미확인' : item.enabled ? '활성' : '비활성'}</p>
      <p>필요한 MCP · {item.dependencies?.join(', ') || '없음'}</p>
    </div>
  );
}

type Controls = {
  ctx: CatalogScope;
  change: (next: Selection) => void;
  scopeName: string;
};

function saveHint(ctx: CatalogScope) {
  const save = ctx.scope === 'system' ? '전역 설정 저장' : '프로젝트 AI 설정 저장';
  return '이 창을 닫은 뒤 설정 화면에서 ‘' + save + '’을 눌러야 적용됩니다.';
}

export function ReviewButton({ ctx, change, row, scopeName }: Controls & { row: ChangeRow }) {
  const [version, open] = useState<number>();
  const { before, after } = row;
  if (!before || !after) return null;
  const excludes = row.assignment === '사용 안 함';
  const diagnosis = after.kind === 'skill' ? diagnoseSkill(after) : undefined;
  const review = version === undefined ? undefined : reviewSkill(ctx, row);
  return (
    <>
      <button
        type="button"
        className="outline"
        aria-label={before.name + ' 변경 검토'}
        onClick={() => open(ctx.data.version)}
      >
        변경 검토
      </button>
      {review && (
        <Editor
          title="스킬 변경 검토"
          label={excludes ? '사용 안 함 유지' : '재허용'}
          width="md"
          close={() => open(undefined)}
          busy={false}
          stale={version !== ctx.data.version}
          disabled={!review.replacement}
          submit={async () => {
            if (!review.replacement || ctx.data.version !== version) return false;
            change(review.replacement);
            return true;
          }}
        >
          <p>
            <strong>
              {scopeName} · {row.assignment}
            </strong>{' '}
            · {difference(row)}
          </p>
          <div className="catalog-history-compare">
            <Metadata title="이전 지정" item={before} />
            <Metadata title="이번 검색" item={after} />
          </div>
          <p>스킬의 설명과 설정을 비교했습니다. 실제 지침은 위 출처의 SKILL.md에서 확인하세요.</p>
          {diagnosis?.status === 'limited' && !excludes && (
            <p className="ai-warn">
              <strong>{skillLabels[diagnosis.status]}</strong> · {diagnosis.reason}{' '}
              {diagnosis.action}{' '}
              {ctx.scope !== 'system' && automationCandidate(ctx.data, after)
                ? '이 프로젝트에서는 확장 자동 선택 후보로도 활용할 수 있습니다.'
                : '직원에게 직접 지정하거나 프로젝트에서 확장 자동 선택을 설정하면 후보가 됩니다.'}
            </p>
          )}
          {review.issue ? (
            <p className="ai-warn" role="alert">
              {review.issue}
            </p>
          ) : (
            <>
              <p>
                {excludes
                  ? '새 스킬도 이 직원의 자동 선택에서 제외합니다.'
                  : '이 범위에서 이전 스킬 대신 새 스킬을 같은 방식으로 지정합니다. 업무에서 선택된 스킬의 본문은 Codex에 전달됩니다.'}
              </p>
              {ctx.scope === 'project' && (
                <p>
                  직원별 ‘사용 안 함’은 유지됩니다. ‘항상 사용’은 직원 설정에서 다시 확인하세요.
                </p>
              )}
              <p className="ai-note">{saveHint(ctx)}</p>
            </>
          )}
        </Editor>
      )}
    </>
  );
}

function RecordName({ row, index }: { row: ChangeRow; index: number }) {
  const { before, after, kind, status } = row;
  let title = before ? label(before) : '이전 기록 ' + (index + 1);
  if (before && after && status !== 'ambiguous') {
    if (before.name !== after.name) title += ' → ' + label(after);
    else if (before.version !== after.version)
      title =
        before.name +
        ' · ' +
        (before.version || '버전 미표기') +
        ' → ' +
        (after.version || '버전 미표기');
    else if (!before.version) title += ' · 버전 미표기';
  }
  return (
    <div>
      <strong>{title}</strong>
      <small>
        {kind !== 'unknown' && kinds[kind].label + ' · '}
        {row.assignment}
        {after && difference(row) && ' · ' + difference(row)}
      </small>
      <details>
        <summary>출처와 식별자</summary>
        {before && <p>{catalogSource(before)}</p>}
        <code>{before?.id ?? row.id}</code>
        {after && (
          <>
            <p>{catalogSource(after)}</p>
            <code>{after.id}</code>
          </>
        )}
      </details>
    </div>
  );
}
const groupSize = 6;
function Group({
  rows,
  status,
  controls,
  legacy,
}: {
  rows: ChangeRow[];
  status: ChangeRow['status'];
  controls: Controls;
  legacy?: boolean;
}) {
  const [size, show] = useState(groupSize);
  const [removal, setRemoval] = useState<{
    version: number;
    records: ChangeRow[];
    bulk: boolean;
  }>();
  if (!rows.length) return null;
  const { ctx, change, scopeName } = controls;
  const available = bulkRemovable(rows);
  const remove = (records: ChangeRow[], bulk = false) =>
    setRemoval({ version: ctx.data.version, records, bulk });
  const heading = legacy ? '종류를 알 수 없는 이전 기록' : sections[status];
  return (
    <details className={'catalog-history ' + status} open={status === 'review' || undefined}>
      <summary>
        {heading} {rows.length}개
      </summary>
      <p>
        {legacy
          ? '이름과 종류가 저장되지 않아 어느 기능인지 알 수 없습니다. 다시 검색한 뒤 불필요한 지정만 정리하세요.'
          : explanations[status]}
      </p>
      {available.length > 0 && rows.length > 1 && (
        <div className="catalog-tool-line">
          <button type="button" className="outline" onClick={() => remove(available, true)}>
            미발견 기록 {available.length}개 정리
          </button>
          <small>‘항상 사용’과 ‘사용 안 함’은 한 건씩 확인하세요.</small>
        </div>
      )}
      {rows.slice(0, size).map((row, index) => (
        <div className="catalog-tool-line" key={row.before?.id ?? row.id}>
          <RecordName row={row} index={index} />
          {status === 'review' && row.kind === 'skill' && row.after?.kind === 'skill' && (
            <ReviewButton {...controls} row={row} />
          )}
          {status === 'review' && row.kind !== 'skill' && (
            <small>목록에서 새 항목을 직접 확인하세요.</small>
          )}
          {status !== 'retained' && (
            <button
              type="button"
              className="link"
              aria-label={(row.before?.name ?? '이전 기록 ' + (index + 1)) + ' 지정 해제'}
              onClick={() => remove([row])}
            >
              지정 해제
            </button>
          )}
        </div>
      ))}
      {rows.length > size && (
        <button type="button" className="link" onClick={() => show(size + groupSize)}>
          {Math.min(rows.length - size, groupSize)}개 더 보기
        </button>
      )}
      {removal && (
        <Editor
          title={removal.bulk ? '미발견 기록을 정리할까요?' : '이 지정을 해제할까요?'}
          label={removal.bulk ? removal.records.length + '개 정리' : '지정 해제'}
          busy={false}
          close={() => setRemoval(undefined)}
          stale={removal.version !== ctx.data.version}
          submit={async () => {
            if (removal.version !== ctx.data.version) return false;
            const { selection } = catalogUpdates(ctx);
            change(removeRecords(selection, removal.records));
            return true;
          }}
        >
          <strong>
            {scopeName} ·{' '}
            {removal.bulk
              ? '미발견 기록 ' + removal.records.length + '개'
              : (removal.records[0].before?.name ?? '이전 기록') +
                ' · ' +
                removal.records[0].assignment}
          </strong>
          <p>이 범위의 지정만 해제합니다. PC의 원본 파일과 설치된 플러그인은 삭제하지 않습니다.</p>
          {removal.bulk && (
            <p>
              검색어와 상관없이 이 목록의 모든 페이지를 포함합니다. ‘항상 사용’과 ‘사용 안 함’은
              그대로 둡니다.
            </p>
          )}
          {removal.records.some((r) => r.assignment === '항상 사용') && (
            <p className="ai-warn">이 직원이 배정될 때 이 스킬을 필수로 요구하지 않게 됩니다.</p>
          )}
          {removal.records.some((r) => r.assignment === '사용 안 함') && (
            <p className="ai-warn">
              이 스킬을 다시 찾고 자동 선택이 켜져 있으면 이 직원이 사용할 수 있습니다.
            </p>
          )}
          {ctx.scope === 'project' && removal.records.some((r) => r.kind === 'mcp') && (
            <p>해제한 도구에 저장된 프로젝트 조회값도 제거됩니다.</p>
          )}
          <p className="ai-note">{saveHint(ctx)}</p>
        </Editor>
      )}
    </details>
  );
}

export function CatalogChanges({
  rows,
  kind,
  ...controls
}: Controls & { rows: ChangeRow[]; kind: Kind | 'any' | 'unknown' }) {
  const relevant = visibleChanges(rows, kind);
  const unknown = kind === 'any' ? visibleChanges(rows, 'unknown') : [];
  const { ctx } = controls;
  const key = [ctx.scope, ctx.scope === 'member' && ctx.role, kind].join('/');
  return (
    <>
      {(Object.keys(sections) as ChangeRow['status'][]).map((status) => (
        <Group
          key={key + status}
          status={status}
          controls={controls}
          legacy={kind === 'unknown'}
          rows={relevant.filter((r) => r.status === status)}
        />
      ))}
      {!!unknown.length && (
        <Group key={key + 'legacy'} status="missing" controls={controls} legacy rows={unknown} />
      )}
    </>
  );
}

export function LegacyCatalogChanges({
  data,
  change,
}: {
  data: AiGlobalSettings;
  change: (allow: string[]) => void;
}) {
  const ctx = { scope: 'system' as const, data };
  return (
    <CatalogChanges
      ctx={ctx}
      kind="unknown"
      scopeName="모든 프로젝트"
      rows={catalogUpdates(ctx).rows}
      change={({ allow }) => change(allow)}
    />
  );
}
