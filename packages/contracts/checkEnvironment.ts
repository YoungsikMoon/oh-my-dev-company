export type VitestGrant = { pkg: string; stamp: string };
export type CheckState = 'available' | 'permission' | 'missing' | 'unsupported';
export type PackageChecks = {
  path: string;
  tools: string[];
  checks: { name: string; state: CheckState }[];
  fullVitest?: VitestGrant;
};
export type CheckEnvironment = {
  packages: PackageChecks[];
  runtimes: { node: string; python: boolean; rust: boolean };
  partial: boolean;
  git: boolean;
};
