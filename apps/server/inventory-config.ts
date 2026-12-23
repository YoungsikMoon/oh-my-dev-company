import { createHash } from 'node:crypto';
import { sensitive } from './inventory-files.ts';

// Only literal identifiers go into the catalog. Commands, arguments, URLs,
// environment values and arbitrary plugin settings never leave this module.
export function identifier(value: string) {
  return /^[\p{L}\p{N}_][\p{L}\p{N}_.+-]{0,99}$/u.test(value) && !sensitive(value);
}
export const hash = (value: string) => createHash('sha256').update(value).digest('hex');

export interface Server {
  name: string;
  enabled?: boolean;
  tools?: string[];
  digest: string;
}
export function toolNames(value: unknown) {
  if (!Array.isArray(value)) return undefined;
  return [
    ...new Set(
      value.filter((name): name is string => typeof name === 'string' && identifier(name)),
    ),
  ].slice(0, 100);
}

// Read a deliberately small subset of TOML. Skip whole multiline values,
// comments and nested structures so text within an argument cannot act as a table.
function* statements(text: string) {
  let line = '';
  let quote = '';
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quote) {
      if (char === '\\' && quote[0] === '"') {
        line += text.slice(i, i + 2);
        i++;
      } else if (text.startsWith(quote, i)) {
        line += quote;
        i += quote.length - 1;
        quote = '';
      } else line += char;
    } else if (char === '"' || char === "'") {
      quote = text.startsWith(char.repeat(3), i) ? char.repeat(3) : char;
      line += quote;
      i += quote.length - 1;
    } else if (char === '#') {
      while (i + 1 < text.length && text[i + 1] !== '\n') i++;
    } else if (char === '\n' && depth === 0) {
      if (line.trim()) yield line.trim();
      line = '';
    } else {
      if (char === '[' || char === '{') depth++;
      if (char === ']' || char === '}') depth--;
      line += char;
    }
  }
  if (line.trim() && !quote && depth === 0) yield line.trim();
}

function literal(value: string) {
  if (/^'[^']*'$/.test(value)) return value.slice(1, -1);
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed === 'string') return parsed;
  } catch {
    /* unsupported string */
  }
  return '';
}

function names(value: string | undefined) {
  if (!value?.startsWith('[') || !value.endsWith(']')) return undefined;
  const result: string[] = [];
  const token = /\s*("(?:[^"\\]|\\.)*"|'[^']*')\s*(?:,|\])/y;
  let end = 1;
  while (end < value.length) {
    token.lastIndex = end;
    const next = token.exec(value);
    if (!next) return /^\s*\]$/.test(value.slice(end)) ? toolNames(result) : undefined;
    result.push(literal(next[1]));
    end = token.lastIndex;
  }
  return toolNames(result);
}

export function configuration(text: string) {
  const servers: Server[] = [];
  const plugins = new Map<string, boolean | undefined>();
  const disabled = new Set<string>();
  let header = '';
  const values = new Map<string, string>();
  function flush() {
    const enabled =
      values.get('enabled') === 'true'
        ? true
        : values.get('enabled') === 'false'
          ? false
          : undefined;
    if (/^\[\[\s*skills\s*\.\s*config\s*\]\]$/.test(header) && enabled === false) {
      const path = literal(values.get('path') ?? '');
      if (path) disabled.add(path);
    }
    const match = /^\[\s*(mcp_servers|plugins)\s*\.\s*([^\s\]]+)\s*\]$/.exec(header);
    if (!match) return;
    const key = /^[-\w]+$/.test(match[2]) ? match[2] : literal(match[2]);
    if (match[1] === 'plugins') {
      const parts = key.split('@');
      if (parts.length <= 2 && parts.every((p) => identifier(p))) plugins.set(key, enabled);
    } else if (identifier(key)) {
      const excluded = new Set(names(values.get('disabled_tools')));
      const tools = names(values.get('enabled_tools'))?.filter((name) => !excluded.has(name));
      servers.push({ name: key, enabled, tools, digest: hash(JSON.stringify([...values])) });
    }
  }
  for (const line of statements(text.replace(/^\uFEFF/, ''))) {
    if (line.startsWith('[')) {
      flush();
      header = line;
      values.clear();
    } else {
      const at = line.indexOf('=');
      if (at > 0) values.set(line.slice(0, at).trim(), line.slice(at + 1).trim());
    }
  }
  flush();
  return { servers, plugins, disabled };
}
export type Configuration = ReturnType<typeof configuration>;

export function skillFields(text: string) {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  const header = match?.[1] ?? '';
  const field = (key: string) =>
    new RegExp('^' + key + ':[ \\t]*(.+)$', 'm')
      .exec(header)?.[1]
      .trim()
      .replace(/^(['"])(.*)\1$/, '$2');
  return {
    name: field('name'),
    description: field('description'),
    body: text.slice(match?.[0].length ?? 0),
  };
}

export function skillDependencies(agent: string) {
  return [
    ...new Set(
      [
        ...agent.matchAll(
          /^\s*-\s*type:\s*["']?mcp["']?\s*\r?\n\s*value:\s*["']?([\w.-]+)["']?\s*$/gm,
        ),
      ]
        .map((m) => m[1])
        .filter(identifier),
    ),
  ].slice(0, 20);
}
