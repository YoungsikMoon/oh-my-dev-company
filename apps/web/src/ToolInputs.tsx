import { t } from './i18n.ts';
import type { McpTool } from '../../../packages/contracts/ai.ts';

export function ToolInputs({
  tool,
  values,
  update,
}: {
  tool: McpTool;
  values: Record<string, string>;
  update: (values: Record<string, string>) => void;
}) {
  return (
    <div className="ai-mcp-inputs">
      {tool.fields.map((field) => {
        const value = Object.hasOwn(values, field.name) ? values[field.name] : '';
        const set = (v: string) => update({ ...values, [field.name]: v });
        return (
          <label key={field.name}>
            {field.name}
            {field.required ? t('tools.required') : ''}
            {field.type === 'boolean' ? (
              <select value={value} onChange={(e) => set(e.target.value)}>
                <option value="">{t('tools.notSelected')}</option>
                <option value="true">{t('tools.yes')}</option>
                <option value="false">{t('tools.no')}</option>
              </select>
            ) : (
              <input
                value={value}
                type={field.type === 'string' ? 'text' : 'number'}
                step={field.type === 'integer' ? '1' : 'any'}
                maxLength={500}
                autoComplete="off"
                onChange={(e) => set(e.target.value)}
              />
            )}
          </label>
        );
      })}
      <small>{t('tools.eachAssignmentSendsThisValueToThe')}</small>
    </div>
  );
}
