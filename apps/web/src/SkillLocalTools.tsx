import { t, locale } from './i18n.ts';
import { useEffect, useId, useRef, useState } from 'react';
import type { AiGlobalSettings, AiSettingsData } from '../../../packages/contracts/ai.ts';
import { api, explain } from './api';
import { runLimits } from './skillRunFiles';

interface Props {
  data: AiGlobalSettings | AiSettingsData;
  projectId?: string;
  material: string;
  onMaterial: (next: string) => void;
  disabled: boolean;
}

const example = 'return [...new Set(material.split("\\n"))].join("\\n");';

export function SkillLocalTools({ data, projectId, material, onMaterial, disabled }: Props) {
  const id = useId();
  const [code, setCode] = useState('');
  const [result, setResult] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  const git =
    projectId && 'project' in data && data.project.enabled && data.project.sources.length > 0;
  const locked = disabled || busy;
  const combined = material ? material + '\n\n' + result : result;
  const full = combined.length > runLimits.material;
  useEffect(() => {
    setResult('');
    setError('');
    setBusy(false);
    return () => {
      active.current?.abort();
      active.current = null;
    };
  }, [data.version, projectId, material, code]);

  async function preview(kind: 'js' | 'git') {
    if (locked || active.current || (kind === 'git' && !git)) return;
    const controller = new AbortController();
    active.current = controller;
    setResult('');
    setError('');
    setBusy(true);
    const body =
      kind === 'git' ? { kind, projectId, version: data.version } : { kind, code, material };
    try {
      const { text } = await api<{ text: string }>('/ai/skill-local', {
        body,
        key: crypto.randomUUID(),
        timeoutMs: 30000,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) setResult(text);
    } catch (err) {
      if (!controller.signal.aborted) setError(explain(err));
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }
  function applyResult(next: string) {
    if (locked || !result || next.length > runLimits.material) return;
    onMaterial(next);
    setResult('');
  }
  return (
    <details>
      <summary>
        {t('tools.processLocallyJavascript')}
        {git ? ' · Git' : ''}
      </summary>
      <div className="sr-field">
        <small>{t('tools.previewsStayOnThisPcReferenceMaterial')}</small>
        {git && (
          <div className="ai-row">
            <button
              type="button"
              className="outline"
              disabled={locked}
              onClick={() => preview('git')}
            >
              {t('tools.viewGitSummary')}
            </button>
            <small>{t('tools.showsOnlyTrackedChangesAndLineCounts')}</small>
          </div>
        )}
        <div className="mg-line">
          <label htmlFor={id}>{t('tools.javascriptCode')}</label>
          {!code && (
            <button
              type="button"
              className="link"
              disabled={locked}
              onClick={() => setCode(example)}
            >
              {t('tools.insertExampleToRemoveDuplicateLines')}
            </button>
          )}
        </div>
        <textarea
          id={id}
          rows={3}
          maxLength={4000}
          placeholder="return material.trim();"
          value={code}
          disabled={locked}
          spellCheck={false}
          onChange={(e) => setCode(e.target.value)}
        />
        <small>{t('tools.processTheReferenceTextInMaterialAnd')}</small>
        <div className="ai-row">
          <button
            type="button"
            className="outline"
            disabled={locked || !code.trim() || material.length > runLimits.material}
            onClick={() => preview('js')}
          >
            {t('tools.runCodeAndPreview')}
          </button>
        </div>
        {busy && <small role="status">{t('tools.processingLocally')}</small>}
        {error && (
          <p className="ai-warn" role="alert">
            {error}
          </p>
        )}
        {!!result && (
          <div className="sr-review">
            <b role="status">
              {t('tools.previewCharacters', { length: result.length.toLocaleString(locale()) })}
            </b>
            <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{result}</pre>
            {full && <small>{t('tools.thisWouldExceed30000CharactersShorten')}</small>}
            <div className="ai-row">
              <button
                type="button"
                className="outline"
                disabled={locked || full}
                onClick={() => applyResult(combined)}
              >
                {t('tools.appendToReferences')}
              </button>
              {!!material && (
                <button
                  type="button"
                  className="outline"
                  disabled={locked}
                  onClick={() => applyResult(result)}
                >
                  {t('tools.replaceReferences')}
                </button>
              )}
              <button
                type="button"
                className="link"
                disabled={locked}
                onClick={() => setResult('')}
              >
                {t('tools.closePreview')}
              </button>
            </div>
          </div>
        )}
      </div>
    </details>
  );
}
