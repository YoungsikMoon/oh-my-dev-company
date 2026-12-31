import type { CheckStatus } from './index.ts';

// Explanations only. The model never supplies verification or approval state.
export interface ReportExplanation {
  conclusion: string;
  changes: string[];
  impact: string;
  problem: string;
  solution: string;
  risks: string[];
  unverified: string[];
  next: string;
}

// A snapshot at round.closed. Consult the current delivery before applying.
// Commit and verified paths stay on the same event, evidence IDs on its report.
export interface ReportBrief extends ReportExplanation {
  deliverable?: string;
  review: 'passed' | 'failed' | 'skipped';
  approval: 'pending' | 'none';
  checks: { status: CheckStatus; text: string }[];
  performance: {
    criterion: string;
    beforeMs: number;
    afterMs: number;
    improvementPercent: number;
    runsPerBatch: number;
  }[];
  references: string[];
}
