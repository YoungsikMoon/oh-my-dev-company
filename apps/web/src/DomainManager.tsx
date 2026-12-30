import { counter, t as tr } from './i18n.ts';
import { useState } from 'react';
import { Dialog, DialogTitle, DialogContent } from '@mui/material';
import { ArrowRight, BookOpen, List, FolderPlus, Sparkles } from 'lucide-react';
import type { Domain, Board } from '../../../packages/contracts/index.ts';
import { Editor, projectPath, type Area } from './ManagementForms';
import { byDomain, projectDomains, movedDraftNotice } from './domainView';
import { DomainForm, initialDomain, updateFields } from './DomainFields';
import { DomainIdeas, DomainKnowledge } from './DomainAdvice';

export type DomainProps = Area & {
  edit: string;
  close: () => void;
  show: (edit: string) => void;
  openPost?: (postId: string, runId?: string) => void;
  finishSetup: () => void;
  openAi: () => void;
};
function Welcome({ project, show, close, finishSetup }: DomainProps) {
  const simple = project.boards.length === 1 && project.boards[0].workflow === 'general';
  return (
    <Dialog open fullWidth maxWidth="xs" aria-labelledby="dm-welcome" onClose={finishSetup}>
      <DialogTitle id="dm-welcome">{tr('projects.howWouldYouLikeToStart')}</DialogTitle>
      <DialogContent className="dm-welcome">
        <p>
          {project.name} {tr('projects.projectAdded')}
        </p>
        <button onClick={() => show('suggest-domains')}>
          <Sparkles />
          <span>
            {tr('projects.getAiSuggestions')}
            <small>{tr('projects.reviewTheInformationToShareForDomainAnd')}</small>
          </span>
          <ArrowRight />
        </button>
        <button onClick={finishSetup}>
          <List />
          <span>
            {simple ? tr('projects.quickStart') : tr('projects.startWithSelectedChannels')}
            <small>
              {simple
                ? tr('projects.startInGeneralInTheDefaultDomain')
                : tr('projects.keepTheChannelsInTheDefaultDomain')}
            </small>
          </span>
          <ArrowRight />
        </button>
        <button onClick={close}>
          <FolderPlus />
          <span>
            {tr('projects.setUpManually')}
            <small>{tr('projects.addDomainsAndOrganizeChannels')}</small>
          </span>
          <ArrowRight />
        </button>
      </DialogContent>
    </Dialog>
  );
}

function EditDomain({
  domain,
  project,
  save,
  busy,
  close,
  show,
}: DomainProps & { domain?: Domain }) {
  const [v] = useState(project.version);
  const [draft, set] = useState(() => initialDomain(domain));
  const duplicate = project.domains?.some(
    (d) => d.name.toLowerCase() === draft.name.trim().toLowerCase() && d.id !== domain?.id,
  );
  return (
    <Editor
      title={domain ? tr('projects.domainSettings') : tr('projects.addDomain')}
      label={domain ? tr('projects.save') : tr('projects.createDomain')}
      busy={busy}
      close={close}
      disabled={!draft.name.trim() || duplicate}
      stale={project.version !== v}
      submit={() =>
        save(projectPath(project) + '/domains', {
          version: v,
          ...(domain
            ? { op: 'update', domainId: domain.id, fields: updateFields(draft) }
            : { op: 'create', items: [draft] }),
        })
      }
    >
      {duplicate && <small role="alert">{tr('projects.nameTakenCheckArchivedDomainsToo')}</small>}
      <DomainForm
        project={project}
        domain={domain}
        d={draft}
        change={(patch) => set({ ...draft, ...patch })}
      />
      {domain && (
        <button
          className="plain dm-knowledge"
          type="button"
          disabled={JSON.stringify(draft) !== JSON.stringify(initialDomain(domain))}
          onClick={() => show('memory:' + domain.id)}
        >
          <BookOpen size={16} />
          {tr('projects.manageKnowledge')} {domain.memories.length}
          {counter('entries')}
          {JSON.stringify(draft) !== JSON.stringify(initialDomain(domain)) ? (
            <small>{tr('projects.saveSettingsFirst')}</small>
          ) : (
            <ArrowRight size={16} />
          )}
        </button>
      )}
    </Editor>
  );
}

