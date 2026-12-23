import type { DatabaseSync } from 'node:sqlite';
import type { AiGlobalSettings, AiSettingsData, CatalogItem } from '../../packages/contracts/ai.ts';
import { hash } from './inventory-config.ts';
import { sensitive } from './inventory-files.ts';
import { reject } from './projects.ts';
import type { parseToolImport } from './toolImport.ts';

// The catalog is public to the settings UI. Keep instructions and connection
// declarations out of it, out of the command receipt and out of event payloads.
export function registerTool(
  db: DatabaseSync,
  shared: AiGlobalSettings,
  records: ReturnType<typeof parseToolImport>,
) {
  const inventory = (shared.inventory ??= { items: [], warnings: [], guides: [], checkedAt: '' });
  const root = records[0].item;
  const owned = inventory.items.filter((i) => i.managed);
  if (owned.length + records.length > 500)
    reject('직접 추가한 항목은 포함된 스킬과 서버를 합쳐 500개까지 보관할 수 있습니다.');
  const key = (name: string) => name.trim().normalize('NFC').toLowerCase();
  if (owned.some((i) => !i.pluginId && i.kind === root.kind && key(i.name) === key(root.name)))
    reject('같은 이름으로 추가한 항목이 있습니다. 다른 이름을 쓰거나 기존 항목을 확인하세요.', 409);
  const insert = db.prepare('INSERT INTO ai_tool_contents(id,content) VALUES(?,?)');
  for (const { item, content } of records) {
    if (content !== undefined) insert.run(item.id, content);
  }
  inventory.items.unshift(...records.map((r) => r.item));
}

export function unregisterTool(db: DatabaseSync, shared: AiGlobalSettings, id: unknown) {
  const inventory = shared.inventory;
  if (!inventory || !inventory.items.some((i) => i.id === id && i.managed && !i.pluginId))
    reject('이 앱에 직접 추가한 항목만 삭제할 수 있습니다. 포함된 항목은 플러그인에서 관리하세요.');
  const ids = new Set(
    inventory.items.filter((i) => i.managed && (i.id === id || i.pluginId === id)).map((i) => i.id),
  );
  clearToolGrants(db, shared, ids);
  const remove = db.prepare('DELETE FROM ai_tool_contents WHERE id=?');
  for (const value of ids) remove.run(value);
  inventory.items = inventory.items.filter((i) => !ids.has(i.id));
  if (!inventory.checkedAt && !inventory.items.length) shared.inventory = null;
}

export function clearToolGrants(db: DatabaseSync, shared: AiGlobalSettings, ids: Set<string>) {
  if (!ids.size) return;
  const keep = (value: string) => !ids.has(value) && !ids.has(value.split('#')[0]);
  // Never silently turn an employee's required review step into an optional one.
  const update = db.prepare('UPDATE ai_profiles SET data=? WHERE projectId=?');
  for (const row of db.prepare('SELECT projectId, data FROM ai_profiles').all()) {
    const raw = String(row.data);
    if (![...ids].some((value) => raw.includes(value))) continue;
    const profile: Pick<AiSettingsData, 'project' | 'members'> = JSON.parse(raw);
    profile.project.allow = profile.project.allow.filter(keep);
    if (profile.project.mcpValues)
      for (const id of Object.keys(profile.project.mcpValues)) {
        if (!keep(id)) delete profile.project.mcpValues[id];
      }
    for (const member of Object.values(profile.members)) {
      if (member.required.some((value) => ids.has(value)))
        reject(
          '직원에게 ‘항상 사용’으로 지정된 스킬입니다. 프로젝트 설정에서 지정을 먼저 해제하세요.',
          409,
        );
      member.allow = member.allow.filter(keep);
      if (member.exclude) member.exclude = member.exclude.filter(keep);
    }
    update.run(JSON.stringify(profile), row.projectId);
  }
  shared.system.allow = shared.system.allow.filter(keep);
}

export function registeredSkill(db: DatabaseSync, item: CatalogItem) {
  const text = db.prepare('SELECT content FROM ai_tool_contents WHERE id=?').get(item.id)?.content;
  if (
    !item.managed ||
    item.kind !== 'skill' ||
    typeof text !== 'string' ||
    !text.trim() ||
    hash(text) !== item.digest ||
    sensitive(text)
  )
    reject('추가한 스킬의 내용이 변경되었거나 삭제됐습니다. 전역 설정에서 확인하세요.', 409);
  return text;
}
