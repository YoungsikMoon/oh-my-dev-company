import { t, resources } from './i18n.ts';
import { productName } from '../../../packages/contracts/product.ts';
import { useId, useRef, useState } from 'react';
import { Dialog, DialogActions, DialogContent, DialogTitle, useMediaQuery } from '@mui/material';
import { FileUp, FolderOpen, X } from 'lucide-react';
import type { ToolImport } from '../../../packages/contracts/ai.ts';
import { checkImportSize, mcpFromJson, readPlugin, readSkill } from './toolFiles';
import './toolAdd.css';

interface Props {
  kind: ToolImport['kind'];
  sample?: string;
  busy: boolean;
  error: string;
  onClose: () => void;
  onAdd: (input: ToolImport) => Promise<boolean>;
}

const titles = {
  get skill() {
    return t('tools.skill');
  },
  get mcp() {
    return t('tools.mcpServer');
  },
  get plugin() {
    return t('tools.plugin');
  },
};
const modes = () => ({
  skill: [t('tools.writeInstructions'), t('tools.importSkillMd')],
  mcp: ['URL', t('tools.localCommand'), t('tools.pasteJson')],
  plugin: [],
});
export const samples = [
  {
    matches(name: string) {
      return (
        name === resources.ko.translation.tools.codeReview ||
        name === resources.en.translation.tools.codeReview
      );
    },
    get name() {
      return t('tools.codeReview');
    },
    get description() {
      return t('tools.reviewChangedCodeForBugsAndRegressions');
    },
    get text() {
      return t('tools.checkChangedCodeAndItsCallersList');
    },
  },
  {
    matches(name: string) {
      return (
        name === resources.ko.translation.tools.testDesign ||
        name === resources.en.translation.tools.testDesign
      );
    },
    get name() {
      return t('tools.testDesign');
    },
    get description() {
      return t('tools.turnRequirementsIntoReproducibleTestScenarios');
    },
    get text() {
      return t('tools.summarizeExpectedBehaviorThenCoverNormalInputs');
    },
  },
  {
    matches(name: string) {
      return (
        name === resources.ko.translation.tools.editKoreanDocuments ||
        name === resources.en.translation.tools.editKoreanDocuments
      );
    },
    get name() {
      return t('tools.editKoreanDocuments');
    },
    get description() {
      return t('tools.turnLongDocumentsIntoReadableKoreanReports');
    },
    get text() {
      return t('tools.summarizeTheConclusionAndDecisionsNeededIn');
    },
  },
];

type Plugin = Awaited<ReturnType<typeof readPlugin>>;

function PluginReview({ plugin }: { plugin: Plugin }) {
  const { input, name, servers, skills, ignored, issues, manifestPath } = plugin;
  return (
    <div className="tool-review">
      <strong role="status">
        {t('tools.skillsMcpServers', { name, skills: skills.length, servers: servers.length })}
      </strong>
      {!servers.length && !skills.length && (
        <p className="ai-warn">{t('tools.noSupportedFeaturesOnlyPluginInformationWill')}</p>
      )}
      {input.skills.map(({ path, text, agent }, index) => (
        <details key={path}>
          <summary>
            {t('tools.toolAddDialogSkill', { name: skills[index].name })}
            {skills[index].requiresMcp && t('tools.unavailableDueToExternalMcpDependency')}
          </summary>
          <small>{path}</small>
          <pre>{text}</pre>
          {agent !== undefined && <pre>{agent}</pre>}
        </details>
      ))}
      {servers.map((server, index) => (
        <p key={index} className="mg-text">
          <strong>{server.name}</strong> · {server.state}
        </p>
      ))}
      {!!ignored.length && (
        <p className="ai-note">
          {t('tools.featuresExcludedFromImport', { features: ignored.join(', ') })}
        </p>
      )}
      <details>
        <summary>{t('tools.reviewOriginalPluginAndServerSettings')}</summary>
        <small>{manifestPath}</small>
        <pre>{input.manifest}</pre>
        {input.mcp && (
          <>
            <small>.mcp.json</small>
            <pre>{input.mcp}</pre>
          </>
        )}
      </details>
      {issues.map((issue) => (
        <p className="ai-warn" role="alert" key={issue}>
          {issue}
        </p>
      ))}
      {!issues.length && (skills.length > 0 || servers.length > 0) && (
        <p className="mg-text">{t('tools.afterAddingApplyOnlyTheFeaturesNeeded')}</p>
      )}
    </div>
  );
}

