export const browserModes = [
  'desktop-light',
  'desktop-dark',
  'mobile-light',
  'mobile-dark',
] as const;
export type BrowserMode = (typeof browserModes)[number];

export type BrowserFrame = {
  mode: BrowserMode;
  image: string;
  ok: boolean;
  steps: number;
  issue?: string;
  visual?: string;
};
export type BrowserAttempt = {
  base: string;
  scenarioHash: string;
  tree: string;
  sources: string[];
  ok: boolean;
  baseline: BrowserFrame[];
  candidate: BrowserFrame[];
};

// Screenshots are returned only by the dedicated local evidence endpoint.
// Original paths, comparison fingerprints and Git identifiers stay on disk.
export type BrowserEvidence = {
  runId: string;
  postId: string;
  projectId: string;
  round: number;
  attempts: {
    ok: boolean;
    baseline: Omit<BrowserFrame, 'visual'>[];
    candidate: (Omit<BrowserFrame, 'visual'> & { changed?: boolean })[];
  }[];
};
export type BrowserSummary = Omit<BrowserEvidence, 'attempts'> & {
  available: boolean;
  passed?: number;
};
