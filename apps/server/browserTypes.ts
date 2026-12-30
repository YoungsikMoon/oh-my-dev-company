export type Source = { path: string; text: string };
export type { BrowserAttempt, BrowserFrame } from '../../packages/contracts/browser.ts';
export type BrowserInput = {
  sources: Source[];
  scenario: unknown;
  signal: AbortSignal;
  check: () => void;
};
