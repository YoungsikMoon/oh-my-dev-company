import { t } from './i18n.ts';
import { useId } from 'react';
import {
  ChevronRight,
  FileText,
  GitBranch,
  Globe,
  Images,
  MessagesSquare,
  Sparkles,
} from 'lucide-react';
import type { AiSettingsData, SkillAutomation } from '../../../packages/contracts/ai.ts';
import { defaultTurnBudget } from '../../../packages/contracts/index.ts';
import { extendedSkills, projectSkillOffer } from './skillOffer';
import './projectSkillAutomation.css';

const features = [
  {
    field: 'web',
    get title() {
      return t('tools.webResearch');
    },
    get detail() {
      return t('tools.sendSearchTermsBasedOnTheTitle');
    },
    icon: Globe,
  },
  {
    field: 'documents',
    get title() {
      return t('tools.documentGeneration');
    },
    get detail() {
      return t('tools.saveRequestedDocumentsToThisPcAfter');
    },
    icon: FileText,
  },
  {
    field: 'media',
    get title() {
      return t('tools.analyzeAttachedFrames');
    },
    get detail() {
      return t('tools.shareOnlyTheFramesYouAttachWith');
    },
    icon: Images,
  },
  {
    field: 'review',
    get title() {
      return t('tools.crossReview');
    },
    get detail() {
      return t('tools.requestAnotherReviewWhenADifferentPerspective');
    },
    icon: MessagesSquare,
  },
  {
    field: 'git',
    get title() {
      return t('tools.gitSummaryForSelectedFiles');
    },
    get detail() {
      return t('tools.useOnlyChangeStatisticsForSelectedGit');
    },
    icon: GitBranch,
  },
] as const;

