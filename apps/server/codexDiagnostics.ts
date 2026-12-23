import type { CodexDiagnostics } from '../../packages/contracts/codexDiagnostics.ts';
import {
  checkCodexFolders,
  CodexHelperError,
  CodexInstallError,
  supportedVersions,
  verifyBinary,
} from './codex-process.ts';

type LocalChecks = {
  windowsX64: boolean;
  verify: typeof verifyBinary;
  folders: typeof checkCodexFolders;
};

export async function diagnoseCodex(
  checks: LocalChecks = {
    windowsX64: process.platform === 'win32' && process.arch === 'x64',
    verify: verifyBinary,
    folders: checkCodexFolders,
  },
): Promise<CodexDiagnostics> {
  const result: CodexDiagnostics = {
    state: 'checked',
    windowsX64: checks.windowsX64,
    supportedVersions,
    installation: 'skipped',
    isolation: 'skipped',
  };
  if (!checks.windowsX64) return result;
  try {
    const { release, version } = await checks.verify(AbortSignal.timeout(15_000));
    result.release = release;
    result.version = version;
    result.installation = 'verified';
  } catch (error) {
    // Never serialize OS errors, executable locations or user-specific paths.
    if (error instanceof CodexInstallError) {
      result.installation = error.release ? 'unreviewed' : 'missing';
      result.release = error.release;
    } else result.installation = error instanceof CodexHelperError ? 'helper' : 'unknown';
  }
  try {
    result.isolation = checks.folders();
  } catch {
    result.isolation = 'blocked';
  }
  return result;
}
