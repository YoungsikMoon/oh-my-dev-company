import { t } from './i18n.ts';
import { Cpu } from 'lucide-react';
import type { AiModel, AiPolicy } from '../../../packages/contracts/ai.ts';

type Preference = Pick<AiPolicy, 'model' | 'effort'>;

const effortLabels: Record<string, string> = {
  get none() {
    return t('tools.none');
  },
  get minimal() {
    return t('tools.minimal');
  },
  get low() {
    return t('tools.low');
  },
  get medium() {
    return t('tools.medium');
  },
  get high() {
    return t('tools.high');
  },
  get xhigh() {
    return t('tools.extraHigh');
  },
};

function effortLabel(id: string) {
  return effortLabels[id] ? `${effortLabels[id]} (${id})` : id;
}

export function AiModelSettings({
  models,
  inherited,
  value,
  change,
  restriction,
}: {
  models: AiModel[];
  inherited: AiPolicy[];
  value: Preference;
  change: (next: Preference) => void;
  restriction?: { ids: string[]; change: (ids: string[]) => void };
}) {
  const ids = restriction?.ids ?? [];
  const allowed = (id: string) =>
    inherited.every(({ models }) => !models.length || models.includes(id));
  const options = models.filter(
    (m) => m.efforts.length && allowed(m.id) && (!ids.length || ids.includes(m.id)),
  );
  const inheritedModel = inherited.find((policy) => policy.model)?.model;
  const inheritedEffort = inherited.find((policy) => policy.effort)?.effort;
  const model = value.model || inheritedModel;
  const effort = value.effort || inheritedEffort;
  const selected = options.find((m) => m.id === model);
  const efforts = selected?.efforts ?? [...new Set(options.flatMap((m) => m.efforts))];
  const staleModel = !!model && !selected;
  const staleEffort = !!effort && !efforts.includes(effort);

  return (
    <section>
      <h2>
        <Cpu size={17} /> {t('tools.aiModelAndReasoningEffort')}
      </h2>
      <p className="mg-text">{t('tools.automaticSelectionUsesAllowedModelsAndSupported')}</p>
      <div className="mg-pair">
        <label>
          {t('tools.preferredModel')}
          <select
            value={value.model}
            disabled={!options.length && !value.model}
            onChange={(e) => change({ model: e.target.value, effort: '' })}
          >
            <option value="">
              {inheritedModel
                ? t('tools.inherited', { model: inheritedModel })
                : t('tools.automatic')}
            </option>
            {value.model && staleModel && (
              <option value={value.model}>
                {t('tools.recheckRequired', { model: value.model })}
              </option>
            )}
            {options.map((m) => (
              <option value={m.id} key={m.id}>
                {m.name}
                {m.isDefault ? t('tools.default') : ''}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('tools.reasoningEffort')}
          <select
            value={value.effort}
            disabled={!efforts.length && !value.effort}
            onChange={(e) => change({ model: value.model, effort: e.target.value })}
          >
            <option value="">
              {inheritedEffort
                ? t('tools.inherited', { model: effortLabel(inheritedEffort) })
                : t('tools.automatic')}
            </option>
            {value.effort && staleEffort && (
              <option value={value.effort}>
                {t('tools.recheckRequired', { model: value.effort })}
              </option>
            )}
            {efforts.map((id) => (
              <option value={id} key={id}>
                {effortLabel(id)}
                {id === selected?.defaultEffort ? t('tools.default') : ''}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!models.length ? (
        <p className="ai-note">
          {inherited.length
            ? t('tools.checkTheCodexConnectionUnderSettingsAi')
            : t('tools.checkTheCodexConnectionAboveToSee')}
        </p>
      ) : !options.length || staleModel || staleEffort ? (
        <p className="ai-warn">{t('tools.chooseAnotherModelOrReasoningLevelWithin')}</p>
      ) : null}
      {restriction && (models.length > 0 || ids.length > 0) && (
        <details>
          <summary>
            {t('tools.allowedModels')}{' '}
            {ids.length
              ? t('tools.selected', { count: ids.length })
              : inherited.length
                ? t('tools.allGloballyAllowedModels')
                : t('tools.allSupportedModels')}
          </summary>
          <p className="mg-text">
            {inherited.length ? t('tools.useAllAllowedModels') : t('tools.useAllSupportedModels')}
          </p>
          <div className="ai-models">
            {[...new Set([...models.map((m) => m.id), ...ids])].map((id) => {
              const model = models.find((m) => m.id === id);
              const checked = ids.includes(id);
              return (
                <label className="ai-check" key={id}>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!checked && !allowed(id)}
                    onChange={() =>
                      restriction.change(
                        checked ? ids.filter((other) => other !== id) : [...ids, id],
                      )
                    }
                  />
                  <span>
                    {id}
                    <small>
                      {!model
                        ? t('tools.supportUnknown')
                        : !allowed(id)
                          ? t('tools.excludedGlobally')
                          : model.efforts.join(' · ') || t('tools.reasoningLevelsUnknown')}
                    </small>
                  </span>
                </label>
              );
            })}
          </div>
        </details>
      )}
    </section>
  );
}
