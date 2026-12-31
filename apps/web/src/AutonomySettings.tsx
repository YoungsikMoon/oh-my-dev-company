import { useId } from 'react';
import { ExternalLink, Workflow } from 'lucide-react';
import type { AiSettingsData, AutonomyPolicy } from '../../../packages/contracts/ai.ts';
import { t } from './i18n.ts';
import { autonomyDraft, editAutonomy, recommendAutonomy } from './autonomyDraft.ts';

const steps = ['discover', 'share', 'parallel', 'repair', 'review', 'commit'] as const;

type Props = {
  value?: AutonomyPolicy;
  change: (next: AutonomyPolicy) => void;
  project?: {
    data: AiSettingsData;
    hasFolder: boolean;
    locked: boolean;
    openGlobal: () => void;
  };
};

export function AutonomySettings({ value: saved, change, project }: Props) {
  const value = autonomyDraft(saved);
  const id = useId();
  const limit = project?.data.system.autonomy;
  const allowed = !project || !!limit?.enabled;
  const ready = value.share && value.review && value.commit;
  const prerequisite =
    project &&
    (!project.hasFolder
      ? t('ade.folderRequired')
      : !project.data.project.enabled
        ? t('ade.sharingRequired')
        : '');
  const missingDiscovery =
    project && !value.discover && project.data.project.discoveryFolders?.some((s) => s.trim());

  function option(key: keyof AutonomyPolicy, label: string, detail?: string, blocked = false) {
    const description = id + key;
    return (
      <div key={key}>
        <label className="ai-check">
          <input
            type="checkbox"
            checked={value[key]}
            disabled={blocked || (!value[key] && !!project && !limit?.[key])}
            aria-describedby={detail ? description : key === 'enabled' ? id + 'privacy' : undefined}
            onChange={(event) => change(editAutonomy(value, key, event.target.checked, !!project))}
          />
          {label}
        </label>
        {detail && <small id={description}>{detail}</small>}
      </div>
    );
  }
  return (
    <section className="ade-settings">
      <div className="ai-row">
        <h2>
          <Workflow size={17} aria-hidden />
          {t('ade.title')}
        </h2>
        {project && (
          <button
            type="button"
            className="link"
            aria-haspopup="dialog"
            disabled={project.locked}
            onClick={project.openGlobal}
          >
            {t('ade.global')}
            <ExternalLink size={14} aria-hidden />
          </button>
        )}
      </div>
      <p className="mg-text">
        {project
          ? !allowed
            ? t('ade.globalRequired')
            : value.inherit
              ? t('ade.inherited')
              : t('ade.limit')
          : t('ade.scope')}
      </p>
      {allowed && prerequisite && (
        <p role="status" className="ai-note">
          {prerequisite}
        </p>
      )}
      {((allowed && !prerequisite) || value.enabled) && (
        <>
          <p className="ai-note" id={id + 'privacy'}>
            {t('ade.privacy')}
          </p>
          <div className="ai-row">
            {option('enabled', project ? t('ade.enableProject') : t('ade.enable'))}
            <button
              type="button"
              className="outline"
              disabled={!allowed}
              aria-describedby={id + 'recommend'}
              onClick={() => change(recommendAutonomy(value, limit))}
            >
              {t('ade.recommend')}
            </button>
          </div>
          <small id={id + 'recommend'}>{t('ade.recommendHint')}</small>
          <fieldset disabled={!value.enabled || !allowed} aria-label={t('ade.steps')}>
            <div className="ade-steps">{steps.map((step) => option(step, t(`ade.${step}`)))}</div>
            <small>{t('ade.required')}</small>
            {!project &&
              option(
                'inherit',
                t('ade.inherit'),
                t('ade.inheritHint'),
                !value.discover || !value.share,
              )}
            {option('apply', t('ade.apply'), t('ade.applyHint'), !ready)}
          </fieldset>
          {value.enabled && !prerequisite && (missingDiscovery || !ready) && (
            <p className="ai-warn" role="status">
              {missingDiscovery ? t('ade.discoveryRequired') : t('ade.incomplete')}
            </p>
          )}
          <p className="mg-text">{project ? t('ade.projectRevoke') : t('ade.revoke')}</p>
        </>
      )}
    </section>
  );
}
