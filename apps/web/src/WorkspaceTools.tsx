import { t as tr } from './i18n.ts';
import { useState, useEffect, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Dialog, DialogTitle, DialogContent, Menu, MenuItem } from '@mui/material';
import {
  Bot,
  CornerDownLeft,
  Folder,
  Hash,
  MessageSquare,
  Network,
  Plus,
  Search,
  Settings,
  SquarePen,
  X,
} from 'lucide-react';
import type { ListResult, Project } from '../../../packages/contracts/index.ts';
import { api, explain } from './api';
import type { View } from './Navigation';
import { Avatar } from './Avatar';
import { activeBoards, boardPath, projectDomains } from './domainView';
import { OfficeIcon } from './OfficeIcon';

type NavActions = { projects: Project[]; go: (view: View) => void };

export function OfficeSearch({ projects, go, close }: NavActions & { close: () => void }) {
  const [value, set] = useState('');
  const [q, debounce] = useState('');
  const [composing, setComposing] = useState(false);
  useEffect(() => {
    if (composing) return;
    const id = setTimeout(() => debounce(value.trim()), 180);
    return () => clearTimeout(id);
  }, [value, composing]);
  const match = (s: string) => s.toLocaleLowerCase().includes(q.toLocaleLowerCase());
  const results = useQuery({
    queryKey: ['list', 'find', q],
    queryFn: ({ signal }) =>
      api<ListResult>('/posts?' + new URLSearchParams({ q, limit: '8' }), { signal }),
  });
  const groups = projects.filter((p) => !p.archived && match(p.name)).slice(0, 6);
  const domains = q
    ? projects
        .flatMap((p) =>
          projectDomains(p)
            .filter((d) => !p.archived && !d.archived && match(d.name))
            .map((d) => ({ p, d })),
        )
        .slice(0, 6)
    : [];
  const boards = q
    ? projects
        .flatMap((p) =>
          activeBoards(p)
            .filter((b) => match(b.name))
            .map((b) => ({ b, p })),
        )
        .slice(0, 6)
    : [];
  return (
    <Dialog open onClose={close} fullWidth maxWidth="sm" aria-labelledby="search-title">
      <DialogTitle id="search-title" className="desk-dialog-title">
        {tr('desk.searchEverywhere')}
        <button className="desk-icon" onClick={close} aria-label={tr('chat.close')}>
          <X size={17} />
        </button>
      </DialogTitle>
      <DialogContent>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (composing) return;
            go({ q: value.trim() });
          }}
          className="inbox-search omni-input"
        >
          <Search size={17} />
          <input
            autoFocus
            aria-label={tr('desk.searchProjectsDomainsChannelsAndTasks')}
            maxLength={200}
            placeholder={tr('desk.searchProjectsDomainsChannelsAndTasks')}
            type="search"
            value={value}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
            onChange={(e) => set(e.target.value)}
          />
          <button type="submit" aria-label={tr('desk.searchAllTasks')}>
            <CornerDownLeft size={16} />
          </button>
        </form>
        <div className="omni-matches">
          {!!groups.length && <h3>{tr('projects.project')}</h3>}
          {groups.map((p) => (
            <button key={p.id} onClick={() => go({ project: p.id })}>
              <Folder size={16} color={p.color} />
              {p.name}
            </button>
          ))}
          {!!domains.length && <h3>{tr('projects.domain')}</h3>}
          {domains.map(({ d, p }) => (
            <button key={d.id} onClick={() => go({ project: p.id, domain: d.id })}>
              <i style={{ color: d.color }}>
                <OfficeIcon icon={d.icon} />
              </i>
              {p.name} / {d.name}
            </button>
          ))}
          {!!boards.length && <h3>{tr('projects.channel')}</h3>}
          {boards.map(({ b, p }) => (
            <button key={b.id} onClick={() => go({ project: p.id, board: b.id })}>
              <Hash size={16} />
              {boardPath(p, b.id)}
            </button>
          ))}
          <h3>{q ? tr('desk.taskResults') : tr('projects.recentTasks')}</h3>
          {results.isPending && <p role="status">{tr('desk.searching')}</p>}
          {results.isError && (
            <p role="alert">
              {explain(results.error)}{' '}
              <button onClick={() => void results.refetch()}>{tr('desk.retry')}</button>
            </p>
          )}
          {results.data?.items.map((p) => (
            <button
              key={p.id}
              onClick={() => go({ project: p.projectId, board: p.boardId, post: p.id })}
            >
              <MessageSquare size={15} />
              <span>
                {p.title}
                <small className="pin-path">
                  {boardPath(
                    projects.find((x) => x.id === p.projectId),
                    p.boardId,
                  )}
                </small>
              </span>
            </button>
          ))}
          {results.data && !results.data.total && <p>{tr('desk.noMatchingTasks2')}</p>}
          {!!results.data?.total && (
            <button className="link" onClick={() => go({ q })}>
              {tr('desk.task')} {results.data.total}
              {tr('desk.viewList')}
            </button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function WorkspaceActions({
  firstProject,
  compose,
  search,
  available,
  blocked,
}: {
  firstProject?: () => void;
  compose: () => void;
  search: () => void;
  available: boolean;
  blocked: boolean;
}) {
  return (
    <div className="nav-start">
      {firstProject ? (
        <button className="primary" disabled={blocked} onClick={firstProject}>
          <Plus size={17} />
          {tr('desk.addProject')}
        </button>
      ) : (
        <button
          className="primary"
          disabled={!available || blocked}
          title={
            blocked
              ? tr('desk.checkTheConnectionAndPendingRequests')
              : available
                ? tr('desk.newTask2')
                : tr('desk.anActiveProjectAndChannelAreRequired')
          }
          onClick={compose}
        >
          <SquarePen size={16} />
          {tr('desk.newTask')}
        </button>
      )}
      <button className="nav-quick" onClick={search} aria-keyshortcuts="Control+k Meta+k">
        <Search size={16} />
        {tr('desk.searchEverywhere')}
        <kbd>Ctrl K</kbd>
      </button>
    </div>
  );
}

export function WorkspaceFooter({
  projects,
  go,
  projectId,
  global,
  notify,
}: NavActions & {
  projectId?: string;
  global: () => void;
  notify: (message: string) => void;
}) {
  const [picker, set] = useState<{ kind: 'organization' | 'ai'; target: HTMLElement } | null>(null);
  function show(label: string, kind: 'organization' | 'ai', icon: ReactNode) {
    return (
      <button
        onClick={(e) => {
          const p =
            projects.find((x) => x.id === projectId) ??
            (projects.length === 1 ? projects[0] : undefined);
          if (p) go({ panel: kind, project: p.id, edit: kind === 'ai' ? 'team' : undefined });
          else if (projects.length) set({ kind, target: e.currentTarget });
          else if (kind === 'ai') go({});
          else notify(tr('desk.addAProjectFirst'));
        }}
      >
        {icon}
        {label}
      </button>
    );
  }
  return (
    <footer className="nav-bottom">
      {show(tr('projects.team'), 'organization', <Network size={16} />)}
      {show(tr('desk.aiTeam'), 'ai', <Bot size={17} />)}
      <button
        onClick={global}
        aria-label={tr('desk.ownerProfileAndSettings')}
        aria-haspopup="dialog"
      >
        <Avatar role="owner" name={tr('chat.owner')} size={29} />
        <b>{tr('chat.owner')}</b>
        <span>
          {tr('desk.settings')} <Settings size={16} />
        </span>
      </button>
      <Menu open={!!picker} anchorEl={picker?.target} onClose={() => set(null)}>
        {projects.map((p) => (
          <MenuItem
            key={p.id}
            onClick={() => {
              go({
                project: p.id,
                panel: picker?.kind,
                edit: picker?.kind === 'ai' ? 'team' : undefined,
              });
              set(null);
            }}
          >
            {p.name}
            {p.archived ? tr('desk.archive2') : ''}
          </MenuItem>
        ))}
      </Menu>
    </footer>
  );
}
