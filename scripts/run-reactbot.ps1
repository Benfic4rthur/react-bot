param(
  [ValidateSet("dev", "build", "start", "test", "package")]
  [string]$Action = "dev"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$ToolsBun = Join-Path $RepoRoot ".tools\bun"
$ToolsNode = Join-Path $RepoRoot ".tools\node"

if (Test-Path $ToolsBun) { $env:PATH = "$ToolsBun;$env:PATH" }
if (Test-Path $ToolsNode) { $env:PATH = "$ToolsNode;$env:PATH" }

Push-Location $RepoRoot
try {
  switch ($Action) {
    "dev" { & bun run react:dev }
    "build" { & bun run react:build }
    "start" { & bun run react:start }
    "test" { & bun run react:test }
    "package" { & bun run react:package:win }
  }
} finally {
  Pop-Location
}