function Relocate({
  domain,
  board,
  project,
  close,
  save,
  busy,
}: DomainProps & { domain?: Domain; board?: Board }) {
  const [v] = useState(project.version);
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const destinations = projectDomains(project).filter(
    (d) => !d.archived && d.id !== (domain?.id ?? board?.domainId),
  );
  const children = board ? [board] : project.boards.filter((b) => b.domainId === domain?.id);
  const missingTarget = children.length > 0 && !destinations.some((d) => d.id === target);
  const duplicate =
    !missingTarget &&
    children.find((b) =>
      project.boards.some(
        (x) =>
          x.id !== b.id &&
          (x.domainId ?? '') === target &&
          b.name.toLowerCase() === x.name.toLowerCase(),
      ),
    );
  const blocked = children.some((b) => b.running);
  return (
    <Editor
      title={domain ? tr('projects.deleteDomain') : tr('projects.moveChannel')}
      label={domain ? tr('projects.deleteDomain') : tr('delivery.move')}
      destructive={!!domain}
      close={close}
      busy={busy}
      stale={project.version !== v}
      disabled={missingTarget || !!duplicate || blocked || (!!domain && name !== domain.name)}
      submit={() =>
        save(projectPath(project) + '/domains', {
          version: v,
          targetId: target || null,
          ...(domain
            ? { op: 'delete', domainId: domain.id, confirmName: name }
            : { op: 'move', boardId: board!.id }),
        })
      }
    >
      {domain ? (
        <p>
          <strong>{domain.name}</strong>
          {tr('projects.settingsAndKnowledgeEntriesToDelete')} {domain.memories.length}
          {tr('projects.channelsRetained')} {children.length}
          {tr('projects.allTaskHistoryWillRemain')}
        </p>
      ) : (
        <p>
          <strong>{board?.name}</strong>{' '}
          {tr('projects.tasksConversationsAndApprovalsMoveWithTheChannel')}
        </p>
      )}
      <p role="alert">
        {domain
          ? children.length
            ? tr('projects.unsentTasksCommentsAndRepliesHereAndIn')
            : tr('projects.unsentInstructionsInThisDomainWillBeDeleted')
          : movedDraftNotice()}
      </p>
      {!!children.length && !destinations.length && (
        <p role="alert">{tr('projects.addOrRestoreADestinationDomainFirst')}</p>
      )}
      {!!children.length && !!destinations.length && (
        <label>
          {tr('projects.destinationDomain')}
          <select required value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="" disabled>
              {tr('projects.selectADomain')}
            </option>
            {destinations.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {duplicate && (
        <p role="alert">
          {tr('projects.aChannelNamed')}
          {duplicate.name}
          {tr('projects.alreadyExistsHereRenameItOrChooseAnother')}
        </p>
      )}
      {byDomain(project, target)?.share && !duplicate && (
        <small>{tr('projects.theDestinationSharesAiContextThisWillApply')}</small>
      )}
      {blocked && <p role="alert">{tr('projects.waitForActiveTasksToFinishBeforeMoving')}</p>}
      {domain && (
        <label>
          {tr('projects.enterTheDomainNameToDeleteIt')}
          <input
            autoComplete="off"
            value={name}
            maxLength={60}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
      )}
    </Editor>
  );
}

export default function DomainManager(props: DomainProps) {
  const { edit, project, busy, save, close } = props;
  const [v] = useState(project.version);
  const [op, id, postId] = edit.split(':');
  const domain = byDomain(project, id);
  if (op === 'setup') return <Welcome {...props} />;
  if (op === 'suggest-domains') return <DomainIdeas {...props} />;
  if (op === 'new-domain') return <EditDomain {...props} />;
  if (op === 'move') {
    const board = project.boards.find((b) => b.id === id);
    if (board) return <Relocate {...props} board={board} />;
  }
  if (domain) {
    if (op === 'remove-domain') return <Relocate {...props} domain={domain} />;
    if (op === 'archive-domain') {
      const action = domain.archived ? tr('projects.restore') : tr('projects.archive');
      return (
        <Editor
          title={tr(domain.archived ? 'projects.restoreDomain' : 'projects.archiveDomain')}
          label={action}
          busy={busy}
          stale={v !== project.version}
          close={close}
          submit={() =>
            save(projectPath(project) + '/domains', {
              version: v,
              op: 'archive',
              domainId: id,
              archived: !domain.archived,
            })
          }
        >
          <p>
            ‘{domain.name}’
            {domain.archived
              ? tr('projects.canAcceptNewTasks')
              : tr('projects.willKeepItsChannelsAndHistoryRestoreIt')}
          </p>
        </Editor>
      );
    }
    if (!domain.archived && op === 'domain') return <EditDomain {...props} domain={domain} />;
    if (!domain.archived && op === 'memory')
      return <DomainKnowledge {...props} domain={domain} postId={postId} />;
  }
  return (
    <p role="alert">
      {tr('projects.itemNotFound')}{' '}
      <button className="link" onClick={close}>
        {tr('projects.backToList')}
      </button>
    </p>
  );
}
