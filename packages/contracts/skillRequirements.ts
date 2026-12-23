import type { CatalogItem } from './ai.ts';
import type { SkillNeed } from './skillAvailability.ts';

// Capability hints for common integrations whose catalog descriptions may be
// truncated, localized or just "로컬 SKILL.md 지침". No cache paths, versions or
// grants are identifiers here. A project/custom skill may reuse a package name.
const integrations = new Map<string, SkillNeed>();
function group(need: SkillNeed, names: string) {
  for (const name of names.trim().split(/\s+/)) integrations.set(name, need);
}
group('browser', 'browser-qa computer-use esign-field-placement plan-canvas terminal-opener');
group(
  'documents',
  'documents spreadsheets presentations pdf master-agreement-generator template-creator visa-doc-translate',
);
group('video', 'video-understanding videodb');
group('pets', 'pets create-pet update-pet');
group(
  'media',
  'blender-motion-state-inspection fal-ai-media imagegen ios-icon-gen manim-video physical-ai-neural-reconstruction taste-application taste-distillation tasteforge-video ui-demo video-editing',
);
group(
  'git',
  'finishing-a-development-branch gh-address-comments gh-fix-ci github github-ops ponytail-task-to-pr project-flow-ops using-git-worktrees yeet',
);
group(
  'web',
  'aiq-research deep-research devday-guide documentation-lookup huggingface-datasets huggingface-papers ito-compute laravel-plugin-discovery openai-docs research-ops scientific-db-pubmed-database scientific-pkg-gget search-first skill-scout',
);
group(
  'service',
  'connections-optimizer customer-billing-ops email-ops google-workspace-ops knowledge-ops maintain-space manage-schedules match-settings-to-the-task messages-ops openai-platform-api-key operator-approval-loop organize-space page-comments plugin-management sites sites-remix write-page',
);
group(
  'agents',
  'agent-eval autonomous-agent-harness brainstorming brand-discovery claude-devfleet continuous-agent-loop council council-multi-model dev-team dispatching-parallel-agents dmux-workflows gan-style-harness iterative-retrieval nanoclaw-repl opensource-pipeline parallel-execution-optimizer ralphinho-rfc-pipeline requesting-code-review santa-method skill-comply subagent-driven-development team-agent-orchestration team-builder using-superpowers',
);
group(
  'setup',
  'ck config-gc configure-ecc continuous-learning continuous-learning-v2 cost-tracking create-statusline deepseek-harness-setup delivery-gate nasiko-control-plane nemoclaw-user-get-started plankton-code-quality safety-guard skill-installer skill-stocktake story-lifecycle token-card unified-memory',
);
group(
  'shell',
  'agent-runtime-gateway-smoke-test aiq-deploy benchmark benchmark-optimization-loop canary-watch data-throughput-accelerator dynamo-interconnect-check dynamo-router-starter formal-verify hf-cli huggingface-community-evals huggingface-trackio laravel-verification physical-ai-infrastructure-setup-and-resilient-scaling quarkus-verification reverse-engineer-anything security-bounty-hunter security-scan springboot-verification terminal-ops uncloud verification-loop',
);
group(
  'tests',
  'eval-harness healthcare-eval-harness module-regression tdd-workflow test-collaboration test-driven-development verification-before-completion',
);
group(
  'preview',
  'accessibility dashboard-builder design-system frontend-design-direction frontend-slides impeccable motion-advanced openai-computer-use product-lens remotion-video-creation workspace-surface-audit',
);
group(
  'lookup',
  'agents agents-sdk carrier-relationship-management chatgpt-app-submission cisco-ios-patterns competitive-platform-analysis counterparty-channel-discipline enterprise-agent-ops finance-billing-ops hipaa-compliance ito-baskets logistics-exception-management mailtrap-email-integration market-research marketing-campaign mcp-server-patterns network-bgp-diagnostics network-interface-health nextjs-turbopack osint-investigation prediction-market-oracle-research scientific-thinking-literature-review seo unified-notifications-ops',
);
group(
  'context',
  'agent-architecture-audit agent-introspection-debugging agent-sort architecture-decision-records automation-audit-ops blueprint brownfield-retrospective code-tour codebase-onboarding context-budget conventional-commit-review docs-governance ecc-guide ecc-recipes ecc-tools-cost-audit git-workflow hermes-imports i18n-sync inherit-legacy-style living-docs-governance ponytail-audit ponytail-debt production-audit recursive-decision-ledger review-agent rules-distill strategic-compact token-budget-advisor',
);
group(
  'validation',
  'agent-security-hardening agentic-engineering agentic-os angular-developer benchmark-methodology bun-runtime contract-first cuopt-user-rules dynamic-workflow-mode executing-plans homelab-vlan-segmentation homelab-wireguard-vpn hookify-rules humanize-korean latency-critical-systems ml-adoption-playbook mle-workflow openclaw-persona-forge prompt-caching-strategy skill-creator skill-host-compat systematic-debugging tinystruct-patterns transformers-js writing-skills',
);

function known(item: CatalogItem, name: string) {
  if ((item.managed || item.projectId) && item.skillNeed) return;
  if (/^figma-/.test(name)) return 'figma';
  if (/^artifact-template-/.test(name)) return 'documents';
  if (/^omniverse-/.test(name)) return 'media';
  if (/^orch-/.test(name)) return 'agents';
  if (/-(testing|tdd)$/.test(name) && name !== 'swift-protocol-di-testing') return 'tests';
  if (name === 'setup' && item.pluginId)
    return item.source.includes('/openai-developers/') ? 'service' : 'setup';
  return integrations.get(name);
}

