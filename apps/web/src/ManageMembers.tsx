import { useState, type ReactNode } from 'react';
import { Pencil, Plus } from 'lucide-react';
import type { Member, Role } from '../../../packages/contracts/index.ts';
import { Editor, projectPath, type Area } from './ManagementForms';

const roles: Record<Role, string> = {
  lead: '기술이사',
  pm: '프로젝트 관리',
  pl: '기술 리더',
  front: '프런트엔드',
  dev: '백엔드',
  design: '디자인',
  qa: '품질 검증',
  security: '보안',
  ops: '인프라·운영',
  skills: 'AI 개발환경',
};

// A manager must be outside the entire branch rooted at this employee.
function branch(members: Member[], role: Role): Role[] {
  return [
    role,
    ...members.filter((m) => m.manager === role).flatMap((m) => branch(members, m.role)),
  ];
}

function MemberEditor({
  project,
  member,
  busy,
  save,
  close,
}: Area & { member: Member; close: () => void }) {
  const [version] = useState(project.version);
  const [form, update] = useState(member);
  const [skillText, setSkillText] = useState(member.skills.join('\n'));
  const skills = [
    ...new Set(
      skillText
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
  const available = [
    ...new Set(project.folder?.skills.map((path) => path.split(/[\\/]/).at(-2) || path)),
  ];
  const invalid = skills.length > 20 || skills.some((skill) => skill.length > 80);
  const excluded = branch(project.members, member.role);
  const lead = member.role === 'lead';
  return (
    <Editor
      title={'직원 수정 · ' + roles[member.role]}
      label="저장"
      busy={busy}
      close={close}
      stale={version !== project.version}
      disabled={!form.name.trim() || !form.position.trim() || invalid}
      submit={() =>
        save(projectPath(project) + '/members', {
          version,
          member: {
            ...form,
            name: form.name.trim(),
            position: form.position.trim(),
            skills,
          },
        })
      }
    >
      <div className="mg-pair">
        <label>
          직원명
          <input
            required
            maxLength={40}
            value={form.name}
            autoFocus
            onChange={(e) => update({ ...form, name: e.target.value })}
          />
        </label>
        <label>
          직책
          <input
            required
            maxLength={40}
            value={form.position}
            onChange={(e) => update({ ...form, position: e.target.value })}
          />
        </label>
        <label>
          직속 상급자
          <select
            disabled={lead}
            value={form.manager ?? ''}
            onChange={(e) => update({ ...form, manager: e.target.value as Role })}
          >
            {lead ? (
              <option value="">대표</option>
            ) : (
              project.members
                .filter((m) => !excluded.includes(m.role))
                .map((m) => (
                  <option key={m.id} value={m.role}>
                    {m.name} · {m.position}
                    {!m.active ? ' (비활성)' : ''}
                  </option>
                ))
            )}
          </select>
        </label>
        <label className="mg-toggle">
          <input
            type="checkbox"
            checked={form.active}
            disabled={lead}
            onChange={(e) => update({ ...form, active: e.target.checked })}
          />
          {lead ? '기술이사 상시 활성' : '업무 배정 허용'}
        </label>
      </div>
      <label>
        전문 분야
        <textarea
          rows={2}
          maxLength={500}
          value={form.specialty}
          onChange={(e) => update({ ...form, specialty: e.target.value })}
        />
      </label>
      <label>
        업무 책임
        <textarea
          rows={2}
          maxLength={500}
          value={form.responsibility}
          onChange={(e) => update({ ...form, responsibility: e.target.value })}
        />
      </label>
      <label>
        업무 지침
        <textarea
          rows={3}
          maxLength={2000}
          value={form.instructions}
          onChange={(e) => update({ ...form, instructions: e.target.value })}
        />
      </label>
      <div>
        <label>
          기존 스킬 이름 (참고용)
          <textarea
            rows={2}
            aria-invalid={invalid}
            aria-describedby="mg-skills-help"
            placeholder="이름을 줄바꿈이나 쉼표로 구분해 주세요."
            value={skillText}
            onChange={(e) => setSkillText(e.target.value)}
          />
        </label>
        <a
          className="link"
          href={
            '/board?project=' + encodeURIComponent(project.id) + '&panel=ai&edit=' + member.role
          }
          target="_blank"
          rel="noopener noreferrer"
        >
          실제 스킬·모델 설정 열기 (새 탭)
        </a>
        <small id="mg-skills-help" role={invalid ? 'alert' : undefined}>
          {invalid
            ? '이름은 80자 이내로, 스킬은 20개까지 입력해 주세요.'
            : '스킬 ' + skills.length + ' / 20개 · 이름을 줄바꿈이나 쉼표로 구분합니다.'}
        </small>
        {!!available.length && (
          <details className="mg-skills">
            <summary>프로젝트 스킬에서 추가</summary>
            <div>
              {available.map((skill) => (
                <button
                  type="button"
                  className="outline"
                  key={skill}
                  disabled={skills.includes(skill) || skills.length >= 20 || skill.length > 80}
                  onClick={() => setSkillText([...skills, skill].join('\n'))}
                >
                  <Plus size={13} />
                  {skill}
                </button>
              ))}
            </div>
          </details>
        )}
      </div>
    </Editor>
  );
}

export default function ManageMembers(props: Area) {
  const { project, busy } = props;
  const { members } = project;
  const [editing, setEditing] = useState<Member | null>(null);
  function team(manager: Role | null): ReactNode {
    const reports = members.filter((m) => m.manager === manager);
    if (!reports.length) return null;
    return (
      <ul>
        {reports.map((m) => (
          <li key={m.id}>
            <button
              className="mg-person"
              disabled={busy || project.archived}
              onClick={() => setEditing(m)}
              aria-label={[
                m.name,
                m.position,
                roles[m.role],
                m.active ? '활성' : '비활성',
                '수정',
              ].join(' ')}
            >
              <span className={m.active ? 'picture ai' : 'picture'}>{Array.from(m.name)[0]}</span>
              <span className="mg-identity">
                <strong>{m.name}</strong>
                <span>{m.position}</span>
                {!m.active && <small>비활성</small>}
              </span>
              <span className="mg-specialty">
                {m.specialty || m.responsibility || roles[m.role]}
              </span>
              <span className="mg-role">{roles[m.role]}</span>
              <Pencil size={14} />
            </button>
            {team(m.role)}
          </li>
        ))}
      </ul>
    );
  }
  return (
    <>
      <div className="mg-line mg-toolbar">
        <p className="mg-text">
          {project.archived
            ? '프로젝트 설정에서 복원한 뒤 직원을 수정할 수 있습니다.'
            : '변경 사항은 다음 회차부터 적용됩니다. 비활성 직원은 새 업무에 배정되지 않습니다.'}
        </p>
        <strong>
          활성 {members.filter((m) => m.active).length} / {members.length}명
        </strong>
      </div>
      <div className="mg-team">
        <div className="mg-person mg-title-row" aria-hidden="true">
          <span>조직도</span>
          <span>전문 분야</span>
          <span>기본 역할</span>
        </div>
        {team(null)}
      </div>
      {editing && <MemberEditor {...props} member={editing} close={() => setEditing(null)} />}
    </>
  );
}
