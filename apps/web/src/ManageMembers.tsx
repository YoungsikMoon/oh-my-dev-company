import { counter, t as tr } from './i18n.ts';
import { useState, type ReactNode } from 'react';
import { Pencil, Plus } from 'lucide-react';
import type { Member, Role } from '../../../packages/contracts/index.ts';
import { Editor, projectPath, type Area } from './ManagementForms';
import { Avatar } from './Avatar';

const roles: Record<Role, string> = {
  get lead() {
    return tr('chat.aiDirector2');
  },
  get pm() {
    return tr('projects.projectManagement');
  },
  get pl() {
    return tr('projects.techLead');
  },
  get front() {
    return tr('projects.frontend');
  },
  get dev() {
    return tr('projects.backend');
  },
  get design() {
    return tr('workflow.design');
  },
  get qa() {
    return tr('workflow.qa');
  },
  get security() {
    return tr('projects.security');
  },
  get ops() {
    return tr('projects.infrastructureOperations');
  },
  get skills() {
    return tr('projects.aiDevelopmentTools');
  },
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
      title={tr('projects.editTeamMember') + roles[member.role]}
      label={tr('projects.save')}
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
          {tr('projects.name')}
          <input
            required
            maxLength={40}
            value={form.name}
            autoFocus
            onChange={(e) => update({ ...form, name: e.target.value })}
          />
        </label>
        <label>
          {tr('projects.title')}
          <input
            required
            maxLength={40}
            value={form.position}
            onChange={(e) => update({ ...form, position: e.target.value })}
          />
        </label>
        <label>
          {tr('projects.reportsTo')}
          <select
            disabled={lead}
            value={form.manager ?? ''}
            onChange={(e) => update({ ...form, manager: e.target.value as Role })}
          >
            {lead ? (
              <option value="">{tr('chat.owner')}</option>
            ) : (
              project.members
                .filter((m) => !excluded.includes(m.role))
                .map((m) => (
                  <option key={m.id} value={m.role}>
                    {m.name} · {m.position}
                    {!m.active ? tr('projects.inactive') : ''}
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
          {lead ? tr('projects.aiDirectorAlwaysActive') : tr('projects.availableForAssignment')}
        </label>
      </div>
      <label>
        {tr('projects.specialty')}
        <textarea
          rows={2}
          maxLength={500}
          value={form.specialty}
          onChange={(e) => update({ ...form, specialty: e.target.value })}
        />
      </label>
      <label>
        {tr('projects.responsibilities')}
        <textarea
          rows={2}
          maxLength={500}
          value={form.responsibility}
          onChange={(e) => update({ ...form, responsibility: e.target.value })}
        />
      </label>
      <label>
        {tr('projects.instructions')}
        <textarea
          rows={3}
          maxLength={2000}
          value={form.instructions}
          onChange={(e) => update({ ...form, instructions: e.target.value })}
        />
      </label>
      <div>
        <label>
          {tr('projects.legacySkillNamesReferenceOnly')}
          <textarea
            rows={2}
            aria-invalid={invalid}
            aria-describedby="mg-skills-help"
            placeholder={tr('projects.separateNamesWithCommasOrNewLines')}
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
          {tr('projects.openSkillAndModelSettingsInANew')}
        </a>
        <small id="mg-skills-help" role={invalid ? 'alert' : undefined}>
          {invalid
            ? tr('projects.enterUpTo20Skills80CharactersEach')
            : tr('projects.skills') +
              skills.length +
              tr('projects.value20SeparateWithCommasOrNewLines')}
        </small>
        {!!available.length && (
          <details className="mg-skills">
            <summary>{tr('projects.addFromProjectSkills')}</summary>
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
                m.active ? tr('projects.active') : tr('projects.inactive2'),
                tr('delivery.edit'),
              ].join(' ')}
            >
              <Avatar name={m.name} role={m.role} size={30} />
              <span className="mg-identity">
                <strong>{m.name}</strong>
                <span>{m.position}</span>
                {!m.active && <small>{tr('projects.inactive2')}</small>}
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
        <div>
          <p className="mg-text">{tr('projects.aiAliases')}</p>
          <p className="mg-text">
            {project.archived
              ? tr('projects.restoreTheProjectInSettingsBeforeEditingMembers')
              : tr('projects.changesApplyFromTheNextRunInactiveMembers')}
          </p>
        </div>
        <strong>
          {tr('projects.active')} {members.filter((m) => m.active).length} / {members.length}
          {counter('people')}
        </strong>
      </div>
      <div className="mg-team">
        <div className="mg-person mg-title-row" aria-hidden="true">
          <span>{tr('projects.team')}</span>
          <span>{tr('projects.specialty')}</span>
          <span>{tr('projects.defaultRole')}</span>
        </div>
        {team(null)}
      </div>
      {editing && <MemberEditor {...props} member={editing} close={() => setEditing(null)} />}
    </>
  );
}
