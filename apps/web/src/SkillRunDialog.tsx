import { useEffect, useId, useRef, useState } from 'react';
import { Dialog, DialogActions, DialogContent, DialogTitle, useMediaQuery } from '@mui/material';
import { Check, Copy, FileText, ImagePlus, X } from 'lucide-react';
import { Frames } from './Frames';
import { catalogSource } from '../../../packages/contracts/ai.ts';
import {
  skillFormats,
  skillLookups,
  skillPlan,
  type SkillFormat,
} from '../../../packages/contracts/skillRun.ts';
import { api, explain } from './api';
import { SkillLocalTools } from './SkillLocalTools';
import { appendText, mediaFiles, prepareMedia, runLimits, textFiles } from './skillRunFiles';
import { initialInput, runBody, runGate, type RunContext, type RunInput } from './skillRunForm';
import './skillRunDialog.css';

type Step = 'input' | 'review' | 'result';
type Result = { text: string; tools: string[]; calls: number };
type Output = Result & { title: string; format: SkillFormat; path?: string };
type Job = 'read' | 'run' | 'save';
const progress = {
  read: '이 PC에서 자료를 준비하고 있습니다.',
  run: 'Codex에서 작업 중입니다. 최대 10분 정도 걸릴 수 있습니다.',
  save: '이 PC에 파일을 저장하고 있습니다.',
};
const formats: Record<SkillFormat, string> = {
  docx: 'Word (.docx)',
  xlsx: 'Excel (.xlsx)',
  pptx: 'PowerPoint (.pptx)',
  html: '인쇄용 웹 문서 (.html)',
  md: '마크다운 (.md)',
};

function Review({ ctx, input }: { ctx: RunContext; input: RunInput }) {
  const { data, item } = ctx;
  const { instruction, material, frames, web, team, lookup } = input;
  const selected = lookup && skillLookups(data).find((tool) => tool.id === lookup);
  const server =
    selected &&
    data.inventory?.items.find(
      (entry) => entry.kind === 'mcp' && lookup.startsWith(entry.id + '#'),
    );
  const values = lookup && 'project' in data ? data.project.mcpValues?.[lookup] : undefined;
  return (
    <>
      <div className="sr-lead">
        <strong>OpenAI로 보낼 내용</strong>
        <p>
          스킬 <b>{item.name}</b>의 지침, 앱의 실행 지침, 아래 요청과 자료를 보냅니다. 비밀번호,
          개인 정보, 공유할 수 없는 자료를 확인하세요.
        </p>
        <small>스킬 출처 · {catalogSource(item)}</small>
      </div>
      <div className="sr-review">
        <b>요청</b>
        <pre>{instruction}</pre>
      </div>
      {!!material && (
        <details className="sr-review">
          <summary>참고 자료 {material.length.toLocaleString('ko-KR')}자 보기</summary>
          <pre>{material}</pre>
        </details>
      )}
      {!!frames.length && (
        <div className="sr-review">
          <b>선택한 이미지 {frames.length}장 · JPEG</b>
          <Frames frames={frames} />
        </div>
      )}
      {!!selected && (
        <div className="ai-warn">
          <b>프로젝트 조회 · {selected.label}</b>
          <p>{server && server.endpoint}</p>
          <p>
            프로젝트에 저장된 조회값으로 이 서버에 요청하고, 받은 결과를 OpenAI에 함께 보냅니다.
            결과는 실행 전에 확인할 수 없습니다.
          </p>
          {Object.entries(values ?? {})
            .filter(([, v]) => v.trim())
            .map(([key, value]) => (
              <p key={key}>
                {key} = <code>{value}</code>
              </p>
            ))}
        </div>
      )}
      {web && (
        <p className="ai-warn">
          웹 검색을 허용합니다. 요청·자료를 바탕으로 만든 검색어가 외부 검색 서비스로 전송될 수
          있습니다.{team && ' 첫 번째 호출에서만 검색합니다.'}
        </p>
      )}
      <div className="ai-note">
        <b>Codex {team ? 3 : 1}회 호출 · 연결된 계정의 사용량이 차감될 수 있습니다.</b>
        {team && (
          <p>두 관점에서 따로 검토한 뒤 세 번째 호출에서 앞선 두 답변을 함께 보내 종합합니다.</p>
        )}
        <p>실행 중 취소해도 이미 전송된 자료와 사용량은 되돌릴 수 없습니다.</p>
      </div>
    </>
  );
}

