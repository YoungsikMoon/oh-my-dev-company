import { ChevronRight, Plus } from 'lucide-react';
import { catalogLimits, type CatalogItem } from '../../../packages/contracts/ai.ts';
import type { CatalogProps } from './AiCatalog';
import type { catalogUpdates } from './catalogChangeModel';
import { blockedSkills, kinds, type Kind } from './catalogModel';
import type { SkillInfo } from './skillCatalog';
import { samples } from './ToolAddDialog';

const kindsList = Object.keys(kinds) as Kind[];
type LocalProps = Exclude<CatalogProps, { scope: 'system' }>;

function Recommendations({
  catalog,
  items,
  skills,
  reveal,
}: {
  catalog: LocalProps;
  items: CatalogItem[];
  skills: ReadonlyMap<string, SkillInfo>;
  reveal: (item: CatalogItem) => void;
}) {
  const examples = samples.flatMap((sample) => {
    const existing = items.find(
      (i) => i.kind === 'skill' && i.managed && !i.pluginId && i.name === sample.name,
    );
    return existing && skills.get(existing.id)?.status !== 'ready' ? [] : [{ sample, existing }];
  });
  if (!examples.length) return null;
  return (
    <div className="catalog-examples">
      <div>
        <strong>자주 쓰는 업무 방법</strong>
        <small>
          예시를 열어 내용을 확인한 뒤 추가하세요. 기본 업무에는 추가 도구가 필요 없습니다.
        </small>
      </div>
      <div className="catalog-samples">
        {examples.map(({ sample, existing }) => {
          return (
            <button
              type="button"
              key={sample.name}
              disabled={!existing && catalog.locked}
              onClick={() => (existing ? reveal(existing) : catalog.add?.('skill', sample.name))}
            >
              <strong>{sample.name}</strong>
              <small>{existing?.description || sample.description}</small>
              <span>
                {existing ? '추가한 스킬 보기' : '예시 미리보기'} <ChevronRight size={14} />
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function KindActions({ catalog, kind }: { catalog: LocalProps; kind: Kind }) {
  const { action, label, description } = kinds[kind];
  return (
    <div className="catalog-kind">
      <div>
        <strong>
          {action} · {label}
        </strong>
        <small>{description}</small>
      </div>
      <div className="ai-row">
        {catalog.openGlobal && (
          <button
            type="button"
            className="link"
            disabled={catalog.locked}
            aria-label={label + ' 전역 관리'}
            onClick={() => catalog.openGlobal?.(kind)}
          >
            전역 관리
          </button>
        )}
        {catalog.add && (
          <button
            type="button"
            className="outline"
            disabled={catalog.locked}
            onClick={() => catalog.add?.(kind)}
          >
            <Plus size={14} />
            {label} 추가
          </button>
        )}
      </div>
    </div>
  );
}

export function CatalogGuidance({
  local,
  kind,
  recommended,
  filtering,
  expanded,
  items,
  skills,
  changes,
  choose,
  reveal,
}: {
  local: LocalProps;
  kind: Kind | 'any';
  recommended: boolean;
  filtering: boolean;
  expanded: boolean;
  items: CatalogItem[];
  skills: ReadonlyMap<string, SkillInfo>;
  changes: ReturnType<typeof catalogUpdates>;
  choose: (id: string, selected: boolean) => void;
  reveal: (item: CatalogItem) => void;
}) {
  const {
    scope,
    data: { inventory, project },
  } = local;
  const member = scope === 'member';
  const automatic = project.autoSkills === true;
  const blocked =
    local.project && (kind === 'skill' || kind === 'any')
      ? blockedSkills(
          local.data,
          local.project.members.filter(
            (person) => scope !== 'member' || person.role === local.role,
          ),
        )
      : [];
  return (
    <>
      {recommended && !filtering && (kind === 'any' || kind === 'skill') && local.add && (
        <Recommendations catalog={local} items={items} skills={skills} reveal={reveal} />
      )}
      {kind === 'any' ? (
        <details
          className="catalog-kinds"
          key={recommended ? 'recommended' : 'browse'}
          open={recommended}
        >
          <summary>기능별 안내와 추가</summary>
          {kindsList.map((key) => (
            <KindActions key={key} catalog={local} kind={key} />
          ))}
        </details>
      ) : (
        <KindActions catalog={local} kind={kind} />
      )}
      {local.dirty && (
        <p className="ai-note" role="status">
          추가, 직원에게 적용, 전역 관리를 열려면 프로젝트 설정을 먼저 저장하세요.
        </p>
      )}
      {kind === 'plugin' && (
        <p className="mg-text">
          포함된 스킬과 서버 설정은 각각 허용해야 합니다. 스크립트와 자동 실행 훅은 가져오지
          않습니다.
        </p>
      )}
      {kind === 'mcp' && (
        <p className="mg-text">
          신뢰하는 서버의 주소를 확인하고 연결한 다음 읽기 전용 도구, 조회값, 담당 직원을
          선택하세요. 인증 없는 Streamable HTTP만 지원합니다. 외부 조회 도구는 직원 한 명당 최대
          4개입니다.
        </p>
      )}
      {member && (kind === 'skill' || kind === 'any') && (
        <p className="mg-text">
          {expanded
            ? '이 프로젝트에서 허용한 지침과 이 직원에게 지정한 스킬'
            : automatic
              ? '프로젝트에서 허용한 ‘사용 가능’ 스킬과 이 직원에게 지정한 스킬'
              : '이 직원에게 지정한 스킬'}{' '}
          중 업무와 직무에 맞는 항목을 최대 2개 고릅니다.{' '}
          {!expanded && '‘제한적 사용’은 직접 지정해야 합니다. '}‘항상 사용’은 별도로 최대{' '}
          {catalogLimits.required}개까지 전달합니다. ‘사용 안 함’은 자동 선택에서도 제외합니다.
        </p>
      )}
      {kind === 'skill' && (
        <p className="mg-text">
          실제 선택된 스킬의 본문만 Codex에 보냅니다. 스크립트는 실행하지 않습니다.
        </p>
      )}
      {!!blocked.length && (
        <div className="ai-warn" role="alert">
          <strong>항상 사용 스킬 확인 필요 · 해당 직원이 배정되면 실행이 차단됩니다.</strong>
          {blocked.map(({ member: m, id, item, reason }) => (
            <div className="catalog-tool-line" key={m.id + id}>
              <div>
                {m.name} · {m.position} /{' '}
                {item?.name ?? changes.history.get(id)?.before.name ?? '목록에 없는 스킬'} ·{' '}
                {!item && changes.history.get(id)?.status === 'review'
                  ? '변경된 스킬을 직원 설정에서 다시 검토하세요.'
                  : !item && changes.history.get(id)?.status === 'ambiguous'
                    ? '같은 이름의 스킬이 있어 출처를 확인해야 합니다.'
                    : reason}
                {!item && (
                  <details>
                    <summary>스킬 식별자</summary>
                    {id}
                  </details>
                )}
              </div>
              {!item && local.scope === 'member' && local.role === m.role ? (
                changes.ids.has(id) && inventory ? (
                  <small>아래 변경 기록에서 검토하거나 지정을 해제하세요.</small>
                ) : (
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      if (
                        window.confirm(
                          '이 직원의 필수 스킬 지정을 해제할까요? 원본 파일은 삭제하지 않습니다.',
                        )
                      )
                        choose(id, false);
                    }}
                  >
                    항상 사용 해제
                  </button>
                )
              ) : (
                local.editMember && (
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      local.editMember?.(m.role);
                      if (item) reveal(item);
                    }}
                  >
                    {m.name} 설정 확인
                  </button>
                )
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