export function ProjectSkillAutomation({
  data,
  projectId,
  edit,
  dirty,
  openTools,
  advanced,
}: {
  data: AiSettingsData;
  projectId: string;
  edit: (patch: Partial<AiSettingsData['project']>) => void;
  dirty?: boolean;
  openTools?: () => void;
  advanced?: () => void;
}) {
  const title = useId();
  const offer = projectSkillOffer(data, projectId);
  const { project } = data;
  const mode = extendedSkills(project) ? 'extended' : project.autoSkills ? 'basic' : 'off';
  const options = mode === 'extended' ? project.skillAutomation : undefined;
  const total = project.turnBudget ?? defaultTurnBudget;
  function changeMode(value: string) {
    const settings: SkillAutomation = {
      web: false,
      documents: false,
      media: false,
      review: false,
      git: false,
      extraCalls: 0,
    };
    edit({
      autoSkills: value !== 'off',
      skillAutomation: value === 'extended' ? settings : undefined,
    });
  }
  return (
    <div className="skill-automation" role="group" aria-labelledby={title}>
      <div className="sa-heading">
        <div>
          <strong id={title}>
            <Sparkles size={16} aria-hidden="true" />
            {t('tools.automaticSkillSelection')}
          </strong>
          <small>
            {mode === 'extended'
              ? t('tools.extendedAutomaticSelection')
              : mode === 'basic'
                ? t('tools.basicAutomaticSelection')
                : t('tools.assignmentsOnly')}
            {t('tools.allowedInProject')} {offer.eligible - offer.added}{' '}
            {t('tools.eligibleCount', { count: offer.eligible })}
          </small>
        </div>
        <div className="ai-row">
          <button
            className="outline"
            type="button"
            disabled={offer.applied || !offer.patch}
            onClick={() => offer.patch && edit(offer.patch)}
          >
            {offer.applied
              ? dirty
                ? t('tools.recommendationsSelected')
                : t('tools.recommendationsApplied')
              : t('tools.applyRecommendations')}
          </button>
          {openTools && (
            <button type="button" className="link" onClick={openTools}>
              {t('tools.details')}
              <ChevronRight size={14} />
            </button>
          )}
        </div>
      </div>
      <div className="sa-description">
        {offer.eligible > 0 ? (
          <p>
            {t('tools.allowGloballyApprovedOrProjectSpecificSkills', { count: offer.eligible })}
            {offer.added > 0 ? t('tools.added', { count: offer.added }) : ''}
            {t('tools.onlyOneSourceIsSelectedPerName')}
            {offer.unique < offer.eligible ? t('tools.unique', { count: offer.unique }) : ''}.
          </p>
        ) : (
          <p>{t('tools.noRecommendationsYetScanUnderToolsAnd')}</p>
        )}
        <p>
          <strong>{t('tools.savingRecommendationsAlsoEnablesWebResearch')}</strong>{' '}
          {t('tools.researchMaySendSearchTermsDerivedFrom')}
          {openTools
            ? t('tools.turnOffWebResearchInDetailsTo')
            : t('tools.turnOffWebResearchBelowToOpt')}
        </p>
        <p>{t('tools.alsoEnablesDocumentGenerationFrameAnalysisCross')}</p>
      </div>
      {!!offer.review && (
        <small>{t('tools.excludedFromBulkApprovalDueToChanges', { count: offer.review })}</small>
      )}
      {!!offer.overflow && (
        <p role="alert">
          {t('tools.overThePermissionLimitByRevokeExisting', { count: offer.overflow })}
        </p>
      )}
      {!openTools && (
        <>
          <div className="sa-mode">
            <label>
              {t('tools.skillSelection')}
              <select value={mode} onChange={(e) => changeMode(e.target.value)}>
                <option value="off">{t('tools.assignmentsOnly')}</option>
                <option value="basic">{t('tools.basicAutomaticSelection')}</option>
                <option value="extended">{t('tools.extendedAutomaticSelection')}</option>
              </select>
            </label>
            <small>
              {mode === 'off'
                ? t('tools.useOnlySkillsAssignedDirectlyToEach')
                : mode === 'basic'
                  ? t('tools.automaticallyChooseFullyAvailableSkillsOnlyAssign')
                  : t('tools.chooseUpToTwoProjectApprovedSkills')}
              {t('tools.automaticSelectionUsesOneSourcePerName')}
            </small>
          </div>
          {options && (
            <>
              <div className="sa-features">
                {features.map(({ field, title, detail, icon: Icon }) => (
                  <label className="ai-check" key={field}>
                    <input
                      type="checkbox"
                      checked={!!options[field]}
                      onChange={(e) =>
                        edit({ skillAutomation: { ...options, [field]: e.target.checked } })
                      }
                    />
                    <span>
                      <strong>
                        <Icon size={14} aria-hidden="true" />
                        {title}
                      </strong>
                      <small>{detail}</small>
                    </span>
                  </label>
                ))}
              </div>
              <div className="sa-mode">
                <label>
                  {t('tools.extraCallLimit')}
                  <select
                    value={options.extraCalls}
                    onChange={(e) =>
                      edit({ skillAutomation: { ...options, extraCalls: Number(e.target.value) } })
                    }
                  >
                    {[0, 1, 2, 3].map((n) => (
                      <option key={n} value={n}>
                        {n ? t('tools.upTo', { count: n }) : t('tools.label0NoExtraCalls')}
                      </option>
                    ))}
                  </select>
                </label>
                <small>
                  {t('tools.sharedByWebResearchAndCrossReview', { count: total })}
                  {advanced && (
                    <button type="button" className="link" onClick={advanced}>
                      {t('tools.changeTaskLimit')}
                    </button>
                  )}
                </small>
              </div>
              {(options.web || options.review) && (!options.extraCalls || total <= 3) && (
                <p className="ai-warn">
                  {t('tools.theCurrentLimitsLeaveNoExtraCalls')}
                  {total <= 3
                    ? t('tools.setTheTaskLimitToAtLeast')
                    : t('tools.allowAtLeastOneExtraCall')}
                </p>
              )}
              <small>{t('tools.sharingMaterialsRequiresSeparateConsentGitAnd')}</small>
            </>
          )}
        </>
      )}
    </div>
  );
}
