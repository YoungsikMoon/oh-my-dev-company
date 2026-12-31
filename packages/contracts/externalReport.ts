import schema from './external-report.schema.json' with { type: 'json' };

/** User-supplied descriptions only. Paths are labels, never file handles. */
export interface ExternalReport {
  summary?: string;
  changes?: string[];
  commits?: { id: string; title?: string }[];
  files?: {
    path: string;
    kind?: 'added' | 'modified' | 'deleted' | 'moved';
    added?: number;
    removed?: number;
  }[];
  checks?: {
    name: string;
    status: 'passed' | 'failed' | 'skipped' | 'unknown';
    detail?: string;
  }[];
  metrics?: { name: string; before: string; after: string }[];
  risks?: string[];
  original?: 'applied' | 'unchanged' | 'unknown';
  next?: string;
}

// The same fixed field definitions drive the native validator and MCP schema.
type Field = {
  type: string;
  properties?: Record<string, Field>;
  required?: string[];
  items?: Field;
  maxItems?: number;
  minimum?: number;
  maximum?: number;
  maxLength?: number;
  pattern?: string;
  enum?: string[];
};

function matches(value: unknown, field: Field, key = ''): boolean {
  switch (field.type) {
    case 'object': {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
      const entries = Object.entries(value);
      const allowed = field.properties!;
      return (
        entries.length > 0 &&
        (field.required ?? []).every((k) => Object.hasOwn(value, k)) &&
        entries.every(([k, v]) => Object.hasOwn(allowed, k) && matches(v, allowed[k], k))
      );
    }
    case 'array':
      return (
        Array.isArray(value) &&
        value.length <= field.maxItems! &&
        Array.from(value).every((item) => matches(item, field.items!))
      );
    case 'integer':
      return (
        typeof value === 'number' &&
        Number.isSafeInteger(value) &&
        value >= field.minimum! &&
        value <= field.maximum!
      );
    case 'string':
      if (typeof value !== 'string' || !value.trim() || /[\0\uD800-\uDFFF]/u.test(value))
        return false;
      if (field.enum) return field.enum.includes(value);
      if (field.pattern) return new RegExp(field.pattern).test(value);
      if (value.length > field.maxLength!) return false;
      return (
        key !== 'path' ||
        (!/[\\:\p{Cc}]/u.test(value) &&
          value.split('/').every((s) => !!s && s === s.trim() && s !== '.' && s !== '..'))
      );
    default:
      return false;
  }
}

export function isExternalReport(value: unknown): value is ExternalReport {
  return (
    matches(value, schema) && new TextEncoder().encode(JSON.stringify(value)).length <= 32 * 1024
  );
}
