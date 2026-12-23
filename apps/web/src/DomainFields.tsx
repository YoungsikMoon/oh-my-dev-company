import type {
  Project,
  Domain,
  DomainDraft,
  DomainFields,
} from '../../../packages/contracts/index.ts';
import { presets } from '../../../packages/contracts/index.ts';
import { toggleChannel, workflowOptions } from './channelPresets';
import { IconPicker } from './ManagementForms';
import { OfficeIcon } from './OfficeIcon';

export function initialDomain(domain?: Domain): DomainDraft {
  if (domain) {
    const {
      name,
      icon,
      description,
      color,
      roles,
      paths,
      tables,
      skills,
      instructions,
      share,
      relatedIds,
    } = domain;
    return {
      name,
      icon,
      description,
      color,
      roles,
      paths,
      tables,
      skills,
      instructions,
      share,
      relatedIds,
      presets: [],
    };
  }
  return {
    name: '',
    icon: 'folder',
    description: '',
    color: '#6556da',
    paths: [],
    tables: [],
    skills: [],
    instructions: '',
    roles: [],
    relatedIds: [],
    share: false,
    presets: ['general'],
  };
}

export function updateFields(d: DomainDraft): DomainFields {
  const { presets: _, relatedNames: __, ...fields } = d;
  return fields;
}
function toggle<T>(entries: T[], key: T) {
  return entries.includes(key) ? entries.filter((x) => x !== key) : [...entries, key];
}
export function DomainForm({
  project,
  domain,
  d,
  change,
  peers = [],
  review = false,
}: {
  project: Project;
  domain?: Domain;
  d: DomainDraft;
  change: (patch: Partial<DomainDraft>) => void;
  peers?: string[];
  review?: boolean;
}) {
  const related = (project.domains ?? []).filter(
    (a) => a.id !== domain?.id && (!a.archived || d.relatedIds.includes(a.id)),
  );
  function entries(key: 'paths' | 'tables' | 'skills', label: string, placeholder: string) {
    return (
      <label>
        {label}
        <textarea
          rows={2}
          defaultValue={d[key].join('\n')}
          placeholder={placeholder}
          onChange={(e) =>
            change({
              [key]: e.target.value
                .split(key === 'paths' ? /\n/ : /[,\n]/)
                .map((x) => x.trim())
                .filter(Boolean),
            })
          }
        />
      </label>
    );
  }
  return (
    <>
      <div className="mg-name-color">
        <label>
          도메인 이름
          <input
            autoFocus={!review}
            required
            maxLength={60}
            value={d.name}
            placeholder="예: 설문"
            onChange={(e) => change({ name: e.target.value })}
          />
        </label>
        <label>
          색상
          <input type="color" value={d.color} onChange={(e) => change({ color: e.target.value })} />
        </label>
      </div>
      <label>
        설명
        <textarea
          rows={2}
          maxLength={500}
          value={d.description}
          placeholder="이 영역에서 다룰 업무를 적어 주세요."
          onChange={(e) => change({ description: e.target.value })}
        />
      </label>
      {!domain && (
        <fieldset>
          <legend>기본 채널 구성</legend>
          <div className="dm-checks">
            {workflowOptions.map((key) => (
              <label key={key} className="mg-toggle" title={presets[key].collaboration}>
                <input
                  type="checkbox"
                  checked={d.presets.includes(key)}
                  onChange={() => change({ presets: toggleChannel(d.presets, key) })}
                />
                <OfficeIcon icon={presets[key].icon} />
                {presets[key].name}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <details className="dm-extra">
        <summary>아이콘</summary>
        <IconPicker value={d.icon} change={(icon) => change({ icon })} />
      </details>
      <details className="dm-extra">
        <summary>AI 작업 환경 {d.share ? '· 맥락 공유 중' : '· 맥락 공유 꺼짐'}</summary>
        <div className="mg-fields">
          <p className="mg-text">
            프로젝트의 지침과 권한을 그대로 사용합니다. 여기에 경로나 스킬을 추가해도 권한은
            늘어나지 않습니다.
          </p>
          <label>
            도메인 업무 지침
            <textarea
              rows={3}
              maxLength={2000}
              value={d.instructions}
              onChange={(e) => change({ instructions: e.target.value })}
              placeholder="예: 기존 응답과 호환성을 유지해 주세요."
            />
          </label>
          {entries(
            'paths',
            '관련 소스 경로',
            '프로젝트 기준으로 한 줄에 한 경로씩 입력하세요.\n예: src/survey/',
          )}
          {entries('tables', '관련 데이터베이스 테이블', '예: surveys, survey_answers')}
          {entries('skills', '추천 스킬 키워드', '예: React, API 설계, 테스트')}
          <fieldset>
            <legend>담당 AI 직원</legend>
            <div className="dm-checks">
              {project.members
                .filter((m) => m.active || d.roles.includes(m.role))
                .map((m) => (
                  <label className="mg-toggle" key={m.role} title={m.name}>
                    <input
                      type="checkbox"
                      checked={d.roles.includes(m.role)}
                      onChange={() => change({ roles: toggle(d.roles, m.role) })}
                    />
                    {m.position}
                    {!m.active && ' (비활성)'}
                  </label>
                ))}
            </div>
          </fieldset>
          {!!(related.length + peers.length) && (
            <fieldset>
              <legend>관련 도메인</legend>
              <div className="dm-checks">
                {related.map((a) => (
                  <label className="mg-toggle" key={a.id}>
                    <input
                      type="checkbox"
                      checked={d.relatedIds.includes(a.id)}
                      onChange={() => change({ relatedIds: toggle(d.relatedIds, a.id) })}
                    />
                    {a.name}
                    {a.archived && ' (보관)'}
                  </label>
                ))}
                {peers.map((name, i) => (
                  <label className="mg-toggle" key={i}>
                    <input
                      type="checkbox"
                      checked={d.relatedNames?.includes(name) ?? false}
                      onChange={() => change({ relatedNames: toggle(d.relatedNames ?? [], name) })}
                    />
                    {name} (신규)
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <div className="dm-consent">
            <label className="mg-toggle">
              <input
                type="checkbox"
                checked={d.share}
                onChange={(e) => change({ share: e.target.checked })}
              />
              AI 맥락 공유 허용
            </label>
            <small>
              기술이사가 협업할 곳을 찾을 때 도메인과 채널의 이름, 설명, 담당 역할을 OpenAI에 보낼
              수 있습니다. 해당 업무를 맡으면 지침과 관련 지식 최대 3건도 참고합니다. 프로젝트
              권한은 그대로 유지됩니다.
            </small>
          </div>
        </div>
      </details>
    </>
  );
}
