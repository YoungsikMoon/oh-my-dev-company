import { t as tr } from './i18n.ts';
import { useState } from 'react';
import type { Project } from '../../../packages/contracts/index.ts';
import type {
  KnowledgeInput,
  KnowledgeView,
  KnowledgeMemory,
  MemorySuggestion,
} from '../../../packages/contracts/knowledge.ts';
import { Editor } from './ManagementForms';
import {
  canShareWithAgent,
  canMergeMemory,
  memoryDraft,
  memoryScope,
  scopeLocked,
  memorySharingLocked,
  moveMemory,
  proposalDraft,
  hideMemory,
} from './knowledgeView';
import { MemoryEvidence } from './MemoryReview';

export type Write = Exclude<KnowledgeInput, { op: 'read' }>;
export type Save = (input: Write) => Promise<boolean>;
export type Edit = {
  op: 'save' | 'delete' | 'reset' | 'dismiss';
  memory?: KnowledgeMemory;
  merge?: KnowledgeMemory;
  proposal?: MemorySuggestion;
  sourcePostId?: string;
  revision: number;
};
type Props = {
  project: Project;
  data: KnowledgeView;
  editing: Edit;
  busy: boolean;
  disabled: boolean;
  close: () => void;
  save: Save;
  error: string;
};

function action({ op, proposal, memory, merge }: Edit) {
  if (op === 'reset') return [tr('projects.resetFileAnalysisHistory'), tr('projects.reset')];
  if (op === 'delete') return [tr('projects.deleteMemory'), tr('projects.deleteMemory2')];
  if (op === 'dismiss')
    return [tr('projects.rejectThisSuggestion'), tr('projects.rejectSuggestion')];
  if (proposal) return [tr('projects.reviewSuggestedMemory'), tr('projects.approveAndSave')];
  if (merge) return [tr('projects.mergeSimilarMemories'), tr('projects.mergeAndSave')];
  return [memory ? tr('projects.editMemory') : tr('projects.addMemory'), tr('projects.saveMemory')];
}

