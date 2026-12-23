import { Cpu } from 'lucide-react';
import type { AiModel, AiPolicy } from '../../../packages/contracts/ai.ts';

type Preference = Pick<AiPolicy, 'model' | 'effort'>;

const effortLabels: Record<string, string> = {
  none: '없음',
  minimal: '최소',
  low: '낮음',
  medium: '보통',
  high: '높음',
  xhigh: '매우 높음',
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
        <Cpu size={17} /> AI 모델과 추론 강도
      </h2>
      <p className="mg-text">
        자동 선택 시 허용된 모델과 지원 강도에서 고릅니다. 지정한 값은 실행 전 확인하는
        선호값입니다.
      </p>
      <div className="mg-pair">
        <label>
          선호 모델
          <select
            value={value.model}
            disabled={!options.length && !value.model}
            onChange={(e) => change({ model: e.target.value, effort: '' })}
          >
            <option value="">
              {inheritedModel ? '상위 설정 · ' + inheritedModel : '자동 선택'}
            </option>
            {value.model && staleModel && (
              <option value={value.model}>{value.model} · 재확인 필요</option>
            )}
            {options.map((m) => (
              <option value={m.id} key={m.id}>
                {m.name}
                {m.isDefault ? ' · 기본' : ''}
              </option>
            ))}
          </select>
        </label>
        <label>
          추론 강도
          <select
            value={value.effort}
            disabled={!efforts.length && !value.effort}
            onChange={(e) => change({ model: value.model, effort: e.target.value })}
          >
            <option value="">
              {inheritedEffort ? '상위 설정 · ' + effortLabel(inheritedEffort) : '자동 선택'}
            </option>
            {value.effort && staleEffort && (
              <option value={value.effort}>{value.effort} · 재확인 필요</option>
            )}
            {efforts.map((id) => (
              <option value={id} key={id}>
                {effortLabel(id)}
                {id === selected?.defaultEffort ? ' · 기본' : ''}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!models.length ? (
        <p className="ai-note">
          {inherited.length
            ? '전역 설정 → AI 연동에서 Codex 연결을 확인하세요.'
            : '위에서 Codex 연결을 확인하면 지원 모델과 추론 강도가 표시됩니다.'}
        </p>
      ) : !options.length || staleModel || staleEffort ? (
        <p className="ai-warn">상위 설정과 허용 범위에 맞는 모델 또는 강도를 다시 선택하세요.</p>
      ) : null}
      {restriction && (models.length > 0 || ids.length > 0) && (
        <details>
          <summary>
            허용 모델 ·{' '}
            {ids.length
              ? ids.length + '개 지정'
              : inherited.length
                ? '전역 허용 범위 전체'
                : '지원 모델 전체'}
          </summary>
          <p className="mg-text">
            선택한 모델만 허용합니다. 선택을 모두 해제하면{' '}
            {inherited.length ? '전역 설정에서 허용한' : '지원하는'} 모델 전체를 사용합니다.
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
                        ? '지원 여부 미확인'
                        : !allowed(id)
                          ? '전역 설정에서 제외'
                          : model.efforts.join(' · ') || '강도 미확인'}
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
