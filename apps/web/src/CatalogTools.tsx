import type { CatalogItem } from '../../../packages/contracts/ai.ts';
import { inboxId } from '../../../packages/contracts/ai.ts';
import type { CatalogProps } from './AiCatalog';
import { missingFields, permissionIssue, supportsTool } from './catalogModel';
import { ToolInputs } from './ToolInputs';

export function CatalogTools({
  item,
  catalog,
  allow,
  remaining,
  choose,
  inline,
}: {
  item: CatalogItem;
  catalog: CatalogProps;
  allow: string[];
  remaining: number;
  choose: (id: string, selected: boolean) => void;
  inline?: { canGrant: boolean };
}) {
  const internal = item.id === inboxId;
  const tools = item.tools ?? item.verified?.tools.map((tool) => tool.name) ?? [];
  const project = catalog.scope !== 'system' ? catalog.data.project : undefined;
  const selected = allow.includes(item.id);
  const count = tools.filter((name) => allow.includes(item.id + '#' + name)).length;
  if (!tools.length) return null;
  const limitReached =
    catalog.scope === 'member' &&
    !internal &&
    (catalog.data.inventory?.items.flatMap(
      (entry) =>
        entry.verified?.tools.filter((tool) => allow.includes(entry.id + '#' + tool.name)) ?? [],
    ).length ?? 0) >= 4;
  const controls = (
    <div className="ai-mcp-tools">
      {internal ? (
        <p>다음 직원이 이 업무의 인계문 한 건을 읽습니다. 기본 인계는 별도 설정 없이 가능합니다.</p>
      ) : item.verified && item.managed && item.endpoint ? (
        <p>
          연결 확인은 목록만 가져옵니다. 서버와 도구를 공통·프로젝트·직원 범위에서 모두 허용하면
          직원이 업무를 맡을 때마다 지정한 값만 이 서버로 보냅니다. 조회 결과는 Codex에 전달됩니다.
        </p>
      ) : null}
      {limitReached && (
        <p className="ai-warn">
          직원 한 명에게는 외부 조회 도구를 최대 4개까지 지정할 수 있습니다.
        </p>
      )}
      {tools.map((name) => {
        const id = item.id + '#' + name;
        const checked = allow.includes(id);
        const supported = (!inline || inline.canGrant) && supportsTool(item, name);
        const schema = supported && item.verified?.tools.find((tool) => tool.name === name);
        const blocked = !supported
          ? '지원하지 않는 도구입니다.'
          : permissionIssue(catalog, item) ||
            permissionIssue(catalog, item, id) ||
            (!selected ? '서버를 먼저 허용하세요.' : '');
        const values = project?.mcpValues?.[id] ?? {};
        const missing = schema && project?.allow.includes(id) ? missingFields(schema, values) : [];
        const assignees =
          catalog.scope !== 'system' && catalog.project
            ? catalog.project.members.filter((m) => {
                const permissions = catalog.data.members[m.role]?.allow;
                return (
                  m.active &&
                  (!internal || m.role !== 'lead') &&
                  permissions?.includes(item.id) &&
                  permissions.includes(id)
                );
              })
            : [];
        return (
          <div key={id} className="catalog-tool">
            <div className="catalog-tool-line">
              <label className="ai-check">
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={!checked && (!!blocked || !remaining || limitReached)}
                  onChange={(e) => choose(id, e.target.checked)}
                />
                <span>{name}</span>
              </label>
              {catalog.scope !== 'system' &&
                supported &&
                catalog.apply &&
                !(internal && catalog.scope === 'member' && catalog.role === 'lead') && (
                  <button
                    className="outline"
                    type="button"
                    disabled={catalog.locked}
                    aria-label={name + ' 직원에게 적용'}
                    onClick={() => catalog.apply?.(item, name)}
                  >
                    직원에게 적용
                  </button>
                )}
            </div>
            {schema && schema.description && <small>{schema.description}</small>}
            {blocked && (!inline || supported) && <small className="ai-reason">{blocked}</small>}
            {catalog.scope !== 'system' && supported && (
              <small>
                직원별 지정 · {assignees.map((m) => m.name).join(', ') || '없음'}
                {assignees.length > 0 &&
                (!catalog.data.system.allow.includes(item.id) ||
                  !catalog.data.system.allow.includes(id) ||
                  !project?.allow.includes(item.id) ||
                  !project.allow.includes(id) ||
                  missing.length > 0)
                  ? ' · 권한 및 조회값 확인 필요'
                  : ''}
              </small>
            )}
            {!!missing.length && (
              <small className="ai-reason">필수 조회값 필요 · {missing.join(', ')}</small>
            )}
            {schema && !!schema.fields.length && catalog.scope === 'project' && checked && (
              <ToolInputs
                tool={schema}
                values={values}
                update={(next) =>
                  catalog.onValues({ ...catalog.data.project.mcpValues, [id]: next })
                }
              />
            )}
            {schema &&
              !!schema.fields.length &&
              catalog.scope === 'member' &&
              project?.allow.includes(id) && (
                <details>
                  <summary>프로젝트 조회값 확인</summary>
                  {schema.fields.map((f) => (
                    <small key={f.name}>
                      {f.name} · {(Object.hasOwn(values, f.name) && values[f.name]) || '입력 안 함'}
                    </small>
                  ))}
                  {catalog.editProject && (
                    <button type="button" className="link" onClick={catalog.editProject}>
                      이 프로젝트에서 수정
                    </button>
                  )}
                </details>
              )}
          </div>
        );
      })}
    </div>
  );
  if (inline) return controls;
  return (
    <details className="catalog-tools">
      <summary>
        {internal ? '직원 인계함' : item.verified ? '읽기 전용 도구' : '목록에서 발견한 도구'}{' '}
        {tools.length}개 · 서버 {selected ? '허용' : '미허용'} · 도구 {count}개 선택
      </summary>
      {controls}
    </details>
  );
}
