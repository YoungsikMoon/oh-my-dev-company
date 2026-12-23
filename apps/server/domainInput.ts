import {
  icons,
  type DomainCommand,
  type DomainFields,
  type Role,
} from '../../packages/contracts/index.ts';
import { defaultTeam } from '../../packages/contracts/team.ts';
import { reserved } from '../../packages/contracts/sourceNames.ts';
import { fields, reject, workflow } from './projects.ts';

function line(v: unknown, max = 60, multiline = false) {
  if (
    typeof v !== 'string' ||
    v.length > max ||
    /[\0-\x08\x0b\x0c\x0e-\x1f\x7f\p{Cs}]/u.test(v) ||
    (!multiline && (!v.trim() || /[\r\n\t]/.test(v)))
  )
    reject('필수 내용과 글자 수를 확인해 주세요.');
  return v.trim();
}
function flag(v: unknown) {
  if (typeof v !== 'boolean') reject('사용 여부를 확인해 주세요.');
  return v;
}
export function domainId(v: unknown) {
  const id = line(v, 128);
  if (!/^[\w-]+$/.test(id)) reject('선택한 항목을 확인해 주세요.');
  return id;
}
function list<T>(raw: unknown, parse: (v: unknown) => T, max = 20) {
  if (!Array.isArray(raw) || raw.length > max)
    reject('목록은 최대 ' + max + '개까지 입력해 주세요.');
  const result = raw.map((v) => parse(v));
  if (new Set(result).size !== result.length) reject('중복 항목을 제거해 주세요.');
  return result;
}
export function domainPath(raw: unknown) {
  const path = line(raw, 240).replaceAll('\\', '/').replace(/\/$/, '');
  if (
    path
      .split('/')
      .some(
        (s) =>
          !s ||
          s.startsWith('.') ||
          s.trim() !== s ||
          s.endsWith('.') ||
          reserved.test(s) ||
          /[<>:"|?*]/.test(s) ||
          /^(?:con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s),
      )
  )
    reject('숨김 폴더와 민감한 파일을 제외하고 프로젝트 기준 상대 경로를 입력해 주세요.');
  return path;
}
const keys = [
  'name',
  'description',
  'icon',
  'color',
  'instructions',
  'paths',
  'tables',
  'relatedIds',
  'skills',
  'roles',
  'share',
];
function options(d: Record<string, unknown>): DomainFields {
  const icon = line(d.icon ?? 'folder'),
    color = line(d.color ?? '#5045d5');
  if (!icons.some((i) => i === icon) || !/^#[a-f0-9]{6}$/i.test(color))
    reject('아이콘과 색상을 확인해 주세요.');
  return {
    name: line(d.name),
    description: line(d.description ?? '', 500, true),
    icon,
    color,
    instructions: line(d.instructions ?? '', 2000, true),
    paths: list(d.paths ?? [], domainPath),
    tables: list(d.tables ?? [], (v) => line(v, 100)),
    relatedIds: list(d.relatedIds ?? [], domainId),
    skills: list(d.skills ?? [], (v) => line(v, 100)),
    roles: list(d.roles ?? [], (v) => {
      const role = line(v);
      if (!Object.hasOwn(defaultTeam, role)) reject('담당 직원을 확인해 주세요.');
      return role as Role;
    }),
    share: flag(d.share ?? false),
  };
}
export function parseDomain(raw: unknown): DomainCommand {
  const { version, op } = (raw as Record<string, unknown>) ?? {};
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 0)
    reject('프로젝트 버전을 확인해 주세요.');
  const read = (...allowed: string[]) => fields(raw, ['version', 'op', ...allowed]);
  const target = (v: unknown) => (v === null ? null : domainId(v));
  switch (op) {
    case 'create': {
      const { items } = read('items');
      if (!Array.isArray(items) || !items.length || items.length > 20)
        reject('한 번에 도메인을 1~20개 선택해 주세요.');
      return {
        version,
        op,
        items: items.map((item) => {
          const d = fields(item, [...keys, 'presets', 'relatedNames']);
          return {
            ...options(d),
            presets: list(d.presets ?? ['general'], workflow, 6),
            ...(d.relatedNames !== undefined
              ? { relatedNames: list(d.relatedNames, (v) => line(v)) }
              : {}),
          };
        }),
      };
    }
    case 'update': {
      const d = read('domainId', 'fields');
      return {
        version,
        op,
        domainId: domainId(d.domainId),
        fields: options(fields(d.fields, keys)),
      };
    }
    case 'archive': {
      const d = read('domainId', 'archived');
      return { version, op, domainId: domainId(d.domainId), archived: flag(d.archived) };
    }
    case 'delete': {
      const d = read('domainId', 'targetId', 'confirmName');
      return {
        version,
        op,
        domainId: domainId(d.domainId),
        targetId: target(d.targetId),
        confirmName: line(d.confirmName),
      };
    }
    case 'order':
      return { version, op, ids: list(read('ids').ids, domainId, 1000) };
    case 'move': {
      const d = read('boardId', 'targetId', 'beforeId');
      return {
        version,
        op,
        boardId: domainId(d.boardId),
        targetId: target(d.targetId),
        ...(d.beforeId === undefined ? {} : { beforeId: domainId(d.beforeId) }),
      };
    }
    case 'remember': {
      const d = read('domainId', 'memoryId', 'postId', 'runId', 'text');
      const text = line(d.text, 1200, true);
      if (!text || (d.postId === undefined) !== (d.runId === undefined))
        reject('지식 내용과 근거 업무를 확인해 주세요.');
      return {
        version,
        op,
        domainId: domainId(d.domainId),
        text,
        ...(d.memoryId === undefined ? {} : { memoryId: domainId(d.memoryId) }),
        ...(d.postId === undefined ? {} : { postId: domainId(d.postId), runId: domainId(d.runId) }),
      };
    }
    case 'forget': {
      const d = read('domainId', 'memoryId');
      return { version, op, domainId: domainId(d.domainId), memoryId: domainId(d.memoryId) };
    }
    default:
      return reject('도메인 작업을 확인해 주세요.');
  }
}
