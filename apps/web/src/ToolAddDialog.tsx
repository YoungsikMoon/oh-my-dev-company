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

const titles = { skill: '스킬', mcp: 'MCP 서버', plugin: '플러그인' };
const modes = {
  skill: ['직접 작성', 'SKILL.md 가져오기'],
  mcp: ['URL', '로컬 명령', 'JSON 붙여넣기'],
  plugin: [],
};
export const samples = [
  {
    name: '코드 검토',
    description: '변경된 코드의 오류와 회귀 가능성을 검토합니다.',
    text: '변경된 코드와 호출부를 함께 확인하세요. 재현 가능한 오류부터 심각도 순으로 파일과 줄 번호, 발생 조건, 영향, 수정 제안을 적으세요. 확인하지 못한 동작과 빠진 테스트를 구분해 주세요.',
  },
  {
    name: '테스트 설계',
    description: '요구사항을 재현 가능한 테스트 시나리오로 정리합니다.',
    text: '기대 동작을 먼저 요약하고 정상 입력, 경계값, 실패와 재시도 순서로 사례를 작성하세요. 각 사례에 준비 조건, 입력값, 실행 단계, 기대 결과를 적고 데이터 손실 위험이 큰 사례를 우선 표시하세요.',
  },
  {
    name: '한국어 문서 정리',
    description: '긴 문서를 읽기 쉬운 한국어 업무 보고서로 다듬습니다.',
    text: '첫 문단에 결론과 필요한 결정을 요약하세요. 본문은 근거와 후속 작업으로 나누고 담당자와 기한이 있으면 함께 적으세요. 원문에 있는 숫자와 고유명사를 대조하고 불명확한 사항은 별도로 표시하세요.',
  },
];

type Plugin = Awaited<ReturnType<typeof readPlugin>>;

