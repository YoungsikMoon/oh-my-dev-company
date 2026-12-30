import { t as tr } from './i18n.ts';
import { Check } from 'lucide-react';
import { workflows } from './channelPresets.ts';
import { type Workflow, type Mode } from '../../../packages/contracts/index.ts';
const modes = {
  get analysis() {
    return tr('tasks.analyzePlan');
  },
  get development() {
    return tr('tasks.buildTest');
  },
};
export function WorkflowSelect({
  value,
  change,
}: {
  value: Workflow;
  change: (workflow: Workflow) => void;
}) {
  return (
    <label>
      {tr('workflow.taskType')}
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
      <legend>{tr('tasks.mode')}</legend>
      {(['analysis', 'development'] as const).map((m) => (
        <button type="button" key={m} aria-pressed={value === m} onClick={() => onChange(m)}>
          {value === m && <Check size={15} />}
          {modes[m]}
        </button>
      ))}
    </fieldset>
  );
}