// The body is inspected locally during import/discovery. Match concrete tool
// requests, not isolated nouns in example code, links, or prohibitions. Store
// only a capability key. This is a compatibility estimate, never permission.
const requests: [SkillNeed, RegExp][] = [
  [
    'video',
    /video[_-]understanding|(?:analyse|analyze|watch|transcribe) (?:the |a |an )?(?:uploaded )?video|(?:동?영상|비디오)(?: 파일)?(?:을|를)? (?:직접 )?(?:업로드|분석|재생)/i,
  ],
  [
    'figma',
    /(?:call|invoke|use|required?[: ]+).{0,30}(?:figma[ _-]mcp|get_design_context|get_figma_data)|figma.{0,18}(?:원본|파일|노드).{0,15}(?:조회|가져|편집)/i,
  ],
  [
    'mcp',
    /mcp__[\w-]+__\w+|(?:must (?:use|call)|requires?|invoke|call)\b.{0,45}\bmcp\b|\bmcp (?:server|tool) (?:is )?(?:required|mandatory)|MCP.{0,30}(?:호출|연결해야|필수|사용해야)/i,
  ],
  [
    'browser',
    /(?:open|launch|control|drive|navigate|automate|click in) (?:a |the )?(?:web )?browser|(?:use|run|requires?) (?:the )?(?:playwright|puppeteer|selenium|computer[_-]use)|브라우저.{0,30}(?:실행|조작|열어|열고|클릭|접속)|화면.{0,12}(?:직접 조작|클릭하세요)/i,
  ],
  [
    'media',
    /(?:call|use|invoke).{0,20}(?:image[_-]?gen\b|ffmpeg\b)|(?:generate|render) (?:an? |the )?(?:image|video)\b|(?:이미지|영상)(?:를|을)? (?:직접 )?(?:생성|렌더링)/i,
  ],
  [
    'documents',
    /(?:export|create|render|edit) (?:an? |the )?(?:\.?docx|\.?pdf|\.?xlsx|\.?pptx)\b|(?:PDF|Word|워드|엑셀) (?:파일|문서).{0,15}(?:만들|생성|편집)/i,
  ],
  [
    'git',
    /(?:run|execute|invoke)\s+[\x60"']?(?:gh |git )|(?:git (?:push|commit|checkout)|gh (?:pr|issue))\b.{0,16}실행/i,
  ],
  [
    'agents',
    /(?:spawn|dispatch|launch|start|delegate to) (?:an? |the |multiple )?(?:sub[- ]?agents?|parallel agents?)\b|(?:하위|병렬) 에이전트.{0,12}(?:생성|호출|위임|실행)/i,
  ],
  [
    'web',
    /(?:search|browse) the (?:web|internet)|(?:use|call|invoke) (?:the )?(?:web[_. -]search|web\.run)|(?:웹|인터넷)(?:에서|을)? (?:직접 |실시간 )?검색/i,
  ],
  [
    'shell',
    /(?:run|execute|invoke)\s+[\x60"']?(?:(?:an? |the )?(?:shell|terminal|command|script)\b|(?:npm|pnpm|npx|python3?|node|cargo|bash|powershell|curl|docker|pytest)\b|\.?\/?scripts\/)|(?:shell|terminal|cli) (?:access )?(?:is )?required|(?:터미널|명령어?|CLI|셸|스크립트|npm |python ).{0,28}(?:실행해야|실행하|실행해|실행한|실행할 것|실행 필수|필수)/i,
  ],
  [
    'service',
    /(?:send (?:an? |the )?email|upload (?:the |a )?file|call (?:an? |the )?(?:external )?api)\b|(?:메일|이메일).{0,18}(?:전송|발송)|(?:외부 )?API.{0,18}호출/i,
  ],
];
export function inspectSkillText(text: string): SkillNeed {
  let partial = false;
  let example = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (/^(?:\x60{3}|~~~)/.test(line)) {
      example = !example;
      continue;
    }
    if (example || /^(?:\/\/|예시)|\b(?:example|e\.g\.)[,: ]/i.test(line)) continue;
    if (
      !line ||
      /^(?:https?:|#)|\b(?:do not|don't|never|without|no need to|must not|not required|cannot)\b|(?:금지|불필요|하지 마|하지 않|필요 없|하지 않도록)/i.test(
        line,
      )
    )
      continue;
    const hit = requests.find(([, rule]) => rule.test(line));
    if (!hit) continue;
    if (
      /\b(?:optionally|optional|if available|if needed|may also|can optionally)\b|선택 사항|필요(?:한 경우|시)|가능하면/i.test(
        line,
      )
    )
      partial = true;
    else if (hit[0] === 'agents' && /\buse when\b/i.test(line)) continue;
    else return hit[0];
  }
  return partial ? 'validation' : 'text';
}

export function skillRequirement(item: CatalogItem, name: string): SkillNeed {
  if (item.skillNeed === 'missing') return 'missing';
  const profile = known(item, name);
  // For known multi-step recipes, e.g. writing and then running tests, the
  // text-only steps remain useful even if the scan finds an executable step.
  if (profile) return profile;
  if (item.skillNeed && item.skillNeed !== 'text') return item.skillNeed;
  return inspectSkillText(name + '\n' + item.description);
}
