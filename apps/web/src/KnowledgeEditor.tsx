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
  if (op === 'reset') return ['파일 분석 기록을 초기화할까요?', '초기화'];
  if (op === 'delete') return ['기억을 삭제할까요?', '기억 삭제'];
  if (op === 'dismiss') return ['이 제안을 거절할까요?', '제안 거절'];
  if (proposal) return ['AI 기억 제안 검토', '승인하고 저장'];
  if (merge) return ['유사한 기억 통합', '통합하고 저장'];
  return [memory ? '기억 수정' : '기억 추가', '기억 저장'];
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
      {stale && (
        <p role="alert">
          기록이 변경되었습니다. 작성 중인 내용은 복사한 뒤 창을 닫고 다시 확인해 주세요.
        </p>
      )}
      {op === 'reset' ? (
        <p>
          <strong>{project.name}</strong>의 파일 분석 기록을 삭제하고 근거 업무에 연결된 기억은 AI
          공유를 끕니다. 기억 내용과 업무, 원본 파일은 유지됩니다.
        </p>
      ) : op === 'delete' ? (
        <>
          <p>
            <strong>{project.name}</strong>에 저장한 아래 기억을 삭제합니다. 이전 업무의 보고와
            대화는 남습니다.
          </p>
          <p className="know-copy">{memory?.text}</p>
        </>
      ) : op === 'dismiss' ? (
        <>
          <p>기억으로 저장하지 않습니다. 근거 업무와 보고서는 남습니다.</p>
          <p className="know-copy">{proposal?.text}</p>
        </>
      ) : (
        <>
          {draft.sourcePostId && (
            <div className="know-copy">
              <b>근거 업무</b>　{source?.title ?? '이전 업무'}
              {proposal || memory ? (
                <MemoryEvidence item={(proposal ?? memory)!} />
              ) : (
                <>
                  <br />
                  <small>
                    다음 업무에 필요한 내용만 직접 적어 주세요. 보고서 전체를 복사하지 않습니다.
                  </small>
                </>
              )}
            </div>
          )}
          {needsRefresh && (
            <p className="know-stale">
              파일 구조를 다시 분석한 뒤 근거를 확인해야 공유할 수 있습니다.
            </p>
          )}
          {!!(proposal ?? latest)?.conflictIds?.length && (
            <p className="know-stale">
              상충하는 기억이 있어 공유를 중지했습니다. 내용을 정리하고 다시 열어 공유 대상을
              선택하세요.
            </p>
          )}
          {merge && (
            <div className="know-copy">
              <b>함께 통합할 기억</b>
              <p>{merge.text}</p>저장하면 이 항목은 삭제됩니다. 아래에 남길 내용을 작성하세요.
            </div>
          )}
          <label>
            적용 범위
            <select
              disabled={scopeLocked(draft, memory)}
              value={memoryScope(draft)}
              onChange={(e) => update(moveMemory(draft, e.target.value, memory))}
            >
              <option value="project">프로젝트 전체</option>
              {!!draft.domainId && !selectedDomain && (
                <option value={'domain:' + draft.domainId} disabled>
                  사용할 수 없는 도메인
                </option>
              )}
              <optgroup label="도메인">
                {project.domains
                  ?.filter((d) => !d.archived)
                  .map((d) => (
                    <option key={d.id} value={'domain:' + d.id}>
                      {d.name}
                    </option>
                  ))}
              </optgroup>
              {!!draft.postId && !current && (
                <option value={'post:' + draft.postId}>기존 업무에만 적용</option>
              )}
              {!!histories.length && (
                <optgroup label="개별 업무">
                  {histories.map((p) => (
                    <option key={p.postId} value={'post:' + p.postId}>
                      {p.title}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            {invalid && <small role="alert">새 적용 범위를 선택하세요.</small>}
          </label>
          <label>
            기억할 내용
            <textarea
              value={draft.text}
              rows={4}
              maxLength={420}
              placeholder="예) 주문 취소 후 목록으로 돌아갈 때 검색 조건과 페이지를 유지합니다."
              onChange={(e) => {
                review(false);
                update({
                  ...draft,
                  text: e.target.value,
                  ...(memory?.expired && { renew: false, shareAI: false, shareAgent: false }),
                });
              }}
            />
            <small>암호, 인증 키, 개인정보는 적지 마세요. · {draft.text.length}/420</small>
          </label>

          {proposal && (
            <label className="mg-toggle know-review">
              <input
                type="checkbox"
                checked={reviewed}
                onChange={(e) => review(e.target.checked)}
              />
              근거 업무와 제안 내용을 확인했습니다.
            </label>
          )}
          {merge && (
            <label className="mg-toggle know-review">
              <input
                type="checkbox"
                checked={reviewed}
                onChange={(e) => review(e.target.checked)}
              />
              위 내용으로 두 기억을 통합합니다.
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
              만료된 기억의 내용이 유효한지 다시 확인했습니다.
            </label>
          )}
          <fieldset className="know-access">
            <legend>공유 대상</legend>
            <label className="mg-toggle">
              <input
                type="checkbox"
                disabled={sharingLocked}
                checked={shareAI}
                onChange={(e) => update({ ...draft, shareAI: e.target.checked })}
              />
              AI 직원이 관련 업무에서 참고
            </label>
            <p className="mg-text">
              {sourceLocked
                ? memory
                  ? '저장된 근거를 확인할 수 없습니다. 근거 업무와 분석한 파일을 다시 확인하세요.'
                  : source?.verified
                    ? '근거 업무의 참고·변경 파일이 모두 분석된 경우에만 공유할 수 있습니다.'
                    : '검증을 마친 실제 업무만 AI에 공유할 수 있습니다. 개발 업무는 원본 반영도 필요합니다.'
                : '선택하면 자료 전송과 공유가 허용된 관련 업무에서 이 내용을 OpenAI로 보낼 수 있습니다.'}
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
                  외부 AI 조회 허용
                </label>
                <p className="mg-text">
                  이 프로젝트에 연결한 외부 AI가 CLI·MCP를 통해 읽을 수 있습니다.
                </p>
              </>
            ) : (
              <p className="mg-text">
                외부 AI에는 근거 업무가 없는 프로젝트 전체 기억만 공유할 수 있습니다.
              </p>
            )}
            {!shareAgent && !shareAI && <p className="know-local">현재 이 PC에만 저장합니다.</p>}
          </fieldset>
        </>
      )}
    </Editor>
  );
}
