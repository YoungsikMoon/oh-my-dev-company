import { t as tr } from './i18n.ts';
// People keep the same initials and colour in the inbox, chat and reports.
const roleHues: Record<string, number> = {
  lead: 248,
  pm: 162,
  pl: 26,
  front: 207,
  dev: 194,
  design: 324,
  qa: 40,
  security: 142,
  ops: 275,
  skills: 10,
  owner: 215,
};

export function Avatar({
  name,
  role,
  title,
  size = 28,
}: {
  name: string;
  role?: string;
  title?: string;
  size?: number;
}) {
  const hue =
    role && Object.hasOwn(roleHues, role)
      ? roleHues[role]
      : Array.from(name).reduce((v, c) => (v * 31 + c.codePointAt(0)!) % 360, 0);
  const words = name.trim().split(/\s+/);
  const first = Array.from(words[0])[0]?.toUpperCase() || '·';
  const last = words.length > 1 ? Array.from(words.at(-1)!)[0]?.toUpperCase() : '';
  const pair = size >= 24 && /^[A-Z]{2}$/.test(first + last);
  return (
    <span
      className="staff-avatar"
      title={title ?? name}
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        fontSize: Math.max(pair ? 10 : 11, Math.round(size * (pair ? 0.36 : 0.43))),
        color: 'light-dark(hsl(' + hue + ' 53% 32%),hsl(' + hue + ' 70% 85%))',
        backgroundColor: 'light-dark(hsl(' + hue + ' 63% 92%),hsl(' + hue + ' 28% 25%))',
      }}
    >
      {pair ? first + last : first}
    </span>
  );
}

export function People({
  members,
  max = 4,
  size = 25,
}: {
  members: { name: string; role: string; position: string }[];
  max?: number;
  size?: number;
}) {
  if (!members?.length) return null;
  const names = members.map((m) => m.name + ' · ' + m.position).join(', ');
  return (
    <span
      className="staff-group"
      role="img"
      aria-label={tr('desk.teamMembers') + names}
      title={names}
    >
      {members.slice(0, max).map((m) => (
        <Avatar key={m.role} {...m} size={size} title={names} />
      ))}
      {members.length > max && <span className="more-staff">+{members.length - max}</span>}
    </span>
  );
}