function PluginReview({ plugin }: { plugin: Plugin }) {
  const { input, name, servers, skills, ignored, issues, manifestPath } = plugin;
  return (
    <div className="tool-review">
      <strong role="status">
        {name} · 스킬 {skills.length}개 · MCP 서버 {servers.length}개
      </strong>
      {!servers.length && !skills.length && (
        <p className="ai-warn">지원하는 기능이 없습니다. 추가해도 플러그인 정보만 등록됩니다.</p>
      )}
      {input.skills.map(({ path, text, agent }, index) => (
        <details key={path}>
          <summary>
            스킬 · {skills[index].name}
            {skills[index].requiresMcp && ' · 외부 MCP 의존성으로 사용 불가'}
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
      {!!ignored.length && <p className="ai-note">가져오지 않는 기능 · {ignored.join(', ')}</p>}
      <details>
        <summary>플러그인과 서버 설정 원문 확인</summary>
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
        <p className="mg-text">
          추가 후 도구 및 스킬에서 필요한 기능만 골라 직원에게 적용하세요. 서버는 연결을 먼저
          확인하세요.
        </p>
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
    () => samples.find((entry) => entry.name === sample) ?? { name: '', description: '', text: '' },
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
      setIssue(err instanceof Error ? err.message : '파일을 읽을 수 없습니다.');
    } finally {
      if (picker.current) picker.current.value = '';
      setReading(false);
    }
  }

  function prepare(): ToolImport {
    if (kind === 'plugin') {
      if (!plugin) throw new Error('플러그인 폴더를 선택해 주세요.');
      if (plugin.issues.length) throw new Error(plugin.issues[0]);
      return plugin.input;
    }
    if (kind === 'skill') {
      if (importing) return { kind, text: file.text, name: file.name.trim() || undefined };
      if (!skill.name.trim() || !skill.text.trim())
        throw new Error('스킬 이름과 지침을 입력해 주세요.');
      return {
        kind,
        name: skill.name.trim(),
        description: skill.description.trim() || undefined,
        text: skill.text,
      };
    }
    if (json) return mcpFromJson(server.json, server.fallback);
    const name = server.name.trim();
    if (!name) throw new Error('서버 이름을 입력해 주세요.');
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
        {titles[kind]} 추가
        <button type="button" className="icon" aria-label="닫기" onClick={close} disabled={blocked}>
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
              setIssue(
                err instanceof Error ? err.message : '추가하지 못했습니다. 다시 시도해 주세요.',
              );
            } finally {
              inFlight.current = false;
              setAdding(false);
            }
          }}
        >
          <fieldset disabled={blocked}>
            <p className="mg-text" id={id + '-note'}>
              {kind === 'skill'
                ? '반복 업무를 처리하는 방법을 적어 주세요. 예시를 선택해 내용을 바꿀 수도 있습니다.'
                : kind === 'plugin'
                  ? '폴더 안의 스킬과 서버 설정을 먼저 확인하세요. 추가만으로는 사용을 허용하거나 서버에 접속하지 않습니다.'
                  : '신뢰하는 서버만 등록하세요. 등록 후 연결을 확인하고 필요한 읽기 전용 도구를 고릅니다. 인증이 필요 없는 Streamable HTTP만 조회할 수 있습니다.'}
            </p>
            {kind !== 'plugin' && (
              <div className="ai-types" role="group" aria-label="추가 방식">
                {modes[kind].map((label, index) => (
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
                <div className="ai-row" role="group" aria-label="예시로 시작">
                  <span>예시로 시작</span>
                  {samples.map((sample) => (
                    <button
                      type="button"
                      key={sample.name}
                      className="outline"
                      aria-pressed={skill === sample}
                      onClick={() => {
                        if (
                          Object.values(skill).some(Boolean) &&
                          !samples.includes(skill) &&
                          !window.confirm('작성한 내용을 선택한 예시로 바꿀까요?')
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
                  스킬 이름
                  <input
                    required
                    maxLength={100}
                    placeholder="예) 회의록 요약"
                    value={skill.name}
                    onChange={(e) => setSkill({ ...skill, name: e.target.value })}
                  />
                </label>
                <label>
                  설명 (선택)
                  <input
                    maxLength={500}
                    placeholder="어떤 업무에 쓸지 적어 주세요."
                    value={skill.description}
                    onChange={(e) => setSkill({ ...skill, description: e.target.value })}
                  />
                </label>
                <label>
                  지침
                  <textarea
                    required
                    rows={6}
                    placeholder="직원이 따라야 할 절차와 결과 형식을 적어 주세요."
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
                    ? 'UTF-8 형식의 SKILL.md 파일 한 개를 선택하세요. 최대 24KB이며 스크립트는 실행하지 않습니다.'
                    : '.codex-plugin 또는 .claude-plugin이 있는 폴더를 선택하세요. 플러그인 정보와 지원하는 스킬·MCP 설정만 가져옵니다. 훅과 스크립트는 실행하지 않습니다.'}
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
                  {importing ? 'SKILL.md 선택' : '플러그인 폴더 선택'}
                </button>
                {reading && <span role="status">파일 확인 중…</span>}
                {importing && file.text && (
                  <>
                    <label>
                      스킬 이름 (파일에 이름이 없을 때)
                      <input
                        maxLength={100}
                        value={file.name}
                        onChange={(e) => setFile({ ...file, name: e.target.value })}
                      />
                    </label>
                    <label>
                      SKILL.md 미리보기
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
                  서버 이름{json && ' (JSON에 이름이 없을 때)'}
                  <input
                    required={!json}
                    maxLength={100}
                    placeholder="예) docs"
                    value={json ? server.fallback : server.name}
                    onChange={(e) =>
                      setServer({ ...server, [json ? 'fallback' : 'name']: e.target.value })
                    }
                  />
                </label>
                {json ? (
                  <label>
                    서버 설정 JSON
                    <textarea
                      required
                      rows={7}
                      spellCheck={false}
                      placeholder={'{"mcpServers":{"docs":{"url":"https://example.org/mcp"}}}'}
                      value={server.json}
                      onChange={(e) => setServer({ ...server, json: e.target.value })}
                    />
                    <small>
                      서버 하나의 설정만 붙여 넣으세요. url, command, args, type을 지원합니다. 로컬
                      명령과 SSE는 등록만 가능합니다.
                    </small>
                  </label>
                ) : mode === 0 ? (
                  <label>
                    서버 URL
                    <input
                      required
                      type="url"
                      placeholder="https://example.org/mcp"
                      value={server.url}
                      onChange={(e) => setServer({ ...server, url: e.target.value })}
                    />
                    <small>HTTPS 주소를 사용하세요. 이 PC의 로컬 서버는 HTTP도 가능합니다.</small>
                  </label>
                ) : (
                  <>
                    <p className="mg-text">로컬 명령은 등록만 가능하며 실행하지 않습니다.</p>
                    <label>
                      실행 명령
                      <input
                        required
                        placeholder="예) node"
                        value={server.command}
                        onChange={(e) => setServer({ ...server, command: e.target.value })}
                      />
                    </label>
                    <label>
                      인수 (한 줄에 하나씩)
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
              {productName}에만 저장하며 개인 Codex 설정은 바꾸지 않습니다.
              {kind === 'skill' &&
                ' 직원에게 적용하고 업무에 선택되면 스킬 본문이 Codex로 전달됩니다.'}
              {kind === 'mcp' && ' 등록할 때는 서버에 접속하지 않습니다.'} 인증 정보와 개인 정보는
              제외하세요.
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
          취소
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
          {blocked && submitted ? '추가 중…' : titles[kind] + ' 추가'}
        </button>
      </DialogActions>
    </Dialog>
  );
}
