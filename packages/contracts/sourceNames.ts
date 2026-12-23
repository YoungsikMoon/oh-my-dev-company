export const sourceExtension =
  /\.(?:md|txt|[cm]?[jt]sx?|pyi?|java|kt|kts|go|rs|rb|swift|php|cs|[ch](?:pp|xx)?|hpp|scala|vue|svelte|html?|scss|sass|css|less|sql|sh|ps1|json|ya?ml|xml|toml|dart|lua|r)$/i;
export const reserved =
  /^(?:node_modules|venv|__pycache__|AGENTS(?:\.override)?\.md|SKILL\.md)$|(?:^|[-._ ])(?:env|auth|secrets?|credentials?|tokens?|passwords?|private[-_]?key|api[-_]?key|service[-_]?account|kubeconfig|netrc|npmrc|cookies?|id_rsa|id_ed25519|appsettings|local)(?:$|[-._ ])/i;
