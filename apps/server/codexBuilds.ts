// Windows x64 Store builds only. Follow docs/release.md before adding a
// digest. The package version and a self-reported CLI version are not proof.
const reviewedBuilds = [
  {
    cli: '0.178.0-alpha.5',
    sha256: '99abe8e68b162c0fea1b4ebd536bd71d15bfb573f5fd884bc1782c8b2cbc1a44',
  },
  {
    cli: '0.179.0',
    sha256: '682a6cdcb52e465a186ec5f075d12a38d1cf49a9b220bb2303303e922fdc5f4e',
  },
  {
    cli: '0.180.0-alpha.5',
    sha256: '572ad2b9778a2ff7c793b82321290502dcc518dd933d9f24af27bf520535c024',
  },
  {
    cli: '0.180.0-alpha.5.1',
    sha256: '354298e06c4272b6e5413bfd0554bc8f35e7862bc0dabe432909948964751beb',
  },
  {
    cli: '0.180.0-alpha.5.1',
    sha256: 'fec77e622ad6f7f56da64dfc0cfc52adc0b5e2d86fe05c70460c2ec1c3d2c330',
  },
];

const byDigest = new Map<string, string>();
for (const { cli, sha256 } of reviewedBuilds) {
  if (
    !/^\d+\.\d+\.\d+(?:-[0-9a-zA-Z.-]+)?$/.test(cli) ||
    !/^[0-9a-f]{64}$/.test(sha256) ||
    byDigest.has(sha256)
  )
    throw new Error('Codex 지원 목록에서 버전과 실행 파일 해시를 확인하세요.');
  byDigest.set(sha256, cli);
}

export const supportedVersions = [...new Set(byDigest.values())].join(', ');

export function lookupReviewedCli(digest: string) {
  return byDigest.get(digest);
}
