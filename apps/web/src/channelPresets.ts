import { t as tr } from './i18n.ts';
import { presets as definitions, type Workflow } from '../../../packages/contracts/index.ts';
function defaults(key: Workflow) {
  return {
    icon: definitions[key].icon,
    get name() {
      return tr(`projects.preset_${key}`);
    },
    get collaboration() {
      return tr(`projects.collaboration_${key}`);
    },
  };
}
export const presets = {
  general: defaults('general'),
  development: defaults('development'),
  bug: defaults('bug'),
  analysis: defaults('analysis'),
  design: defaults('design'),
  idea: defaults('idea'),
} satisfies Record<Workflow, ReturnType<typeof defaults>>;
export const workflows: Record<Workflow, string> = {
  get general() {
    return presets.general.name;
  },
  get development() {
    return presets.development.name;
  },
  get bug() {
    return tr('projects.fixBugs');
  },
  get analysis() {
    return presets.analysis.name;
  },
  get design() {
    return presets.design.name;
  },
  get idea() {
    return presets.idea.name;
  },
};

export const workflowOptions = Object.keys(presets) as Workflow[];

type ChannelPreset = {
  label: string;
  hint: string;
  channels: readonly Workflow[];
};

export const channelPresets: readonly ChannelPreset[] = [
  {
    get label() {
      return tr('projects.quickStart2');
    },
    get hint() {
      return tr('projects.startInGeneralAndSplitWorkIntoChannels');
    },
    channels: ['general'],
  },
  {
    get label() {
      return tr('projects.planningDesign');
    },
    get hint() {
      return tr('projects.collectIdeasAndManageDesignAndUsabilityReviews');
    },
    channels: ['general', 'design', 'idea'],
  },
  {
    get label() {
      return tr('projects.productDevelopment');
    },
    get hint() {
      return tr('projects.separateIdeasDevelopmentDesignAndBugFixes');
    },
    channels: workflowOptions,
  },
  {
    get label() {
      return tr('projects.maintenance');
    },
    get hint() {
      return tr('projects.separateReportedIssuesFromRegularCodeReviews');
    },
    channels: ['general', 'bug', 'analysis'],
  },
];

export const channelExamples: Record<Workflow, string> = {
  get general() {
    return tr('projects.organizingMaterialsWeeklyReports');
  },
  get development() {
    return tr('projects.newFeaturesAndImprovements');
  },
  get bug() {
    return tr('projects.reproducingDiagnosingAndFixingBugs');
  },
  get analysis() {
    return tr('projects.codeQualityAndSecurity');
  },
  get design() {
    return tr('projects.layoutAndUsabilityImprovements');
  },
  get idea() {
    return tr('projects.newIdeasAndFeasibilityReviews');
  },
};

// Keep the preview and creation order identical. The first channel is the default for new tasks.
export function toggleChannel(selected: readonly Workflow[], key: Workflow) {
  const next = selected.includes(key)
    ? selected.filter((item) => item !== key)
    : [...selected, key];
  return workflowOptions.filter((item) => next.includes(item));
}
