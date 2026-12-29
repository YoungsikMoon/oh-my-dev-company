import { useId, useState, type ReactNode } from 'react';
import { Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import { icons, type Project } from '../../../packages/contracts/index.ts';
import { OfficeIcon } from './OfficeIcon';

export interface Actions {
  busy: boolean;
  save: (path: string, body: Record<string, unknown>) => Promise<boolean>;
}
export interface Area extends Actions {
  project: Project;
}

export const projectPath = (project: Project) => '/projects/' + encodeURIComponent(project.id);

interface FormProps {
  title: string;
  label: string;
  children: ReactNode;
  busy: boolean;
  close: () => void;
  submit: () => Promise<boolean>;
  closeOnSave?: boolean;
  error?: string;
  disabled?: boolean;
  destructive?: boolean;
  stale?: boolean;
  width?: 'xs' | 'sm' | 'md';
}

export function Editor({
  title,
  label,
  children,
  busy,
  close,
  submit,
  closeOnSave = true,
  error,
  disabled,
  destructive,
  stale,
  width = 'sm',
}: FormProps) {
  const id = useId();
  const [failed, setFailed] = useState(false);
  const blocked = busy || disabled || stale;
  return (
    <Dialog
      open
      fullWidth
      maxWidth={width}
      aria-labelledby={id}
      onClose={() => {
        if (!busy) close();
      }}
    >
      <DialogTitle id={id}>{title}</DialogTitle>
      <DialogContent>
        <form
          id={id + '-form'}
          aria-busy={busy}
          className="mg-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (blocked) return;
            setFailed(false);
            if (!(await submit())) setFailed(true);
            else if (closeOnSave) close();
          }}
        >
          <fieldset className="mg-fields" disabled={busy}>
            {children}
          </fieldset>
        </form>
      </DialogContent>
      {stale ? (
        <div className="problem" role="alert">
          {destructive
            ? '프로젝트 상태가 변경되었습니다. 창을 닫고 보관함을 다시 확인해 주세요.'
            : '편집 중 설정이 변경되었습니다. 작성한 내용을 복사한 뒤 창을 닫고 최신 설정을 다시 열어 주세요.'}
        </div>
      ) : (
        failed && (
          <div className="problem" role="alert">
            {error ||
              (destructive
                ? '창을 닫고 삭제 결과를 확인해 주세요.'
                : '저장 결과를 확인해 주세요. 작성한 내용은 그대로 남아 있습니다.')}
          </div>
        )
      )}
      <DialogActions className="mg-footer">
        <button type="button" className="outline" disabled={busy} onClick={close}>
          취소
        </button>
        <button
          className={destructive ? 'primary mg-delete' : 'primary'}
          type="submit"
          form={id + '-form'}
          disabled={blocked}
        >
          {label}
        </button>
      </DialogActions>
    </Dialog>
  );
}

const iconNames = {
  folder: '폴더',
  list: '목록',
  code: '코드',
  bug: '결함',
  search: '돋보기',
  palette: '팔레트',
  light: '전구',
  star: '별',
  box: '상자',
  book: '책',
};
export function IconPicker({ value, change }: { value: string; change: (icon: string) => void }) {
  return (
    <fieldset className="mg-icons">
      <legend>아이콘</legend>
      <div>
        {icons.map((icon) => (
          <button
            type="button"
            key={icon}
            className="icon"
            aria-label={iconNames[icon]}
            title={iconNames[icon]}
            onClick={() => change(icon)}
            aria-pressed={icon === value}
          >
            <OfficeIcon icon={icon} size={18} />
          </button>
        ))}
      </div>
    </fieldset>
  );
}

export function DeleteProjectDialog({
  project,
  stale,
  busy,
  close,
  save,
  blocked,
}: Area & { stale: boolean; close: () => void; blocked: boolean }) {
  const [name, setName] = useState('');
  return (
    <Editor
      title="프로젝트를 영구 삭제할까요?"
      label="영구 삭제"
      destructive
      width="xs"
      busy={busy}
      close={close}
      stale={stale}
      disabled={blocked || name !== project.name}
      submit={() =>
        save(projectPath(project) + '/delete', { version: project.version, confirmName: name })
      }
    >
      <p>
        <strong className="mg-delete-name">{project.name}</strong>의 모든 채널, 업무, 댓글, 보고서,
        실행 기록과 직원·AI 설정이 삭제됩니다. <strong>삭제 후에는 복원할 수 없습니다.</strong>
      </p>
      <p className="mg-text">PC의 원본 폴더와 파일, Git 이력은 그대로 남습니다.</p>
      <label>
        프로젝트 이름을 그대로 입력해 주세요.
        <input
          autoFocus
          required
          autoComplete="off"
          spellCheck={false}
          value={name}
          maxLength={60}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
    </Editor>
  );
}

export function ArchiveDialog({
  name,
  restore,
  busy,
  close,
  submit,
  stale,
  blockedReason,
  board = false,
}: {
  name: string;
  restore: boolean;
  busy: boolean;
  close: () => void;
  submit: () => Promise<boolean>;
  stale: boolean;
  blockedReason?: string;
  board?: boolean;
}) {
  const noun = board ? '채널' : '프로젝트';
  const action = restore ? '복원' : '보관';
  return (
    <Editor
      title={noun + (board ? '을 ' : '를 ') + action + '할까요?'}
      label={noun + ' ' + action}
      busy={busy}
      width="xs"
      close={close}
      submit={submit}
      stale={stale}
      disabled={!!blockedReason}
    >
      <p>
        <strong>「{name}」</strong>
        {restore
          ? '에서 다시 업무를 지시할 수 있습니다.'
          : '의 업무와 보고는 유지되며, 복원하기 전까지 새 업무를 지시할 수 없습니다.'}
      </p>
      {blockedReason && <p role="alert">{blockedReason}</p>}
    </Editor>
  );
}
