export const sourceExtension =
  /\.(?:md|txt|[cm]?[jt]sx?|pyi?|java|kt|kts|go|rs|rb|swift|php|cs|[ch](?:pp|xx)?|hpp|scala|vue|svelte|html?|scss|sass|css|less|sql|sh|ps1|json|ya?ml|xml|toml|dart|lua|r)$/i;
export const reserved =
  /^(?:node_modules|venv|__pycache__|AGENTS(?:\.override)?\.md|SKILL\.md)$|(?:^|[-._ ])(?:env|auth|secrets?|credentials?|tokens?|passwords?|private[-_]?key|api[-_]?key|service[-_]?account|kubeconfig|netrc|npmrc|cookies?|id_rsa|id_ed25519|appsettings|local)(?:$|[-._ ])/i;

export function sensitive(text: string) {
  const credential =
    /-----BEGIN [\w ]*PRIVATE KEY-----|\b(?:sk-[\w-]{16,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|AKIA[0-9A-Z]{16}|Bearer\s+[a-z0-9._~-]{8,})|:\/\/[^\s/:]+:[^\s/]+@/i;
  const assignment =
    /(?:api[_-]?key|access[_-]?key|secret|password|passwd|authorization|token)["']?\s*[:=]\s*["'][^"'\r\n]+/i;
  // Each line starts a new match. Keep the prefix on that line so a file
  // with many blank lines cannot trigger quadratic backtracking.
  const plain =
    /^[^\S\r\n\u2028\u2029]*[\w.-]*(?:api[_-]?key|secret|password|passwd|token)\s*[:=]\s*[\w+./-]{6,}\s*$/im;
  return credential.test(text) || assignment.test(text) || plain.test(text);
}

export function privateText(value: string) {
  return (
    sensitive(value) ||
    /(?:비밀번호|비밀키|인증키|토큰|authorization|api[_ -]?key|secret|password|passwd|token)\s*(?:["']\s*)?[:=]\s*\S+/i.test(
      value,
    )
  );
}
