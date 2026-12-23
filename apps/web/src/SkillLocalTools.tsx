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
      <summary>이 PC에서 자료 가공 · JavaScript{git ? ' · Git' : ''}</summary>
      <div className="sr-field">
        <small>
          미리보기는 이 PC에서만 처리합니다. 참고 자료에 넣은 내용은 스킬 실행을 확인한 뒤에만 AI로
          보냅니다.
        </small>
        {git && (
          <div className="ai-row">
            <button
              type="button"
              className="outline"
              disabled={locked}
              onClick={() => preview('git')}
            >
              Git 변경 요약 보기
            </button>
            <small>지정한 파일 중 Git이 추적하는 변경과 줄 수만 표시합니다.</small>
          </div>
        )}
        <div className="mg-line">
          <label htmlFor={id}>JavaScript 코드</label>
          {!code && (
            <button
              type="button"
              className="link"
              disabled={locked}
              onClick={() => setCode(example)}
            >
              중복 줄 제거 예시 넣기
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
        <small>
          material에 담긴 참고 자료를 가공하고 return으로 문자열을 돌려주세요. 이 코드는 파일과
          인터넷에 접근할 수 없습니다.
        </small>
        <div className="ai-row">
          <button
            type="button"
            className="outline"
            disabled={locked || !code.trim() || material.length > runLimits.material}
            onClick={() => preview('js')}
          >
            코드 실행 후 미리보기
          </button>
        </div>
        {busy && <small role="status">이 PC에서 처리 중입니다.</small>}
        {error && (
          <p className="ai-warn" role="alert">
            {error}
          </p>
        )}
        {!!result && (
          <div className="sr-review">
            <b role="status">결과 미리보기 · {result.length.toLocaleString('ko-KR')}자</b>
            <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{result}</pre>
            {full && <small>추가하면 30,000자를 넘습니다. 기존 자료를 줄이거나 교체하세요.</small>}
            <div className="ai-row">
              <button
                type="button"
                className="outline"
                disabled={locked || full}
                onClick={() => applyResult(combined)}
              >
                참고 자료에 추가
              </button>
              {!!material && (
                <button
                  type="button"
                  className="outline"
                  disabled={locked}
                  onClick={() => applyResult(result)}
                >
                  기존 자료 교체
                </button>
              )}
              <button
                type="button"
                className="link"
                disabled={locked}
                onClick={() => setResult('')}
              >
                결과 닫기
              </button>
            </div>
          </div>
        )}
      </div>
    </details>
  );
}
