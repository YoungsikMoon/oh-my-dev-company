import { t as tr } from './i18n.ts';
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
            ? tr('projects.projectStatusChangedCloseThisWindowAndCheck')
            : tr('projects.settingsChangedDuringEditingCopyYourWorkClose')}
        </div>
      ) : (
        failed && (
          <div className="problem" role="alert">
            {error ||
              (destructive
                ? tr('projects.closeThisWindowAndCheckTheDeletionResult')
                : tr('projects.checkWhetherYourChangesWereSavedYourText'))}
          </div>
        )
      )}
      <DialogActions className="mg-footer">
        <button type="button" className="outline" disabled={busy} onClick={close}>
          {tr('tasks.cancel')}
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
  get folder() {
    return tr('projects.folder');
  },
  get list() {
    return tr('projects.list');
  },
  get code() {
    return tr('projects.code');
  },
  get bug() {
    return tr('projects.bug');
  },
  get search() {
    return tr('projects.search');
  },
  get palette() {
    return tr('projects.palette');
  },
  get light() {
    return tr('projects.lightBulb');
  },
  get star() {
    return tr('projects.star');
  },
  get box() {
    return tr('projects.box');
  },
  get book() {
    return tr('projects.book');
  },
};
export function IconPicker({ value, change }: { value: string; change: (icon: string) => void }) {
  return (
    <fieldset className="mg-icons">
      <legend>{tr('projects.icon')}</legend>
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
      title={tr('projects.deleteThisProjectPermanently')}
      label={tr('projects.deletePermanently')}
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
        <strong className="mg-delete-name">{project.name}</strong>
        {tr('projects.allChannelsTasksCommentsReportsRunHistoryTeam')}{' '}
        <strong>{tr('projects.thisCannotBeUndone')}</strong>
      </p>
      <p className="mg-text">{tr('projects.localSourceFilesFoldersAndGitHistoryWill')}</p>
      <label>
        {tr('projects.typeTheExactProjectName')}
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
  const noun = board ? tr('projects.channel') : tr('projects.project');
  const action = restore ? tr('projects.restore') : tr('projects.archive');
  return (
    <Editor
      title={tr(
        board
          ? restore
            ? 'projects.restoreChannel'
            : 'projects.archiveChannel'
          : restore
            ? 'projects.restoreProject'
            : 'projects.archiveProject',
      )}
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
          ? tr('projects.willAcceptNewTasksAgain')
          : tr('projects.willKeepItsTasksAndReportsRestoreIt')}
      </p>
      {blockedReason && <p role="alert">{blockedReason}</p>}
    </Editor>
  );
}
