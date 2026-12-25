# Run only on disposable GitHub-hosted VMs. No changes to a developer's machine.
$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') {
  throw 'These installer tests run on GitHub-hosted Windows VMs only.'
}
$version = (Get-Content -LiteralPath 'desktop/package.json' -Raw | ConvertFrom-Json).version
$arch = node -p "process.arch"
if ($arch -notin 'x64','arm64') { throw 'Unsupported Windows test architecture' }
$prefix = Join-Path (Get-Location) "artifacts/desktop/Collision-$version-windows-$arch"

function Test-CollisionPackage {
  param([string] $Directory)
  $applications = @(Get-ChildItem -LiteralPath $Directory -File -Recurse -Filter 'Collision.exe')
  if ($applications.Length -ne 1) { throw "Expected a single application in $Directory" }
  node 'desktop/tools/smoke.mjs' "--executable=$($applications[0].FullName)"
  if ($LASTEXITCODE -ne 0) { throw "Application did not launch from $Directory" }
}

# An administrative image extracts MSI contents without installing a second
# copy on top of the NSIS installation.
if ($arch -eq 'x64') {
  $msiDir = Join-Path $env:RUNNER_TEMP 'collision-msi'
  $arguments = @('/a', ('"' + $prefix + '.msi"'), '/qn', ('TARGETDIR="' + $msiDir + '"'))
  $process = Start-Process -FilePath 'msiexec.exe' -ArgumentList $arguments -Wait -PassThru -WindowStyle Hidden
  if ($process.ExitCode -ne 0) { throw "MSI administrative extraction failed, code $($process.ExitCode)" }
  Test-CollisionPackage $msiDir
}

$installDir = Join-Path $env:RUNNER_TEMP 'collision-nsis'
$process = Start-Process -FilePath "$prefix.exe" -ArgumentList @('/S', "/D=$installDir") -Wait -PassThru -WindowStyle Hidden
if ($process.ExitCode -ne 0) { throw "NSIS install failed, code $($process.ExitCode)" }
Test-CollisionPackage $installDir