export function KnowledgeEditor({
  project,
  data,
  editing,
  busy,
  disabled,
  close,
  save,
  error,
}: Props) {
  const { memory, revision, op, proposal, merge } = editing;
  const [draft, update] = useState(() => {
    if (proposal) return proposalDraft(revision, proposal);
    if (memory && merge) return { ...hideMemory(revision, memory), mergeId: merge.id };
    return memoryDraft(revision, memory, editing.sourcePostId);
  });
  const [reviewed, review] = useState(false);
  const selectedDomain = project.domains?.find((d) => d.id === draft.domainId && !d.archived);
  const histories = data.history;
  const source = histories.find((item) => item.postId === draft.sourcePostId);
  const current = histories.find((item) => item.postId === draft.postId);
  const latest = memory && data.memories.find((m) => m.id === memory.id);
  const duplicate = merge && data.memories.find((m) => m.id === merge.id);
  const stale =
    revision !== data.revision ||
    (!!memory &&
      (latest?.stale !== memory.stale ||
        latest?.expired !== memory.expired ||
        latest?.sourceVerified !== memory.sourceVerified)) ||
    (!!merge && (!latest || !duplicate || !canMergeMemory(latest, duplicate))) ||
    (!!proposal &&
      !data.suggestions?.some(
        (item) => item.postId === proposal.postId && item.stamp === proposal.stamp,
      ));
  const invalid = !!draft.domainId && !selectedDomain;
  const needsRefresh = !!draft.sourcePostId && data.stale;
  const sourceLocked =
    !!draft.sourcePostId &&
    (memory ? !latest?.sourceVerified : !source?.verified || !source.covered);
  const sharingLocked =
    memorySharingLocked(proposal ?? latest, !!draft.renew) || needsRefresh || sourceLocked;
  const shareAI = draft.shareAI && !sharingLocked;
  const shareAgent = draft.shareAgent && !sharingLocked && canShareWithAgent(draft);
  const [title, label] = action(editing);
  const submit = () => {
    if (op === 'delete' && memory) return save({ op, id: memory.id, revision });
    if (op === 'dismiss' && proposal)
      return save({ op, sourcePostId: proposal.postId, proposalStamp: proposal.stamp, revision });
    if (op === 'reset') return save({ op, revision });
    return save({ ...draft, text: draft.text.trim(), shareAI, shareAgent });
  };
  return (
    <Editor
      title={title}
      label={label}
      close={close}
      busy={busy}
      submit={submit}
      error={error}
      destructive={op !== 'save'}
      disabled={
        disabled ||
        stale ||
        (op === 'save' &&
          (invalid ||
            !draft.text.trim() ||
            draft.text.length > 420 ||
            (!!memory?.expired && !draft.renew) ||
            (!!(proposal || merge) && !reviewed) ||
            needsRefresh ||
            (!!proposal && sourceLocked)))
      }
    >
      {stale && <p role="alert">{tr('projects.thisRecordChangedCopyYourDraftCloseThis')}</p>}
      {op === 'reset' ? (
        <p>
          <strong>{project.name}</strong>
          {tr('projects.clearFileAnalysisAndStopSharingRelatedTask')}
        </p>
      ) : op === 'delete' ? (
        <>
          <p>
            <strong>{project.name}</strong>
            {tr('projects.deleteTheMemoryBelowPastReportsAndConversations')}
          </p>
          <p className="know-copy">{memory?.text}</p>
        </>
      ) : op === 'dismiss' ? (
        <>
          <p>{tr('projects.thisWontBeSavedAsMemoryTheSource')}</p>
          <p className="know-copy">{proposal?.text}</p>
        </>
      ) : (
        <>
          {draft.sourcePostId && (
            <div className="know-copy">
              <b>{tr('projects.sourceTask')}</b>　{source?.title ?? tr('projects.previousTask')}
              {proposal || memory ? (
                <MemoryEvidence item={(proposal ?? memory)!} />
              ) : (
                <>
                  <br />
                  <small>{tr('projects.writeOnlyWhatFutureTasksNeedAvoidCopying')}</small>
                </>
              )}
            </div>
          )}
          {needsRefresh && (
            <p className="know-stale">
              {tr('projects.reanalyzeTheFileStructureAndVerifyTheEvidence')}
            </p>
          )}
          {!!(proposal ?? latest)?.conflictIds?.length && (
            <p className="know-stale">
              {tr('projects.sharingPausedDueToConflictingMemoriesResolveConflicts')}
            </p>
          )}
          {merge && (
            <div className="know-copy">
              <b>{tr('projects.memoriesToMerge')}</b>
              <p>{merge.text}</p>
              {tr('projects.savingRemovesThisEntryWriteWhatYouWant')}
            </div>
          )}
          <label>
            {tr('projects.scope')}
            <select
              disabled={scopeLocked(draft, memory)}
              value={memoryScope(draft)}
              onChange={(e) => update(moveMemory(draft, e.target.value, memory))}
            >
              <option value="project">{tr('projects.entireProject')}</option>
              {!!draft.domainId && !selectedDomain && (
                <option value={'domain:' + draft.domainId} disabled>
                  {tr('projects.unavailableDomain')}
                </option>
              )}
              <optgroup label={tr('projects.domain')}>
                {project.domains
                  ?.filter((d) => !d.archived)
                  .map((d) => (
                    <option key={d.id} value={'domain:' + d.id}>
                      {d.name}
                    </option>
                  ))}
              </optgroup>
              {!!draft.postId && !current && (
                <option value={'post:' + draft.postId}>{tr('projects.existingTaskOnly')}</option>
              )}
              {!!histories.length && (
                <optgroup label={tr('projects.individualTask')}>
                  {histories.map((p) => (
                    <option key={p.postId} value={'post:' + p.postId}>
                      {p.title}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            {invalid && <small role="alert">{tr('projects.chooseANewScope')}</small>}
          </label>
          <label>
            {tr('projects.whatToRemember')}
            <textarea
              value={draft.text}
              rows={4}
              maxLength={420}
              placeholder={tr('projects.keepFiltersAndPageWhenReturningToThe')}
              onChange={(e) => {
                review(false);
                update({
                  ...draft,
                  text: e.target.value,
                  ...(memory?.expired && { renew: false, shareAI: false, shareAgent: false }),
                });
              }}
            />
            <small>
              {tr('projects.leaveOutPasswordsKeysAndPersonalInformation')} {draft.text.length}/420
            </small>
          </label>

          {proposal && (
            <label className="mg-toggle know-review">
              <input
                type="checkbox"
                checked={reviewed}
                onChange={(e) => review(e.target.checked)}
              />
              {tr('projects.iReviewedTheSourceTaskAndSuggestion')}
            </label>
          )}
          {merge && (
            <label className="mg-toggle know-review">
              <input
                type="checkbox"
                checked={reviewed}
                onChange={(e) => review(e.target.checked)}
              />
              {tr('projects.mergeBothMemoriesUsingThisText')}
            </label>
          )}
          {memory?.expired && (
            <label className="mg-toggle know-renew">
              <input
                type="checkbox"
                checked={!!draft.renew}
                onChange={(e) =>
                  update({ ...draft, renew: e.target.checked, shareAI: false, shareAgent: false })
                }
              />
              {tr('projects.iConfirmedTheExpiredMemoryIsStillValid')}
            </label>
          )}
          <fieldset className="know-access">
            <legend>{tr('projects.sharing')}</legend>
            <label className="mg-toggle">
              <input
                type="checkbox"
                disabled={sharingLocked}
                checked={shareAI}
                onChange={(e) => update({ ...draft, shareAI: e.target.checked })}
              />
              {tr('projects.useForRelatedAiTasks')}
            </label>
            <p className="mg-text">
              {sourceLocked
                ? memory
                  ? tr('projects.evidenceUnavailableCheckTheSourceTaskAndAnalyzed')
                  : source?.verified
                    ? tr('projects.sharingRequiresAnalysisOfAllReferencedAndChanged')
                    : tr('projects.shareOnlyVerifiedRealTasksDevelopmentChangesMust')
                : tr('projects.allowSendingThisToOpenaiForRelatedTasks')}
            </p>
            {canShareWithAgent(draft) ? (
              <>
                <label className="mg-toggle">
                  <input
                    type="checkbox"
                    disabled={sharingLocked}
                    checked={shareAgent}
                    onChange={(e) => update({ ...draft, shareAgent: e.target.checked })}
                  />
                  {tr('projects.allowExternalAiAccess')}
                </label>
                <p className="mg-text">{tr('projects.externalAiConnectedToThisProjectCanRead')}</p>
              </>
            ) : (
              <p className="mg-text">{tr('projects.externalAiCanOnlyAccessProjectWideMemories')}</p>
            )}
            {!shareAgent && !shareAI && (
              <p className="know-local">{tr('projects.savedOnThisPcOnly')}</p>
            )}
          </fieldset>
        </>
      )}
    </Editor>
  );
}