export function ToolAddDialog({ kind, sample, busy, error, onClose, onAdd }: Props) {
  const id = useId();
  const mobile = useMediaQuery('(max-width:520px)');
  const picker = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState(0);
  const [skill, setSkill] = useState(
    () =>
      samples.find((entry) => sample && entry.matches(sample)) ?? {
        name: '',
        description: '',
        text: '',
      },
  );
  const [file, setFile] = useState({ name: '', text: '' });
  const [plugin, setPlugin] = useState<Plugin>();
  const [server, setServer] = useState({
    name: '',
    url: '',
    command: '',
    args: '',
    json: '',
    fallback: '',
  });
  const [reading, setReading] = useState(false);
  const [issue, setIssue] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [adding, setAdding] = useState(false);
  const inFlight = useRef(false);
  const blocked = busy || reading || adding;
  const importing = kind === 'skill' && mode === 1;
  const json = kind === 'mcp' && mode === 2;
  const problem = issue || (submitted && error);

  function resetError() {
    setIssue('');
    setSubmitted(false);
  }

  async function select(files: FileList | null) {
    if (!files?.length) return;
    resetError();
    setReading(true);
    try {
      if (kind === 'plugin') {
        setPlugin(undefined);
        setPlugin(await readPlugin(files));
      } else {
        setFile({ name: '', text: '' });
        setFile({ name: '', text: await readSkill(files[0]) });
      }
    } catch (err) {
      setIssue(err instanceof Error ? err.message : t('tools.cannotReadTheFile'));
    } finally {
      if (picker.current) picker.current.value = '';
      setReading(false);
    }
  }

  function prepare(): ToolImport {
    if (kind === 'plugin') {
      if (!plugin) throw new Error(t('tools.chooseAPluginFolder'));
      if (plugin.issues.length) throw new Error(plugin.issues[0]);
      return plugin.input;
    }
    if (kind === 'skill') {
      if (importing) return { kind, text: file.text, name: file.name.trim() || undefined };
      if (!skill.name.trim() || !skill.text.trim())
        throw new Error(t('tools.enterASkillNameAndInstructions'));
      return {
        kind,
        name: skill.name.trim(),
        description: skill.description.trim() || undefined,
        text: skill.text,
      };
    }
    if (json) return mcpFromJson(server.json, server.fallback);
    const name = server.name.trim();
    if (!name) throw new Error(t('tools.enterAServerName'));
    return mode === 0
      ? { kind, name, config: { url: server.url.trim() } }
      : {
          kind,
          name,
          config: {
            command: server.command.trim(),
            args: server.args
              .split('\n')
              .map((arg) => arg.trim())
              .filter(Boolean),
          },
        };
  }

  function close() {
    if (!blocked) onClose();
  }

  return (
    <Dialog
      open
      fullWidth
      fullScreen={mobile}
      maxWidth="sm"
      className="tool-add"
      onClose={close}
      aria-labelledby={id}
      aria-describedby={id + '-note'}
    >
      <DialogTitle id={id} className="mg-line">
        {t('tools.add', { name: titles[kind] })}
        <button
          type="button"
          className="icon"
          aria-label={t('tools.close')}
          onClick={close}
          disabled={blocked}
        >
          <X size={18} />
        </button>
      </DialogTitle>
      <DialogContent>
        <form
          id={id + '-form'}
          className="mg-form ai-settings"
          aria-busy={blocked}
          autoComplete="off"
          onChange={resetError}
          onSubmit={async (e) => {
            e.preventDefault();
            if (blocked || inFlight.current) return;
            resetError();
            try {
              const input = prepare();
              checkImportSize(input);
              inFlight.current = true;
              setAdding(true);
              setSubmitted(true);
              await onAdd(input);
            } catch (err) {
              setIssue(err instanceof Error ? err.message : t('tools.couldnTAddTheItemTryAgain'));
            } finally {
              inFlight.current = false;
              setAdding(false);
            }
          }}
        >
          <fieldset disabled={blocked}>
            <p className="mg-text" id={id + '-note'}>
              {kind === 'skill'
                ? t('tools.describeHowToPerformARecurringTask')
                : kind === 'plugin'
                  ? t('tools.reviewSkillsAndServerSettingsInThis')
                  : t('tools.registerTrustedServersOnlyCheckTheConnection')}
            </p>
            {kind !== 'plugin' && (
              <div className="ai-types" role="group" aria-label={t('tools.howToAdd')}>
                {modes()[kind].map((label, index) => (
                  <button
                    type="button"
                    key={label}
                    aria-pressed={mode === index}
                    onClick={() => {
                      setMode(index);
                      resetError();
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            {kind === 'skill' && !importing && (
              <>
                <div className="ai-row" role="group" aria-label={t('tools.startFromAnExample')}>
                  <span>{t('tools.startFromAnExample')}</span>
                  {samples.map((sample) => (
                    <button
                      type="button"
                      key={sample.name}
                      className="outline"
                      aria-pressed={skill === sample}
                      onClick={() => {
                        if (
                          Object.values(skill).some(Boolean) &&
                          !samples.some((candidate) => candidate === skill) &&
                          !window.confirm(t('tools.replaceYourDraftWithThisExample'))
                        )
                          return;
                        setSkill(sample);
                        resetError();
                      }}
                    >
                      {sample.name}
                    </button>
                  ))}
                </div>
                <label>
                  {t('tools.skillName')}
                  <input
                    required
                    maxLength={100}
                    placeholder={t('tools.eGSummarizeMeetings')}
                    value={skill.name}
                    onChange={(e) => setSkill({ ...skill, name: e.target.value })}
                  />
                </label>
                <label>
                  {t('tools.descriptionOptional')}
                  <input
                    maxLength={500}
                    placeholder={t('tools.describeWhichTasksThisSkillSupports')}
                    value={skill.description}
                    onChange={(e) => setSkill({ ...skill, description: e.target.value })}
                  />
                </label>
                <label>
                  {t('tools.instructions')}
                  <textarea
                    required
                    rows={6}
                    placeholder={t('tools.describeTheStepsAndExpectedOutputFormat')}
                    value={skill.text}
                    onChange={(e) => setSkill({ ...skill, text: e.target.value })}
                  />
                </label>
              </>
            )}
            {(kind === 'plugin' || importing) && (
              <>
                <p className="mg-text">
                  {importing
                    ? t('tools.chooseOneUtf8SkillMdFile')
                    : t('tools.chooseAFolderContainingCodexPluginOr')}
                </p>
                <input
                  hidden
                  ref={picker}
                  type="file"
                  accept={importing ? '.md' : undefined}
                  webkitdirectory={kind === 'plugin' ? '' : undefined}
                  onChange={(e) => void select(e.currentTarget.files)}
                />
                <button
                  type="button"
                  className="outline tool-picker"
                  onClick={() => picker.current?.click()}
                >
                  {importing ? <FileUp size={16} /> : <FolderOpen size={16} />}
                  {importing ? t('tools.chooseSkillMd') : t('tools.choosePluginFolder')}
                </button>
                {reading && <span role="status">{t('tools.checkingFiles')}</span>}
                {importing && file.text && (
                  <>
                    <label>
                      {t('tools.skillNameIfMissingInFile')}
                      <input
                        maxLength={100}
                        value={file.name}
                        onChange={(e) => setFile({ ...file, name: e.target.value })}
                      />
                    </label>
                    <label>
                      {t('tools.previewSkillMd')}
                      <textarea rows={9} readOnly value={file.text} />
                    </label>
                  </>
                )}
                {plugin && <PluginReview plugin={plugin} />}
              </>
            )}
            {kind === 'mcp' && (
              <>
                <label>
                  {t('tools.serverName')}
                  {json && t('tools.ifMissingInJson')}
                  <input
                    required={!json}
                    maxLength={100}
                    placeholder={t('tools.eGDocs')}
                    value={json ? server.fallback : server.name}
                    onChange={(e) =>
                      setServer({ ...server, [json ? 'fallback' : 'name']: e.target.value })
                    }
                  />
                </label>
                {json ? (
                  <label>
                    {t('tools.serverSettingsJson')}
                    <textarea
                      required
                      rows={7}
                      spellCheck={false}
                      placeholder={'{"mcpServers":{"docs":{"url":"https://example.org/mcp"}}}'}
                      value={server.json}
                      onChange={(e) => setServer({ ...server, json: e.target.value })}
                    />
                    <small>{t('tools.pasteOneServerConfigurationWithUrlCommand')}</small>
                  </label>
                ) : mode === 0 ? (
                  <label>
                    {t('tools.serverUrl')}
                    <input
                      required
                      type="url"
                      placeholder="https://example.org/mcp"
                      value={server.url}
                      onChange={(e) => setServer({ ...server, url: e.target.value })}
                    />
                    <small>{t('tools.useHttpsLocalServersOnThisPc')}</small>
                  </label>
                ) : (
                  <>
                    <p className="mg-text">{t('tools.localCommandsCanBeRegisteredButCannot')}</p>
                    <label>
                      {t('tools.command')}
                      <input
                        required
                        placeholder={t('tools.eGNode')}
                        value={server.command}
                        onChange={(e) => setServer({ ...server, command: e.target.value })}
                      />
                    </label>
                    <label>
                      {t('tools.argumentsOnePerLine')}
                      <textarea
                        rows={3}
                        placeholder={'server.js\n--stdio'}
                        value={server.args}
                        onChange={(e) => setServer({ ...server, args: e.target.value })}
                      />
                    </label>
                  </>
                )}
              </>
            )}
            <p className="ai-note">
              {t('tools.savedInOnlyYourPersonalCodexSettings', { product: productName })}
              {kind === 'skill' && t('tools.onceAssignedAndSelectedForATask')}
              {kind === 'mcp' && t('tools.registrationDoesNotContactTheServer')}{' '}
              {t('tools.excludeCredentialsAndPersonalData')}
            </p>
          </fieldset>
        </form>
      </DialogContent>
      {problem && (
        <div className="problem" role="alert">
          {problem}
        </div>
      )}
      <DialogActions className="mg-footer">
        <button type="button" className="outline" disabled={blocked} onClick={close}>
          {t('tools.cancel')}
        </button>
        <button
          className="primary"
          type="submit"
          form={id + '-form'}
          disabled={
            blocked ||
            (kind === 'plugin' && (!plugin || !!plugin.issues.length)) ||
            (importing && !file.text)
          }
        >
          {blocked && submitted ? t('tools.adding') : t('tools.add', { name: titles[kind] })}
        </button>
      </DialogActions>
    </Dialog>
  );
}