export function SkillRunDialog({
  item,
  data,
  projectId,
  onClose,
}: RunContext & { onClose: () => void }) {
  const ctx = { item, data, projectId };
  const plan = skillPlan(item);
  const gate = runGate(ctx);
  const lookups = projectId ? skillLookups(data) : [];
  const title = useId();
  const mobile = useMediaQuery('(max-width:520px)');
  const heading = useRef<HTMLHeadingElement>(null);
  const textPicker = useRef<HTMLInputElement>(null);
  const mediaPicker = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState<Job>();
  const [step, setStep] = useState<Step>('input');
  const [input, setInput] = useState(() => initialInput(item));
  const [review, setReview] = useState<ReturnType<typeof runBody>>();
  const [consent, setConsent] = useState(false);
  const [output, setOutput] = useState<Output>();
  const [issue, setIssue] = useState('');
  const [notice, setNotice] = useState('');
  const [discard, setDiscard] = useState<'close' | 'export'>();
  const unsaved = output?.text.trim() && !output.path;
  const { instruction, material, frames, web, team, lookup } = input;
  const stale =
    !!review &&
    (review.version !== data.version ||
      review.id !== item.id ||
      review.projectId !== projectId ||
      !!gate);
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    heading.current?.focus();
  }, [step]);

  function clear() {
    setIssue('');
    setNotice('');
    setDiscard(undefined);
  }
  function move(next: Step) {
    clear();
    setStep(next);
    setConsent(false);
    if (next !== 'review') setReview(undefined);
  }
  function edit(change: Partial<RunInput>) {
    clear();
    setInput((prev) => ({ ...prev, ...change }));
  }
  function changeOutput(change: Partial<Output>) {
    clear();
    if (output) setOutput({ ...output, ...change, path: undefined });
  }
  function dismiss() {
    if (active.current) return;
    if (unsaved) {
      setDiscard('close');
      return;
    }
    onClose();
  }
  function exportOnly() {
    if (unsaved && output?.text !== material && discard !== 'export') {
      setDiscard('export');
      return;
    }
    showResult({ text: material, tools: [], calls: 0 });
  }
  function beginReview() {
    try {
      setReview(runBody(ctx, input));
      move('review');
    } catch (err) {
      setIssue((err as Error).message);
    }
  }
  async function perform(job: Job, work: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    clear();
    setBusy(job);
    setConsent(false);
    try {
      await work(controller.signal);
    } catch (err) {
      if (controller.signal.aborted) {
        setNotice(
          job === 'read'
            ? '자료 추가를 취소했습니다.'
            : '요청을 취소했습니다. 이미 전송한 요청에는 사용량이 발생할 수 있습니다.',
        );
      } else if (err instanceof Error && err.name === 'TimeoutError') {
        setIssue(
          job === 'save'
            ? '저장 응답이 늦습니다. 데이터 폴더의 exports를 확인하세요.'
            : '응답 시간이 초과됐습니다. 이미 전송한 요청에는 사용량이 발생할 수 있습니다.',
        );
      } else setIssue(job === 'read' && err instanceof Error ? err.message : explain(err));
    } finally {
      active.current = null;
      setBusy(undefined);
    }
  }
  function pick(files: File[], kind: 'text' | 'media') {
    if (!files.length) return;
    void perform('read', async (signal) => {
      const change =
        kind === 'text'
          ? { material: await appendText(material, files[0]) }
          : { frames: await prepareMedia(files, frames, signal) };
      signal.throwIfAborted();
      edit(change);
    });
  }
  function showResult(result: Result) {
    setOutput({ ...result, title: item.name.slice(0, runLimits.title), format: plan.format });
    move('result');
  }
  function run() {
    if (!consent || !review || stale || step !== 'review') return;
    void perform('run', async (signal) => {
      const result = await api<Result>('/ai/skill-run', {
        key: crypto.randomUUID(),
        signal,
        timeoutMs: 620000,
        body: review,
      });
      signal.throwIfAborted();
      showResult(result);
    });
  }
  function save() {
    if (!output) return;
    const { text, title, format } = output;
    void perform('save', async (signal) => {
      const { path } = await api<{ path: string }>('/ai/skill-export', {
        key: crypto.randomUUID(),
        signal,
        body: { text, title: title.trim(), format },
      });
      signal.throwIfAborted();
      setOutput({ ...output, path });
    });
  }
  async function copy(text: string) {
    clear();
    try {
      await navigator.clipboard.writeText(text);
      setNotice('클립보드에 복사했습니다.');
    } catch {
      setIssue('복사할 내용을 선택한 뒤 Ctrl+C를 눌러 주세요.');
    }
  }
  function refine() {
    if (!output) return;
    setInput(initialInput(item, output.text));
    move('input');
    if (output.text.length > runLimits.material)
      setIssue(
        '다시 요청하려면 참고 자료를 30,000자 이내로 줄여 주세요. 원래 내용은 이전 결과에 남아 있습니다.',
      );
  }

  return (
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      className="skill-run"
      fullScreen={mobile}
      aria-labelledby={title}
      onClose={(_, reason) => {
        if (!busy && reason !== 'backdropClick') dismiss();
      }}
    >
      <DialogTitle className="mg-line" id={title}>
        {step === 'input'
          ? '스킬 한 번 실행'
          : step === 'review'
            ? '전송 내용 확인'
            : output?.calls
              ? '결과 편집 및 저장'
              : '자료만 내보내기'}
        <button
          type="button"
          className="icon"
          aria-label="닫기"
          onClick={dismiss}
          disabled={!!busy}
        >
          <X size={18} />
        </button>
      </DialogTitle>
      <DialogContent>
        <div className="mg-form ai-settings">
          <fieldset disabled={!!busy}>
            <h3 ref={heading} tabIndex={-1} className="sr-heading">
              {step === 'input'
                ? plan.title
                : step === 'review'
                  ? '이번 실행 범위'
                  : output?.calls
                    ? '실행 결과'
                    : '내 PC에 저장'}{' '}
              <span>{item.name}</span>
            </h3>
            {step === 'input' && (
              <>
                <div className="sr-lead">
                  <p>{plan.description}</p>
                  <small>직원 배정이나 설정 변경 없이 이번에만 실행합니다.</small>
                </div>
                {gate && <p className="ai-warn">{gate}</p>}
                <div className="sr-field">
                  <div className="mg-line">
                    <label htmlFor={title + '-task'}>요청 내용</label>
                    {!instruction.trim() && (
                      <button
                        type="button"
                        className="link"
                        onClick={() => edit({ instruction: plan.example })}
                      >
                        예시 넣기
                      </button>
                    )}
                  </div>
                  <textarea
                    id={title + '-task'}
                    rows={3}
                    aria-invalid={instruction.length > runLimits.instruction}
                    placeholder={plan.example}
                    value={instruction}
                    onChange={(e) => edit({ instruction: e.target.value })}
                  />
                  {instruction.length > runLimits.instruction && (
                    <p role="alert">
                      요청은 4,000자까지 입력할 수 있습니다. 긴 글은 참고 자료에 넣으세요.
                    </p>
                  )}
                </div>
                <div className="sr-field">
                  <label>
                    <span className="mg-line">
                      참고 자료 <small>{material.length.toLocaleString('ko-KR')} / 30,000자</small>
                    </span>
                    <textarea
                      rows={4}
                      value={material}
                      placeholder={
                        plan.mode === 'media'
                          ? '필요하면 자막이나 영상 설명을 붙여 넣으세요.'
                          : '글, 표, 코드 등을 붙여 넣거나 아래에서 파일을 선택하세요.'
                      }
                      onChange={(e) => edit({ material: e.target.value })}
                      aria-invalid={material.length > runLimits.material}
                    />
                  </label>
                  {material.length > runLimits.material && (
                    <p role="alert">
                      AI 요청은 30,000자, 자료만 내보내기는 48,000자까지 가능합니다.
                    </p>
                  )}
                  <input
                    type="file"
                    hidden
                    ref={textPicker}
                    accept={textFiles}
                    onChange={(e) => {
                      pick(Array.from(e.target.files ?? []), 'text');
                      e.target.value = '';
                    }}
                  />
                  <input
                    type="file"
                    hidden
                    ref={mediaPicker}
                    multiple
                    accept={mediaFiles}
                    onChange={(e) => {
                      pick(Array.from(e.target.files ?? []), 'media');
                      e.target.value = '';
                    }}
                  />
                  <div className="ai-row">
                    <button
                      type="button"
                      className="outline"
                      onClick={() => textPicker.current?.click()}
                    >
                      <FileText size={15} />
                      글·코드·CSV 추가
                    </button>
                    <button
                      type="button"
                      className="outline"
                      disabled={frames.length >= runLimits.frames}
                      onClick={() => mediaPicker.current?.click()}
                    >
                      <ImagePlus size={15} />
                      이미지·영상 추가
                    </button>
                  </div>
                  <small>UTF-8 텍스트 120KB · 이미지 각 15MB · 영상 한 편 200MB까지</small>
                  <small>
                    이미지와 영상 장면을 합쳐 최대 6장만 보냅니다. 원본 파일과 음성은 보내지
                    않습니다.
                  </small>
                  <Frames
                    frames={frames}
                    remove={(i) => edit({ frames: frames.filter((_, index) => index !== i) })}
                  />
                  <SkillLocalTools
                    data={data}
                    projectId={projectId}
                    material={material}
                    onMaterial={(next) => edit({ material: next })}
                    disabled={!!busy}
                  />
                </div>
                <div className="sr-options">
                  <label className="ai-check">
                    <input
                      type="checkbox"
                      checked={web}
                      onChange={(e) => edit({ web: e.target.checked })}
                    />
                    웹 검색 허용{plan.web ? ' · 필수' : ' · 선택'}
                  </label>
                  {web && (
                    <small>요청·자료에서 만든 검색어를 외부 검색 서비스에 보낼 수 있습니다.</small>
                  )}
                  <label className="ai-check">
                    <input
                      type="checkbox"
                      checked={team}
                      onChange={(e) => edit({ team: e.target.checked })}
                    />
                    두 관점으로 검토 후 종합 · Codex 3회 호출
                  </label>
                  {(!!lookups.length || lookup) && (
                    <label>
                      프로젝트 조회 결과 첨부 · 선택
                      <select value={lookup} onChange={(e) => edit({ lookup: e.target.value })}>
                        <option value="">조회하지 않음</option>
                        {lookups.map((tool) => (
                          <option key={tool.id} value={tool.id}>
                            {tool.label}
                          </option>
                        ))}
                      </select>
                      <small>
                        실행할 때 승인된 MCP 도구 한 개를 조회해 결과를 OpenAI에 보냅니다.
                      </small>
                    </label>
                  )}
                </div>
              </>
            )}
            {step === 'review' && (
              <>
                <Review ctx={ctx} input={input} />
                {unsaved && (
                  <p className="ai-warn">
                    실행이 끝나면 저장하지 않은 이전 결과를 새 결과로 교체합니다.
                  </p>
                )}
                {stale ? (
                  <p role="alert">설정이 바뀌었습니다. 입력 화면에서 다시 확인해 주세요.</p>
                ) : (
                  <label className="ai-check sr-consent">
                    <input
                      type="checkbox"
                      checked={consent}
                      onChange={(e) => setConsent(e.target.checked)}
                    />
                    위 자료의 전송과 이번 실행에 동의합니다.
                  </label>
                )}
              </>
            )}
            {step === 'result' && output && (
              <>
                {output.calls ? (
                  <div className="ai-note">
                    <b>Codex {output.calls}회 호출</b>
                    {output.tools.length > 0 && <p>사용한 도구 · {output.tools.join(', ')}</p>}
                    <p>
                      저장 전에 내용과 출처를 확인하세요. 이 창을 닫으면 편집 내용이 남지 않습니다.
                    </p>
                  </div>
                ) : (
                  <p className="ai-note">
                    아래 글만 이 PC에 저장합니다. 로그인, AI 호출, 웹 검색이나 외부 조회가 필요
                    없습니다. 이미지와 요청 내용은 제외됩니다.
                  </p>
                )}
                <div className="sr-field">
                  <div className="mg-line">
                    <label htmlFor={title + '-output'}>저장할 내용</label>
                    <button
                      className="link"
                      type="button"
                      disabled={!output.text}
                      onClick={() => copy(output.text)}
                    >
                      <Copy size={14} /> 내용 복사
                    </button>
                  </div>
                  <textarea
                    id={title + '-output'}
                    rows={10}
                    placeholder="파일로 저장할 내용을 붙여 넣으세요."
                    value={output.text}
                    onChange={(e) => changeOutput({ text: e.target.value })}
                    aria-invalid={output.text.length > runLimits.output}
                  />
                  <small>{output.text.length.toLocaleString('ko-KR')} / 48,000자</small>
                  {output.text.length > runLimits.output && (
                    <p role="alert">파일을 저장하려면 본문을 48,000자 이내로 줄여 주세요.</p>
                  )}
                </div>
                <div className="sr-save">
                  <label>
                    문서 제목
                    <input
                      value={output.title}
                      maxLength={runLimits.title}
                      onChange={(e) => changeOutput({ title: e.target.value })}
                    />
                  </label>
                  <label>
                    저장 형식
                    <select
                      value={output.format}
                      onChange={(e) => changeOutput({ format: e.target.value as SkillFormat })}
                    >
                      {skillFormats.map((f) => (
                        <option value={f} key={f}>
                          {formats[f]}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {output.format === 'html' && (
                  <small>
                    저장한 HTML을 브라우저에서 열고 인쇄 메뉴에서 ‘PDF로 저장’을 선택하세요.
                  </small>
                )}
                {output.format === 'xlsx' && (
                  <small>
                    열을 나누려면 탭으로 구분한 내용이나 마크다운 표를 넣으세요. 쉼표로 구분한 CSV는
                    한 열에 저장됩니다.
                  </small>
                )}
                {output.format === 'pptx' && (
                  <small>새 슬라이드를 시작할 줄에 ‘# 제목’처럼 제목을 넣으세요.</small>
                )}
              </>
            )}
          </fieldset>
        </div>
      </DialogContent>
      {step === 'result' && output?.path && (
        <div className="sr-message ai-note" role="status">
          <div className="mg-line">
            <strong>
              <Check size={15} /> 파일을 저장했습니다.
            </strong>
            <button type="button" className="link" onClick={() => copy(output.path!)}>
              <Copy size={14} /> 경로 복사
            </button>
          </div>
          <code>{output.path}</code>
        </div>
      )}
      {issue && (
        <div role="alert" className="sr-message ai-warn">
          {issue}
        </div>
      )}
      {(notice || busy) && (
        <div role="status" className="sr-message">
          {busy ? progress[busy] : notice}
        </div>
      )}
      {discard && (
        <div className="sr-message ai-warn" role="alert">
          {discard === 'close'
            ? '저장하지 않은 내용이 사라집니다. 닫으시겠어요?'
            : '저장하지 않은 이전 결과를 참고 자료로 교체할까요?'}
        </div>
      )}
      <DialogActions className="mg-footer">
        {busy ? (
          busy !== 'save' && (
            <button type="button" className="outline" onClick={() => active.current?.abort()}>
              {busy === 'read' ? '추가 취소' : '실행 취소'}
            </button>
          )
        ) : discard ? (
          <>
            <button type="button" className="outline" onClick={() => setDiscard(undefined)}>
              {discard === 'close' ? '계속 편집' : '취소'}
            </button>
            <button
              type="button"
              className="primary"
              onClick={discard === 'close' ? onClose : exportOnly}
            >
              {discard === 'close' ? '저장하지 않고 닫기' : '이전 결과 교체'}
            </button>
          </>
        ) : step === 'input' ? (
          <>
            {output && (
              <button type="button" className="link" onClick={() => move('result')}>
                이전 결과
              </button>
            )}
            <button
              type="button"
              className="outline"
              disabled={material.length > runLimits.output}
              onClick={exportOnly}
            >
              자료만 내보내기
            </button>
            <button type="button" className="primary" disabled={!!gate} onClick={beginReview}>
              전송 내용 확인
            </button>
          </>
        ) : step === 'review' ? (
          <>
            <button type="button" className="outline" onClick={() => move('input')}>
              입력 수정
            </button>
            <button type="button" className="primary" disabled={!consent || stale} onClick={run}>
              이번만 실행
            </button>
          </>
        ) : (
          output && (
            <>
              <button type="button" className="outline" onClick={() => move('input')}>
                입력으로
              </button>
              <button
                type="button"
                className="outline"
                onClick={refine}
                disabled={!output.text.trim()}
              >
                이 내용으로 다시 요청
              </button>
              <button
                type="button"
                className="primary"
                disabled={
                  !output.text.trim() ||
                  !output.title.trim() ||
                  output.text.length > runLimits.output ||
                  !!output.path
                }
                onClick={save}
              >
                파일 저장
              </button>
            </>
          )
        )}
      </DialogActions>
    </Dialog>
  );
}
