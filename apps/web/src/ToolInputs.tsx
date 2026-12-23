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
            {field.required ? ' · 필수' : ''}
            {field.type === 'boolean' ? (
              <select value={value} onChange={(e) => set(e.target.value)}>
                <option value="">선택 안 함</option>
                <option value="true">예</option>
                <option value="false">아니요</option>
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
      <small>
        직원이 업무를 맡을 때마다 이 값으로 외부 서버를 조회하고 결과를 Codex에 보냅니다. 인증
        정보와 개인정보는 입력하지 마세요.
      </small>
    </div>
  );
}
