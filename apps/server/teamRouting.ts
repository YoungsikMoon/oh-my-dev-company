import type { DatabaseSync } from 'node:sqlite';
import type { FlowRoute, Member } from '../../packages/contracts/index.ts';
import { excerpt } from './directorModel.ts';
import { domainContext, sharedDomain, type DomainScope } from './domainContext.ts';
import { reject } from './projects.ts';

// Only expose an ephemeral alias, never an internal identifier. Both the draft
// and the live plan use this project-scoped list. No other task bodies are read.
export function destinations(
  db: DatabaseSync,
  projectId: string,
  pins: { boardId?: string; domainId?: string },
  current?: { boardId: string; postId: string },
) {
  const rows = db
    .prepare(
      `
    SELECT b.id,b.domainId,b.name,b.description,b.workflow,b.collaboration,
      json_type(d.settings,'$.share')='true' AS shared,
      (SELECT count(*) FROM posts p JOIN runs r ON p.id=r.postId AND r.closedAt IS NULL
        WHERE p.boardId=b.id AND p.projectId=b.projectId AND p.id IS NOT $post) AS running
    FROM boards b JOIN domains d ON b.domainId=d.id AND b.projectId=d.projectId
    WHERE b.projectId=$project AND b.active=1 AND b.archived=0 AND d.archived=0
      AND ($board IS NULL OR b.id=$board) AND ($domain IS NULL OR b.domainId=$domain)
    ORDER BY shared DESC, (b.id=$origin) DESC, d.position,b.position,b.id LIMIT 201
  `,
    )
    .all({
      $project: projectId,
      $board: pins.boardId ?? null,
      $domain: pins.domainId ?? null,
      $origin: current?.boardId ?? null,
      $post: current?.postId ?? null,
    });
  if (!rows.length) reject('이 프로젝트에서 사용할 도메인이나 채널을 선택해 주세요.', 409);
  const shared = rows.filter((b) => b.shared);
  if (!current) {
    if (!shared.length && rows.some((b) => b.domainId !== rows[0].domainId))
      reject('공유 중인 도메인이 없습니다. 지시할 도메인이나 채널을 선택해 주세요.', 409);
    if ((shared.length || rows.length) > 200)
      reject('채널이 많습니다. 도메인이나 채널을 먼저 선택해 주세요.', 409);
  } else if (shared[0]?.id !== current.boardId) {
    reject('최초 채널의 공유 범위가 변경됐습니다. 업무 설정을 확인해 주세요.', 409);
  }
  // Load each domain once even if it owns many channels. Live inference has
  // a smaller input budget that must also fit source names and project rules.
  const scopes = new Map<string, DomainScope>();
  const options = shared.slice(0, current ? 64 : 200).map((b, i) => {
    const domainId = String(b.domainId);
    const boardId = String(b.id);
    const base = scopes.get(domainId) ?? sharedDomain(db, projectId, boardId);
    if (!base || base.domain.id !== domainId)
      reject('채널의 도메인 공유 설정을 확인해 주세요.', 409);
    scopes.set(domainId, base);
    const scope = {
      ...base,
      channel: String(b.name),
      channelDescription: String(b.description),
      collaboration: String(b.collaboration),
    };
    const route: FlowRoute = {
      domainId,
      domainName: base.domain.name,
      boardId,
      boardName: scope.channel,
    };
    return { route, scope, ref: 'C' + (i + 1), workflow: b.workflow, running: Number(b.running) };
  });
  function choices(task: string, members: Member[]) {
    if (!options.length) return [{ ref: 'C1' }];
    return options.map(({ ref, scope, workflow, running }) => {
      // Never include adjacent domain instructions or memories in the routing
      // catalogue. The selected employee receives those separately.
      const context = domainContext(scope, task, members);
      return {
        ref,
        name: context.channel,
        domain: context.name,
        workflow,
        ...(context.description && { purpose: excerpt(context.description, 110) }),
        ...(context.channelDescription && {
          description: excerpt(context.channelDescription, 110),
        }),
        ...(context.recommendedRoles && { roles: context.recommendedRoles }),
        ...(current && { running }),
      };
    });
  }
  function resolve(ref: unknown) {
    return (
      options.find((o) => o.ref === ref) ??
      reject('현재 프로젝트에서 공유하고 있는 채널을 선택해 주세요.', 409)
    );
  }
  return { rows, options, choices, resolve };
}

export type Routing = ReturnType<typeof destinations>;
