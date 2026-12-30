import { catalogSource, skillPlan } from './skillCopy.ts';
import { t, locale } from './i18n.ts';
import { useEffect, useId, useRef, useState } from 'react';
import { Dialog, DialogActions, DialogContent, DialogTitle, useMediaQuery } from '@mui/material';
import { Check, Copy, FileText, ImagePlus, X } from 'lucide-react';
import { Frames } from './Frames';

import {
  skillFormats,
  skillLookups,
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
  get read() {
    return t('tools.preparingMaterialsOnThisPc');
  },
  get run() {
    return t('tools.codexIsWorkingThisMayTakeUp');
  },
  get save() {
    return t('tools.savingToThisPc');
  },
};
const formats: Record<SkillFormat, string> = {
  docx: 'Word (.docx)',
  xlsx: 'Excel (.xlsx)',
  pptx: 'PowerPoint (.pptx)',
  get html() {
    return t('tools.printableWebPageHtml');
  },
  get md() {
    return t('tools.markdownMd');
  },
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
        <strong>{t('tools.whatGoesToOpenai')}</strong>
        <p>
          {t('tools.skill')} <b>{item.name}</b>
          {t('tools.reviewMaterials')}
        </p>
        <small>{t('tools.skillSource', { source: catalogSource(item) })}</small>
      </div>
      <div className="sr-review">
        <b>{t('tools.request')}</b>
        <pre>{instruction}</pre>
      </div>
      {!!material && (
        <details className="sr-review">
          <summary>
            {t('tools.viewReferencesCharacters', {
              length: material.length.toLocaleString(locale()),
            })}
          </summary>
          <pre>{material}</pre>
        </details>
      )}
      {!!frames.length && (
        <div className="sr-review">
          <b>{t('tools.selectedJpegImages', { count: frames.length })}</b>
          <Frames frames={frames} />
        </div>
      )}
      {!!selected && (
        <div className="ai-warn">
          <b>{t('tools.projectQuery', { query: selected.label })}</b>
          <p>{server && server.endpoint}</p>
          <p>{t('tools.thisServerReceivesTheStoredProjectQuery')}</p>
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
          {t('tools.webSearchIsAllowedSearchTermsDerived')}
          {team && t('tools.onlyTheFirstCallSearchesTheWeb')}
        </p>
      )}
      <div className="ai-note">
        <b>{t('tools.callsWithUsage', { count: team ? 3 : 1 })}</b>
        {team && <p>{t('tools.twoIndependentReviewsRunFirstAThird')}</p>}
        <p>{t('tools.cancelingCannotUndoDataTransfersOrAccount')}</p>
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
            ? t('tools.addingMaterialsCanceled')
            : t('tools.requestCanceledSubmittedRequestsMayCountToward'),
        );
      } else if (err instanceof Error && err.name === 'TimeoutError') {
        setIssue(
          job === 'save'
            ? t('tools.savingIsTakingLongerThanExpectedCheck')
            : t('tools.theRequestTimedOutSubmittedRequestsMay'),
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
      setNotice(t('tools.copiedToClipboard'));
    } catch {
      setIssue(t('tools.selectTheTextAndPressCtrlC'));
    }
  }
  function refine() {
    if (!output) return;
    setInput(initialInput(item, output.text));
    move('input');
    if (output.text.length > runLimits.material)
      setIssue(t('tools.toRetryShortenReferencesTo30000'));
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
          ? t('tools.runSkillOnce')
          : step === 'review'
            ? t('tools.reviewBeforeSending')
            : output?.calls
              ? t('tools.editAndSaveResult')
              : t('tools.exportMaterialsOnly')}
        <button
          type="button"
          className="icon"
          aria-label={t('tools.close')}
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
                  ? t('tools.scopeForThisRun')
                  : output?.calls
                    ? t('tools.skillRunDialogResult')
                    : t('tools.saveToThisPc')}{' '}
              <span>{item.name}</span>
            </h3>
            {step === 'input' && (
              <>
                <div className="sr-lead">
                  <p>{plan.description}</p>
                  <small>{t('tools.runOnceWithoutAssigningATeamMember')}</small>
                </div>
                {gate && <p className="ai-warn">{gate}</p>}
                <div className="sr-field">
                  <div className="mg-line">
                    <label htmlFor={title + '-task'}>{t('tools.requestDetails')}</label>
                    {!instruction.trim() && (
                      <button
                        type="button"
                        className="link"
                        onClick={() => edit({ instruction: plan.example })}
                      >
                        {t('tools.insertExample')}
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
                    <p role="alert">{t('tools.enterUpTo4000CharactersPut')}</p>
                  )}
                </div>
                <div className="sr-field">
                  <label>
                    <span className="mg-line">
                      {t('tools.references')}{' '}
                      <small>
                        {t('tools.label30000Characters', {
                          length: material.length.toLocaleString(locale()),
                        })}
                      </small>
                    </span>
                    <textarea
                      rows={4}
                      value={material}
                      placeholder={
                        plan.mode === 'media'
                          ? t('tools.pasteCaptionsOrAVideoDescriptionIf')
                          : t('tools.pasteTextTablesOrCodeOrChoose')
                      }
                      onChange={(e) => edit({ material: e.target.value })}
                      aria-invalid={material.length > runLimits.material}
                    />
                  </label>
                  {material.length > runLimits.material && (
                    <p role="alert">{t('tools.upTo30000CharactersForAi')}</p>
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
                      {t('tools.addTextCodeOrCsv')}
                    </button>
                    <button
                      type="button"
                      className="outline"
                      disabled={frames.length >= runLimits.frames}
                      onClick={() => mediaPicker.current?.click()}
                    >
                      <ImagePlus size={15} />
                      {t('tools.addImagesOrVideo')}
                    </button>
                  </div>
                  <small>{t('tools.utf8TextUpTo120Kb')}</small>
                  <small>{t('tools.sendUpToSixImagesOrVideo')}</small>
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
                    {t('tools.allowWebSearch')}
                    {plan.web ? t('tools.required') : t('tools.optional')}
                  </label>
                  {web && <small>{t('tools.searchTermsDerivedFromTheRequestAnd')}</small>}
                  <label className="ai-check">
                    <input
                      type="checkbox"
                      checked={team}
                      onChange={(e) => edit({ team: e.target.checked })}
                    />
                    {t('tools.combineTwoIndependentReviews3CodexCalls')}
                  </label>
                  {(!!lookups.length || lookup) && (
                    <label>
                      {t('tools.includeProjectQueryResultsOptional')}
                      <select value={lookup} onChange={(e) => edit({ lookup: e.target.value })}>
                        <option value="">{t('tools.noQuery')}</option>
                        {lookups.map((tool) => (
                          <option key={tool.id} value={tool.id}>
                            {tool.label}
                          </option>
                        ))}
                      </select>
                      <small>{t('tools.atRunTimeQueryOneApprovedMcp')}</small>
                    </label>
                  )}
                </div>
              </>
            )}
            {step === 'review' && (
              <>
                <Review ctx={ctx} input={input} />
                {unsaved && (
                  <p className="ai-warn">{t('tools.theNewResultWillReplaceThePrevious')}</p>
                )}
                {stale ? (
                  <p role="alert">{t('tools.settingsChangedReviewTheInputsAgain')}</p>
                ) : (
                  <label className="ai-check sr-consent">
                    <input
                      type="checkbox"
                      checked={consent}
                      onChange={(e) => setConsent(e.target.checked)}
                    />
                    {t('tools.iAgreeToShareTheMaterialsAbove')}
                  </label>
                )}
              </>
            )}
            {step === 'result' && output && (
              <>
                {output.calls ? (
                  <div className="ai-note">
                    <b>{t('tools.codexCalls', { count: output.calls })}</b>
                    {output.tools.length > 0 && (
                      <p>{t('tools.toolsUsed', { tools: output.tools.join(', ') })}</p>
                    )}
                    <p>{t('tools.reviewTheContentAndSourcesBeforeSaving')}</p>
                  </div>
                ) : (
                  <p className="ai-note">{t('tools.saveOnlyTheTextBelowToThis')}</p>
                )}
                <div className="sr-field">
                  <div className="mg-line">
                    <label htmlFor={title + '-output'}>{t('tools.contentToSave')}</label>
                    <button
                      className="link"
                      type="button"
                      disabled={!output.text}
                      onClick={() => copy(output.text)}
                    >
                      <Copy size={14} /> {t('tools.copyContent')}
                    </button>
                  </div>
                  <textarea
                    id={title + '-output'}
                    rows={10}
                    placeholder={t('tools.pasteTheContentToSaveAsA')}
                    value={output.text}
                    onChange={(e) => changeOutput({ text: e.target.value })}
                    aria-invalid={output.text.length > runLimits.output}
                  />
                  <small>
                    {t('tools.label48000Characters', {
                      length: output.text.length.toLocaleString(locale()),
                    })}
                  </small>
                  {output.text.length > runLimits.output && (
                    <p role="alert">{t('tools.shortenTheTextTo48000Characters')}</p>
                  )}
                </div>
                <div className="sr-save">
                  <label>
                    {t('tools.documentTitle')}
                    <input
                      value={output.title}
                      maxLength={runLimits.title}
                      onChange={(e) => changeOutput({ title: e.target.value })}
                    />
                  </label>
                  <label>
                    {t('tools.fileFormat')}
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
                {output.format === 'html' && <small>{t('tools.openTheSavedHtmlInABrowser')}</small>}
                {output.format === 'xlsx' && (
                  <small>{t('tools.separateColumnsWithTabsOrUseA')}</small>
                )}
                {output.format === 'pptx' && (
                  <small>{t('tools.startEachSlideWithAHeadingOn')}</small>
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
              <Check size={15} /> {t('tools.fileSaved')}
            </strong>
            <button type="button" className="link" onClick={() => copy(output.path!)}>
              <Copy size={14} /> {t('tools.copyPath')}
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
            ? t('tools.unsavedChangesWillBeLostCloseAnyway')
            : t('tools.replaceThePreviousUnsavedResultWithThe')}
        </div>
      )}
      <DialogActions className="mg-footer">
        {busy ? (
          busy !== 'save' && (
            <button type="button" className="outline" onClick={() => active.current?.abort()}>
              {busy === 'read' ? t('tools.cancelImport') : t('tools.cancelRun')}
            </button>
          )
        ) : discard ? (
          <>
            <button type="button" className="outline" onClick={() => setDiscard(undefined)}>
              {discard === 'close' ? t('tools.keepEditing') : t('tools.cancel')}
            </button>
            <button
              type="button"
              className="primary"
              onClick={discard === 'close' ? onClose : exportOnly}
            >
              {discard === 'close'
                ? t('tools.closeWithoutSaving')
                : t('tools.replacePreviousResult')}
            </button>
          </>
        ) : step === 'input' ? (
          <>
            {output && (
              <button type="button" className="link" onClick={() => move('result')}>
                {t('tools.previousResult')}
              </button>
            )}
            <button
              type="button"
              className="outline"
              disabled={material.length > runLimits.output}
              onClick={exportOnly}
            >
              {t('tools.exportMaterialsOnly')}
            </button>
            <button type="button" className="primary" disabled={!!gate} onClick={beginReview}>
              {t('tools.reviewBeforeSending')}
            </button>
          </>
        ) : step === 'review' ? (
          <>
            <button type="button" className="outline" onClick={() => move('input')}>
              {t('tools.editInputs')}
            </button>
            <button type="button" className="primary" disabled={!consent || stale} onClick={run}>
              {t('tools.runOnce')}
            </button>
          </>
        ) : (
          output && (
            <>
              <button type="button" className="outline" onClick={() => move('input')}>
                {t('tools.backToInputs')}
              </button>
              <button
                type="button"
                className="outline"
                onClick={refine}
                disabled={!output.text.trim()}
              >
                {t('tools.retryWithThisContent')}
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
                {t('tools.saveFile')}
              </button>
            </>
          )
        )}
      </DialogActions>
    </Dialog>
  );
}
