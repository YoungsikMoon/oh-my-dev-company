import { t, language } from './i18n.ts';
import { useState, useMemo, useRef, useEffect } from 'react';
import type { CatalogItem } from '../../../packages/contracts/ai.ts';
import type { CatalogProps } from './AiCatalog';
import { catalogUpdates } from './catalogChangeModel';
import { catalogPreferences, catalogState, matchesTool, type Kind } from './catalogModel';
import { toolFilters } from './GlobalToolRow';
import { matchesGlobalItem } from './globalCatalogModel';
import {
  filterSkills,
  inspectSkills,
  recommendedSkills,
  skillAccess,
  type SkillFilters,
} from './skillCatalog';
import { extendedSkills } from './skillOffer';

const pageSize = 10;
export const filters = {
  get recommended() {
    return t('tools.recommended');
  },
  get active() {
    return t('tools.allowedOrAssigned');
  },
  get all() {
    return t('tools.all');
  },
  get inactive() {
    return t('tools.notAllowed');
  },
};
export type Filter = keyof typeof filters;

export function useCatalogBrowser(props: CatalogProps) {
  const { scope } = props;
  const local = props.scope !== 'system' ? props : undefined;
  const [tab, setKind] = useState<Kind | 'any'>('any');
  const kind = props.scope === 'system' ? props.kind : tab;
  const [query, setQuery] = useState('');
  const [mode, filter] = useState<Filter>(local ? 'recommended' : 'all');
  const [onlyExceptions, setOnlyExceptions] = useState(false);
  const [skillFilters, setSkillFilters] = useState<SkillFilters>({});
  const [toolFilter, setToolFilter] = useState('');
  const [page, setPage] = useState(0);
  const [focusId, focus] = useState('');
  const target = useRef<HTMLLIElement>(null);
  const { system, inventory } = props.data;
  const project = local?.data.project;
  const member = scope === 'member';
  const personal = props.scope === 'member' ? props.data.members[props.role] : undefined;
  const allow = member ? (personal?.allow ?? []) : (project ?? system).allow;
  const automatic = project?.autoSkills === true;
  const expanded = !!project && extendedSkills(project);
  const common = scope === 'system';
  const tools = props.scope === 'system' && props.kind !== 'skill' ? props : undefined;
  const options = tools ? toolFilters(tools.kind) : [];
  const condition = options.find((option) => option.id === toolFilter);
  const items = useMemo(
    () => (inventory?.items ?? []).filter((item) => !common || !item.projectId),
    [inventory?.items, common],
  );
  const display = language();
  const skills = useMemo(() => inspectSkills(items), [items, display]);
  const preferences = catalogPreferences(props);
  const byId = new Map(items.map((item) => [item.id, item]));
  const changes = catalogUpdates(props);
  const reviews = new Map(
    changes.rows
      .filter(
        (row) =>
          row.status === 'review' &&
          row.kind === 'skill' &&
          row.after?.kind === 'skill' &&
          !changes.ids.has(row.after.id),
      )
      .map((row) => [row.after!.id, row]),
  );
  const pending = new Set(reviews.keys());
  const exceptions = member && automatic && kind === 'skill';
  const search = query.trim();
  const listing = items.filter((item) => {
    if (kind !== 'any' && item.kind !== kind) return false;
    if (exceptions && onlyExceptions && !changes.ids.has(item.id)) return false;
    if (tools) {
      const info = tools.info.get(item.id);
      if (!info || (mode === 'active' && !info.active) || (mode === 'inactive' && info.active))
        return false;
      return !search || matchesGlobalItem(item, search, byId, info.children);
    }
    if (mode === 'active' && !catalogState(props, item, preferences).chosen) return false;
    if (mode === 'inactive' && catalogState(props, item, preferences).chosen) return false;
    return (
      !search || matchesTool(item, search, item.pluginId ? byId.get(item.pluginId) : undefined)
    );
  });
  const scopedFilters: SkillFilters =
    kind === 'skill'
      ? {
          ...skillFilters,
          mode: member ? undefined : skillFilters.mode,
          access:
            (member && skillFilters.access === 'direct') ||
            (!member && skillFilters.access === 'excluded')
              ? undefined
              : skillFilters.access,
        }
      : {};
  const availability = skillAccess(props, items, preferences, pending);
  const {
    results: matching,
    counts,
    modes,
    permissions,
  } = filterSkills(listing, skills, allow, scopedFilters, availability);
  const recommended = mode === 'recommended';
  const results =
    tools && condition
      ? matching.filter((item) => condition.matches(item, tools.info.get(item.id)!))
      : recommended
        ? recommendedSkills(
            matching,
            skills,
            system.allow,
            expanded ? availability.automatic : undefined,
          )
        : matching;
  const filtering = !!(
    scopedFilters.status ||
    scopedFilters.duplicates ||
    scopedFilters.mode ||
    scopedFilters.access
  );

  function applyFilters(value: SkillFilters) {
    if (recommended || value.access === 'excluded') filter('all');
    if (value.access === 'automatic') setOnlyExceptions(false);
    setSkillFilters(value);
    setKind('skill');
    setPage(0);
  }
  const pages = Math.ceil(results.length / pageSize);
  const current = Math.min(page, Math.max(0, pages - 1));

  function reset(next: Filter, type: Kind | 'any' = tab) {
    filter(next);
    setSkillFilters({});
    setToolFilter('');
    setOnlyExceptions(false);
    setKind(type);
    setPage(0);
  }
  function reveal(item: CatalogItem) {
    reset('all', item.kind);
    setQuery('');
    const index = items.filter((entry) => entry.kind === item.kind).indexOf(item);
    setPage(Math.floor(Math.max(0, index) / pageSize));
    focus(item.id);
  }
  const revealId = props.revealId;
  useEffect(() => {
    if (!revealId) return;
    const added = byId.get(revealId);
    if (added) reveal(added);
  }, [revealId]);
  useEffect(() => {
    if (!focusId) return;
    target.current?.focus();
    if (common) target.current?.scrollIntoView({ block: 'center' });
    focus('');
  }, [focusId]);

  function changeMode(key: Filter) {
    if (common) {
      filter(key);
      setPage(0);
      return;
    }
    reset(key, key === 'recommended' ? 'any' : tab);
    if (key === 'recommended') setQuery('');
  }
  function changeQuery(value: string) {
    setQuery(value);
    if (recommended) filter('all');
    setPage(0);
  }
  function changeToolFilter(id: string) {
    setToolFilter(id);
    setPage(0);
  }
  function changeExceptions(checked: boolean) {
    setOnlyExceptions(checked);
    if (checked) filter('all');
    setPage(0);
  }
  function showAll() {
    setQuery('');
    reset('all', 'any');
  }

  return {
    controls: {
      kind,
      mode,
      query,
      filtering,
      toolKind: tools?.kind,
      options: tools
        ? options.map((option) => ({
            id: option.id,
            label: option.label,
            active: option === condition,
            count: listing.filter((item) => option.matches(item, tools.info.get(item.id)!)).length,
          }))
        : [],
      overview: {
        counts,
        modes,
        permissions,
        global: common,
        expanded,
        filters: scopedFilters,
        member,
        recommended,
        setFilters: applyFilters,
      },
      changeMode,
      changeQuery,
      changeToolFilter,
      reset,
    },
    entries: {
      items,
      skills,
      preferences,
      pending,
      allow,
      required: personal?.required ?? [],
      exclude: personal?.exclude ?? [],
      reveal,
    },
    tools,
    condition,
    byId,
    changes,
    reviews,
    exceptions,
    onlyExceptions,
    changeExceptions,
    results,
    search,
    showAll,
    focusId,
    target,
    pagination: {
      current,
      pages,
      setPage,
      visible: results.slice(current * pageSize, (current + 1) * pageSize),
    },
  };
}
