import { productName } from './product.ts';

export const codexLoginRequired =
  productName + ' 전용 codex-home에서 ChatGPT 로그인을 확인해 주세요.';
export const codexIsolationError = 'Codex 격리를 확인할 수 없어 실행을 차단했습니다.';
// Previous releases saved this prefix before a CLI session could supply a version.
export const codexReviewPrefix = '설치된 Codex 앱 ';

// Only local checks. Login and model visibility come from the consented
// /ai/login or /ai/connect response, never from inspecting a credential file.
export type CodexDiagnostics =
  | { state: 'demo' }
  | {
      state: 'checked';
      windowsX64: boolean;
      supportedVersions: string;
      installation: 'skipped' | 'helper' | 'missing' | 'unreviewed' | 'verified' | 'unknown';
      release?: string;
      version?: string;
      isolation: 'skipped' | 'missing-home' | 'ready' | 'blocked';
    };
