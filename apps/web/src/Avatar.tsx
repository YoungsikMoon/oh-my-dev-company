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
  const initial = Array.from(name.trim())[0]?.toUpperCase() || '·';
  return (
    <span
      className="staff-avatar"
      title={title ?? name}
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        fontSize: Math.max(11, Math.round(size * 0.43)),
        color: 'light-dark(hsl(' + hue + ' 53% 32%),hsl(' + hue + ' 70% 85%))',
        backgroundColor: 'light-dark(hsl(' + hue + ' 63% 92%),hsl(' + hue + ' 28% 25%))',
      }}
    >
      {initial}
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
    <span className="staff-group" role="img" aria-label={'참여 직원 ' + names} title={names}>
      {members.slice(0, max).map((m) => (
        <Avatar key={m.role} {...m} size={size} title={names} />
      ))}
      {members.length > max && <span className="more-staff">+{members.length - max}</span>}
    </span>
  );
}
