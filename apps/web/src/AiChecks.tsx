import { Cable, FolderSearch } from 'lucide-react';
import type {
  AiGlobalSettings,
  AiSettingsData,
  Inventory,
} from '../../../packages/contracts/ai.ts';
import { CodexSetup, type AccountAction } from './CodexConnection';

export { CodexSetup };

function when(at?: string) {
  return at ? new Date(at).toLocaleString('ko-KR') : '확인 전';
}

function Warnings({ inventory }: { inventory: Inventory | null }) {
  return (
    <>
      {!!inventory?.warnings.length && (
        <details className="ai-warn">
          <summary>검색 중 주의 사항 {inventory.warnings.length}건</summary>
          <ul>
            {inventory.warnings.map((warning, index) => (
              <li key={index}>{warning}</li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

export function ProjectTools({
  data: { inventory, recent },
  dirty,
  hasFolder,
  scan,
}: {
  data: AiSettingsData;
  dirty: boolean;
  hasFolder: boolean;
  scan: () => void;
}) {
  const local = inventory?.providers || !inventory?.checkedAt ? null : inventory;
  const count = local?.items.filter((item) => item.projectId).length;
  return (
    <section>
      <div className="mg-line ai-row">
        <h2>
          <FolderSearch size={17} />
          프로젝트 폴더
        </h2>
        <button className="outline" type="button" disabled={dirty || !hasFolder} onClick={scan}>
          프로젝트 지침·도구 검색
        </button>
      </div>
      <p className="mg-text">
        {hasFolder
          ? '이 프로젝트의 지침 파일과 전용 도구를 찾습니다. 공통 도구는 사이드바 하단의 전역 설정에서 관리하세요.'
          : '폴더를 등록하면 이 프로젝트의 지침과 도구를 검색할 수 있습니다.'}
        {local && (
          <>
            <br />
            프로젝트 전용 {count}개 · 마지막 검색 {when(local.checkedAt)}
          </>
        )}
        {dirty && hasFolder && (
          <>
            <br />
            검색하려면 변경 사항을 먼저 저장하거나 되돌리세요.
          </>
        )}
      </p>
      <Warnings inventory={local} />
      {!!recent.length && (
        <details>
          <summary>최근 사용 기록</summary>
          <ul>
            {recent.map((entry, index) => (
              <li key={index}>
                {entry.name} · {entry.state} · {when(entry.at)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

const guidance = {
  skill: {
    name: '스킬',
    text: '스킬은 업무 방법을 담은 지침입니다. 여기서 공통으로 허용한 뒤 프로젝트에서 자동 선택을 켜면 직원이 업무에 맞는 지침을 고릅니다. Codex에는 선택한 지침만 보내며 스크립트는 실행하지 않습니다.',
  },
  mcp: {
    name: 'MCP 서버',
    text: 'MCP 서버는 외부 자료를 조회하는 연결입니다. PC에서 발견한 설정은 자동으로 연결하지 않습니다. 신뢰하는 서버의 주소를 확인한 뒤 앱에 추가하고, 연결 확인을 눌러 읽기 전용 도구를 선택하세요. 인증 없는 Streamable HTTP만 지원합니다. 프로젝트에서 조회값을 정한 뒤 직원마다 도구를 최대 4개까지 지정할 수 있습니다.',
  },
  plugin: {
    name: '플러그인',
    text: '플러그인은 스킬과 서버 설정을 묶어 제공합니다. 이름을 펼치면 이 앱에서 찾은 기능과 권한을 볼 수 있습니다. 각 기능의 설정을 열어 개별로 허용하세요. 스크립트나 자동 실행 훅은 가져오지 않습니다.',
  },
};

export function ToolDiscovery({
  children,
  inventory,
  kind,
  count,
  dirty,
  scan,
}: {
  children: React.ReactNode;
  inventory: Inventory | null;
  kind: keyof typeof guidance;
  count: number;
  dirty: boolean;
  scan: () => void;
}) {
  const { name, text } = guidance[kind];
  return (
    <section className="catalog-discovery">
      <div className="ai-row">
        <h2>
          {name}{' '}
          <span>{kind === 'plugin' ? '허용된 기능 포함 ' + count + '개' : count + '개 허용'}</span>
        </h2>
        <button type="button" className="outline" disabled={dirty} onClick={scan}>
          <FolderSearch size={16} />
          {inventory?.checkedAt ? 'PC에서 다시 검색' : 'PC에서 검색'}
        </button>
        {children}
      </div>
      <div className="catalog-info">
        <Warnings inventory={inventory} />
        <details>
          <summary>{name} 관리 안내</summary>
          <p>{text}</p>
          <p>
            PC를 다시 검색하면 출처와 내용이 같은 항목의 기존 권한을 유지합니다. 변경된 항목은 검토
            후 허용하세요.
          </p>
          {inventory?.checkedAt && <small>마지막 검색 {when(inventory.checkedAt)}</small>}
        </details>
      </div>
      {dirty && (
        <small className="mg-text">
          다른 작업을 하려면 변경 내용을 먼저 저장하거나 되돌리세요.
        </small>
      )}
    </section>
  );
}

function installed(found?: boolean) {
  return found === undefined ? '검색 전' : found ? '실행 파일 발견' : '실행 경로에서 찾지 못함';
}

export function AiChecks({
  data: { inventory, connection, version },
  demo,
  account,
  dirty,
  busy,
  run,
}: {
  data: AiGlobalSettings;
  demo: boolean;
  account: AccountAction;
  dirty: boolean;
  busy: boolean;
  run: (action: 'discover' | 'connect') => Promise<boolean>;
}) {
  return (
    <section>
      <h2>
        <Cable size={18} aria-hidden="true" /> Codex 연결
      </h2>
      <CodexSetup
        version={version}
        demo={demo}
        connection={connection}
        busy={busy}
        dirty={dirty}
        connect={() => run('connect')}
        account={account}
      />
      <details>
        <summary>외부로 보내는 정보</summary>
        <ul>
          <li>
            <strong>로그인과 연결 확인</strong>은 OpenAI에 계정 인증과 사용 가능한 모델을
            요청합니다. PC 점검과 예시 모드는 OpenAI에 연결하지 않습니다.
          </li>
          <li>
            <strong>분석과 개발</strong>을 시작하면 지시, 선택한 파일 내용, 규칙, 직원이 사용하는
            스킬 지침과 도구 결과를 OpenAI에 보낼 수 있습니다. 읽기 전용 분석에도 적용됩니다.
          </li>
          <li>
            <strong>기술이사 대화와 후속 작업 초안</strong>은 입력한 글, 프로젝트 이름, 업무 지시와
            규칙, 관련 대화·보고, 변경 파일명과 검사·CI 결과 요약을 OpenAI에 보냅니다. 이미지와 첨부
            파일의 이름·추출한 텍스트는 요청마다 따로 동의합니다. ‘댓글로만 남기기’로 저장한 글은
            직접 선택한 요청에만 본문을 전송합니다.
          </li>
          <li>
            <strong>도메인 맥락 공유</strong>를 켜면 허용한 업무와 대화에 도메인 정보·지침과 관련
            지식 최대 3건을 포함합니다. 도메인 구성 추천과 지식 초안은 미리보기에서 확인한 자료를
            OpenAI에 보냅니다.
          </li>
          <li>
            <strong>스킬과 플러그인</strong>은 허용한 기능을 사용합니다. 자동 선택한 지침이나 직접
            실행에서 동의한 요청·자료를 OpenAI에 보낼 수 있습니다. PC에서 검색만 해도 실행되거나
            연결되지는 않습니다.
          </li>
          <li>
            <strong>MCP 서버</strong>는 연결 확인 시 해당 서버에 접속합니다. 도구 사용 시 지정한
            조회값을 서버로 보내고 조회 결과를 OpenAI에 전달합니다.
          </li>
          <li>
            <strong>웹 조사</strong>를 허용하면 검색어가 외부 검색 서비스로 전송될 수 있습니다.
            프로젝트에서 스킬 추천 설정을 적용하고 저장하면 웹 조사도 켜집니다.
          </li>
        </ul>
      </details>
      {!demo && (
        <details>
          <summary>다른 AI 설치 확인 · Claude 및 Gemini</summary>
          <div className="mg-fields ai-providers">
            <div className="mg-line ai-row">
              <button
                type="button"
                className="outline"
                disabled={dirty || busy}
                onClick={() => void run('discover')}
              >
                {inventory?.checkedAt ? '설치된 도구 다시 검색' : '설치된 도구 검색'}
              </button>
            </div>
            <dl>
              <dt>Claude Code</dt>
              <dd>{installed(inventory?.providers?.claude)}</dd>
              <dt>Gemini CLI</dt>
              <dd>{installed(inventory?.providers?.gemini)}</dd>
              <dt>업무 실행</dt>
              <dd>아직 지원하지 않음</dd>
              <dt>마지막 검색</dt>
              <dd>{when(inventory?.providers && inventory.checkedAt)}</dd>
            </dl>
            <p className="mg-text">
              실제 업무는 Codex가 실행합니다. 검색 시 공통 도구 목록도 갱신합니다. Claude와 Gemini는
              PC의 실행 경로(PATH)만 확인하며 로그인하거나 실행하지 않습니다.
            </p>
          </div>
        </details>
      )}
      {!demo && dirty && (
        <p className="ai-note">
          계정 변경과 연결 확인, 도구 검색 전에 변경 사항을 먼저 저장하거나 되돌리세요.
        </p>
      )}
    </section>
  );
}
