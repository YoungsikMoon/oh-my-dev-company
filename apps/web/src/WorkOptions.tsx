import { Check } from 'lucide-react';
import { workflows, type Workflow, type Mode } from '../../../packages/contracts/index.ts';
const modes = { analysis: '분석·설계', development: '개발·검증' };
export function WorkflowSelect({
  value,
  change,
}: {
  value: Workflow;
  change: (workflow: Workflow) => void;
}) {
  return (
    <label>
      업무 유형
      <select value={value} onChange={(e) => change(e.target.value as Workflow)}>
        {Object.entries(workflows).map(([id, label]) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}
export function ModeSelect({ value, onChange }: { value: Mode; onChange: (next: Mode) => void }) {
  return (
    <fieldset className="mode">
      <legend>실행 범위</legend>
      {(['analysis', 'development'] as const).map((m) => (
        <button type="button" key={m} aria-pressed={value === m} onClick={() => onChange(m)}>
          {value === m && <Check size={15} />}
          {modes[m]}
        </button>
      ))}
    </fieldset>
  );
}
