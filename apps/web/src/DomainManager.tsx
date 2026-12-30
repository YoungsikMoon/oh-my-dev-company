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
      <DialogTitle id="dm-welcome">어떻게 시작할까요?</DialogTitle>
      <DialogContent className="dm-welcome">
        <p>{project.name} 프로젝트를 등록했습니다.</p>
        <button onClick={() => show('suggest-domains')}>
          <Sparkles />
          <span>
            AI 추천으로 구성하기<small>공유할 자료를 확인하고 도메인과 채널을 추천받습니다.</small>
          </span>
          <ArrowRight />
        </button>
        <button onClick={finishSetup}>
          <List />
          <span>
            {simple ? '간단하게 시작하기' : '선택한 채널로 시작하기'}
            <small>
              {simple
                ? '기본 도메인의 일반 업무 채널에서 시작합니다.'
                : '기본 도메인에 만든 채널을 그대로 사용합니다.'}
            </small>
          </span>
          <ArrowRight />
        </button>
        <button onClick={close}>
          <FolderPlus />
          <span>
            직접 구성하기<small>도메인을 추가하고 채널을 정리합니다.</small>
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
      title={domain ? '도메인 설정' : '도메인 추가'}
      label={domain ? '저장' : '도메인 만들기'}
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
      {duplicate && (
        <small role="alert">이미 사용 중인 이름입니다. 보관된 도메인도 확인해 주세요.</small>
      )}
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
          업무 지식 관리 · {domain.memories.length}건
          {JSON.stringify(draft) !== JSON.stringify(initialDomain(domain)) ? (
            <small>설정을 먼저 저장하세요.</small>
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
      title={domain ? '도메인 삭제' : '채널 이동'}
      label={domain ? '도메인 삭제' : '이동'}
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
          <strong>{domain.name}</strong>의 설정과 업무 지식 {domain.memories.length}건을 삭제합니다.
          하위 채널 {children.length}개와 모든 업무 기록은 유지됩니다.
        </p>
      ) : (
        <p>
          <strong>{board?.name}</strong> 채널의 업무와 대화, 승인 내역도 함께 이동합니다.
        </p>
      )}
      <p role="alert">
        {domain
          ? children.length
            ? '이 도메인과 하위 채널의 미전송 지시·댓글·답글 초안은 삭제됩니다. 필요한 글은 먼저 복사하세요.'
            : '이 도메인의 미전송 지시 초안은 삭제됩니다. 필요한 글은 먼저 복사하세요.'
          : movedDraftNotice}
      </p>
      {!!children.length && !destinations.length && (
        <p role="alert">채널을 옮길 다른 도메인을 먼저 추가하거나 복원해 주세요.</p>
      )}
      {!!children.length && !!destinations.length && (
        <label>
          채널을 옮길 도메인
          <select required value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="" disabled>
              도메인 선택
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
          이 위치에는 ‘{duplicate.name}’ 채널이 있습니다. 이름을 바꾸거나 다른 위치를 선택하세요.
        </p>
      )}
      {byDomain(project, target)?.share && !duplicate && (
        <small>선택한 도메인에서 AI 맥락을 공유합니다. 이동한 채널에도 이 설정이 적용됩니다.</small>
      )}
      {blocked && <p role="alert">진행 중인 업무가 끝난 뒤 이동할 수 있습니다.</p>}
      {domain && (
        <label>
          삭제하려면 도메인 이름을 입력하세요.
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
      const action = domain.archived ? '복원' : '보관';
      return (
        <Editor
          title={'도메인을 ' + action + '할까요?'}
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
              ? '에서 새 업무를 지시할 수 있습니다.'
              : '의 채널과 업무 기록은 유지됩니다. 복원할 때까지 새 업무를 지시할 수 없습니다.'}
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
      항목을 찾을 수 없습니다.{' '}
      <button className="link" onClick={close}>
        목록으로
      </button>
    </p>
  );
}
