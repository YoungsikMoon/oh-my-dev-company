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
    title: '웹 조사',
    detail: '조사에 필요할 때 제목과 지시에서 만든 검색어를 외부 검색 서비스로 전송',
    icon: Globe,
  },
  {
    field: 'documents',
    title: '문서 생성',
    detail: '문서 작성을 요청하면 직원 QA 통과 후 이 PC에 파일로 저장',
    icon: FileText,
  },
  {
    field: 'media',
    title: '첨부 장면 분석',
    detail: '직접 첨부한 장면만 주 담당자·장면 분석 직원·QA에게 전달',
    icon: Images,
  },
  {
    field: 'review',
    title: '교차 검토',
    detail: '다른 관점이 필요할 때 추가 검토 요청',
    icon: MessagesSquare,
  },
  {
    field: 'git',
    title: '지정 파일의 Git 변경 요약',
    detail: '직접 지정한 자료 중 Git이 추적하는 파일의 변경 통계만 사용',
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
            직원 스킬 자동 활용
          </strong>
          <small>
            {mode === 'extended'
              ? '확장 자동 선택'
              : mode === 'basic'
                ? '기본 자동 선택'
                : '직원 지정만 사용'}{' '}
            · 프로젝트 허용 {offer.eligible - offer.added} / {offer.eligible}개
          </small>
        </div>
        <div className="ai-row">
          <button
            className="outline"
            type="button"
            disabled={offer.applied || !offer.patch}
            onClick={() => offer.patch && edit(offer.patch)}
          >
            {offer.applied ? (dirty ? '추천 설정 선택됨' : '추천 설정 적용됨') : '추천 설정 적용'}
          </button>
          {openTools && (
            <button type="button" className="link" onClick={openTools}>
              세부 설정
              <ChevronRight size={14} />
            </button>
          )}
        </div>
      </div>
      <div className="sa-description">
        {offer.eligible > 0 ? (
          <p>
            전역 허용 및 프로젝트 전용 스킬 {offer.eligible}개를 이 프로젝트에서 허용합니다
            {offer.added > 0 ? ' (' + offer.added + '개 추가)' : ''}. 같은 이름은 한 출처만
            선택합니다{offer.unique < offer.eligible ? ' (이름 기준 ' + offer.unique + '개)' : ''}.
          </p>
        ) : (
          <p>
            현재 추천할 스킬이 없습니다. 도구 및 스킬에서 검색하고 전역 허용을 확인하세요. 추가
            기능은 먼저 설정할 수 있습니다.
          </p>
        )}
        <p>
          <strong>추천 설정을 저장하면 웹 조사도 켜집니다.</strong> 조사에 필요하면 제목과 지시에서
          만든 검색어를 외부 검색 서비스에 보낼 수 있습니다.
          {openTools
            ? ' 웹 조사를 원하지 않으면 세부 설정에서 끄세요.'
            : ' 원하지 않으면 아래에서 웹 조사를 끄세요.'}
        </p>
        <p>
          문서 생성·첨부 장면 분석·교차 검토·지정 파일의 Git 변경 요약도 켭니다. 업무 한도 안에서
          필요할 때만 최대 3회 추가 호출합니다. 직원별 제외와 자료 전송 동의는 유지합니다.
        </p>
      </div>
      {!!offer.review && (
        <small>
          출처나 내용 변경을 확인해야 하는 {offer.review}개는 일괄 허용에서 제외했습니다.
        </small>
      )}
      {!!offer.overflow && (
        <p role="alert">
          허용 한도를 {offer.overflow}개 초과합니다. 기존 허용을 줄이거나 필요한 항목만 직접
          선택하세요.
        </p>
      )}
      {!openTools && (
        <>
          <div className="sa-mode">
            <label>
              스킬 선택 방식
              <select value={mode} onChange={(e) => changeMode(e.target.value)}>
                <option value="off">직원 지정만 사용</option>
                <option value="basic">기본 자동 선택</option>
                <option value="extended">확장 자동 선택</option>
              </select>
            </label>
            <small>
              {mode === 'off'
                ? '직원별로 직접 지정한 스킬만 사용합니다.'
                : mode === 'basic'
                  ? '기본 사용이 가능한 스킬만 자동으로 고릅니다. 제한적 사용은 직원에게 직접 지정하세요.'
                  : '프로젝트에서 허용한 스킬 중 업무와 담당 직무에 맞는 지침을 직원당 최대 2개 고릅니다. 항상 사용은 별도입니다.'}{' '}
              자동 선택은 같은 이름에서 한 출처만 고르며 직원별 ‘사용 안 함’이 우선합니다.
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
                  추가 호출 한도
                  <select
                    value={options.extraCalls}
                    onChange={(e) =>
                      edit({ skillAutomation: { ...options, extraCalls: Number(e.target.value) } })
                    }
                  >
                    {[0, 1, 2, 3].map((n) => (
                      <option key={n} value={n}>
                        {n ? '최대 ' + n + '회' : '0회 · 추가 호출 안 함'}
                      </option>
                    ))}
                  </select>
                </label>
                <small>
                  웹 조사와 교차 검토가 공유합니다. 업무 총 한도 {total}회 안에서 필요할 때만
                  호출하며 계정 사용량이 발생합니다. 첨부 장면은 기본 호출에 포함됩니다.{' '}
                  {advanced && (
                    <button type="button" className="link" onClick={advanced}>
                      총 한도 변경
                    </button>
                  )}
                </small>
              </div>
              {(options.web || options.review) && (!options.extraCalls || total <= 3) && (
                <p className="ai-warn">
                  현재 한도로는 웹 조사·교차 검토를 추가 호출할 수 없습니다.{' '}
                  {total <= 3
                    ? '업무 총 한도를 4회 이상으로 조정하세요.'
                    : '추가 호출 한도를 1회 이상으로 조정하세요.'}
                </p>
              )}
              <small>
                자료 전송은 별도 동의가 필요합니다. 기존 Git·MCP 권한은 유지되며 외부 서비스를
                변경하지 않습니다. 직원에게 전달할 스킬은 업무와 직무에 맞춰 고릅니다.
              </small>
            </>
          )}
        </>
      )}
    </div>
  );
}
