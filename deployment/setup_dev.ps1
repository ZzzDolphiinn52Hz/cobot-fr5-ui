<#
.SYNOPSIS
    Automated reproducible Windows development setup for FAIRINO FR5 Control Center (Phase 4.2.1).
.DESCRIPTION
    Verifies required system tools (Python 3.11 64-bit, Node.js >= 20, npm, Git), creates or validates
    the local .venv, installs locked Python development dependencies, runs pip check, verifies offline
    FAIRINO SDK import, installs frontend dependencies via npm ci, builds the frontend, runs
    check_environment.ps1, and optionally runs the full mock/isolated regression test suite.
.PARAMETER RunTests
    Run Python unittest and Frontend typecheck/lint/test after setup completes (Mock/isolated only).
#>
[CmdletBinding()]
param(
    [switch]$RunTests
)

$ErrorActionPreference = 'Stop'

$RepoRoot = (Resolve-Path (Split-Path -Parent $PSScriptRoot)).Path
$EnvJsonPath = Join-Path $RepoRoot 'environment.json'
$VenvDir = Join-Path $RepoRoot '.venv'
$VenvPython = Join-Path $VenvDir 'Scripts\python.exe'
$WebDir = Join-Path $RepoRoot 'web_frontend'
$CheckScript = Join-Path $PSScriptRoot 'check_environment.ps1'

function Fail-Setup {
    param([string]$Message, [string]$Hint = '')
    Write-Host ''
    Write-Host "[ERROR] $Message" -ForegroundColor Red
    if ($Hint) {
        Write-Host "        $Hint" -ForegroundColor Yellow
    }
    Write-Host ''
    exit 1
}

function Resolve-ToolPath {
    param([string[]]$Names, [string[]]$Fallbacks = @())
    foreach ($n in $Names) {
        $cmd = Get-Command $n -ErrorAction SilentlyContinue
        if ($cmd) { return $cmd.Source }
    }
    foreach ($fb in $Fallbacks) {
        if (Test-Path $fb) { return $fb }
    }
    return $null
}

function Find-Python311 {
    param([string]$RequiredMinor)
    $pyLauncher = Get-Command 'py' -ErrorAction SilentlyContinue
    if ($pyLauncher) {
        $cand = & $pyLauncher.Source "-$RequiredMinor" -c "import sys, platform; print(sys.executable + '|' + platform.architecture()[0])" 2>$null
        if ($LASTEXITCODE -eq 0 -and $cand) {
            $parts = ($cand | Select-Object -Last 1).ToString().Trim().Split('|')
            if ($parts.Length -eq 2 -and $parts[1] -eq '64bit') {
                return $parts[0]
            }
        }
    }
    foreach ($cmdName in @('python', 'python3')) {
        $cmd = Get-Command $cmdName -ErrorAction SilentlyContinue
        if ($cmd) {
            $cand = & $cmd.Source -c "import sys, platform; print(f'{sys.version_info.major}.{sys.version_info.minor}|{platform.architecture()[0]}|{sys.executable}')" 2>$null
            if ($LASTEXITCODE -eq 0 -and $cand) {
                $parts = ($cand | Select-Object -Last 1).ToString().Trim().Split('|')
                if ($parts.Length -eq 3 -and $parts[0] -eq $RequiredMinor -and $parts[1] -eq '64bit') {
                    return $parts[2]
                }
            }
        }
    }
    return $null
}

Write-Host ''
Write-Host '========================================' -ForegroundColor Cyan
Write-Host 'FR5 DEVELOPMENT ENVIRONMENT SETUP' -ForegroundColor Cyan
Write-Host '========================================' -ForegroundColor Cyan
Write-Host "Repository: $RepoRoot"
Write-Host ''

if (-not (Test-Path $EnvJsonPath)) {
    Fail-Setup 'environment.json not found in repository root.' 'Ensure you cloned the complete repository.'
}
$EnvSpec = Get-Content -Path $EnvJsonPath -Raw -Encoding UTF8 | ConvertFrom-Json
$ReqPyMinor = $EnvSpec.python.required_major_minor
$MinNodeMajor = [int]$EnvSpec.node.minimum_major

# Step 1: Verify required system tools
Write-Host '[1/7] Checking system prerequisites (Python, Node.js, npm, Git)...' -ForegroundColor Cyan

$GitExe = Resolve-ToolPath -Names @('git.exe', 'git')
if (-not $GitExe) {
    Fail-Setup 'Git is not installed or not on PATH.' 'Install Git for Windows (64-bit) from https://git-scm.com/download/win (or via company IT software center) and reopen PowerShell.'
}

$NodeExe = Resolve-ToolPath -Names @('node.exe', 'node') -Fallbacks @('C:\Program Files\nodejs\node.exe')
$NpmCmd = Resolve-ToolPath -Names @('npm.cmd', 'npm') -Fallbacks @('C:\Program Files\nodejs\npm.cmd')
if (-not $NodeExe -or -not $NpmCmd) {
    Fail-Setup "Node.js (>= v$MinNodeMajor) and npm are required." 'Install Node.js 20 LTS or 22 LTS (64-bit) from https://nodejs.org (or company IT software center) and reopen PowerShell.'
}
$nodeVerRaw = (& $NodeExe --version 2>&1).ToString().Trim()
if ($LASTEXITCODE -ne 0 -or -not ($nodeVerRaw -match '^v(\d+)\.') -or ([int]$Matches[1] -lt $MinNodeMajor)) {
    Fail-Setup "Incompatible Node.js version: $nodeVerRaw (minimum required: v${MinNodeMajor}.x)." 'Install Node.js 20 LTS or newer (64-bit) and reopen PowerShell.'
}

# Prepend Node dir to session PATH only (never mutates machine PATH)
$NodeDir = Split-Path -Parent $NodeExe
if ($env:Path -notlike "*$NodeDir*") {
    $env:Path = "$NodeDir;$env:Path"
}

# Step 2: Create or verify local .venv
Write-Host '[2/7] Verifying or creating local Python virtual environment (.venv)...' -ForegroundColor Cyan
if (Test-Path $VenvPython) {
    $venvInfo = (& $VenvPython -c "import sys, platform; print(f'{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}|{platform.architecture()[0]}')" 2>&1)
    if ($LASTEXITCODE -ne 0) {
        Fail-Setup 'Existing .venv\Scripts\python.exe failed to execute.' 'Remove .venv manually after confirming you no longer need it, then re-run .\deployment\setup_dev.ps1.'
    }
    $vParts = ($venvInfo | Select-Object -Last 1).ToString().Trim().Split('|')
    if (-not $vParts[0].StartsWith("$ReqPyMinor.") -or $vParts[1] -ne '64bit') {
        Fail-Setup "Existing .venv uses Python $($vParts[0]) ($($vParts[1])), but Python ${ReqPyMinor}.x 64-bit is required." 'This script will not delete an existing .venv automatically. Back up or remove .venv manually and re-run setup_dev.ps1.'
    }
    Write-Host "      Reusing existing compatible .venv (Python $($vParts[0]) 64-bit)."
} else {
    $SysPython = Find-Python311 -RequiredMinor $ReqPyMinor
    if (-not $SysPython) {
        Fail-Setup "Python ${ReqPyMinor}.x (64-bit) was not found." "Install Python 3.11.9 (64-bit) from https://www.python.org/downloads/windows/ (or company IT software center) and reopen PowerShell."
    }
    Write-Host "      Creating .venv using: $SysPython"
    & $SysPython -m venv $VenvDir
    if ($LASTEXITCODE -ne 0) {
        Fail-Setup 'Failed to create .venv.' 'Check directory write permissions and Python venv module availability.'
    }
}

# Step 3: Install locked Python development dependencies inside .venv only
Write-Host '[3/7] Installing locked Python development dependencies (requirements-dev.lock.txt)...' -ForegroundColor Cyan
$DevLockPath = Join-Path $RepoRoot 'requirements-dev.lock.txt'
if (-not (Test-Path $DevLockPath)) {
    Fail-Setup 'requirements-dev.lock.txt not found.'
}
& $VenvPython -m pip install -r $DevLockPath
if ($LASTEXITCODE -ne 0) {
    Fail-Setup 'pip install failed.' 'Check network/corporate proxy settings (HTTP_PROXY/HTTPS_PROXY) or PyPI mirror configuration.'
}

# Step 4: Verify Python dependency consistency & offline FAIRINO SDK import
Write-Host '[4/7] Running pip check and offline FAIRINO SDK import check...' -ForegroundColor Cyan
& $VenvPython -m pip check
if ($LASTEXITCODE -ne 0) {
    Fail-Setup 'pip check reported broken or conflicting Python dependencies.'
}

$SdkRobotPy = Join-Path $RepoRoot 'third_party\windows\fairino\Robot.py'
if (-not (Test-Path $SdkRobotPy)) {
    Fail-Setup 'Bundled FAIRINO SDK not found at third_party\windows\fairino\Robot.py.' 'Verify that third_party/windows/fairino is present in your repository clone.'
}
& $VenvPython -c "import sys, pathlib; sys.path.insert(0, str(pathlib.Path(sys.argv[1]) / 'third_party' / 'windows')); import mbedtls; from fairino import Robot; assert hasattr(Robot, 'RPC')" $RepoRoot
if ($LASTEXITCODE -ne 0) {
    Fail-Setup 'Offline FAIRINO SDK import failed (requires python-mbedtls and Python 3.11 64-bit).'
}

# Step 5: Install frontend dependencies via npm ci
Write-Host '[5/7] Installing frontend dependencies via npm ci (web_frontend)...' -ForegroundColor Cyan
Push-Location $WebDir
try {
    & $NpmCmd ci
    if ($LASTEXITCODE -ne 0) {
        Fail-Setup 'npm ci failed in web_frontend.' 'Check network/corporate proxy/npm registry settings.'
    }

    # Step 6: Build React frontend
    Write-Host '[6/7] Building React frontend production bundle (npm run build)...' -ForegroundColor Cyan
    & $NpmCmd run build
    if ($LASTEXITCODE -ne 0) {
        Fail-Setup 'Frontend production build (npm run build) failed.'
    }
} finally {
    Pop-Location
}

# Step 7: Run environment diagnostic script
Write-Host '[7/7] Running environment diagnostic check...' -ForegroundColor Cyan
& $CheckScript
if ($LASTEXITCODE -ne 0) {
    Fail-Setup 'Environment diagnostic check reported blocking failures.'
}

# Optional regression-test mode (Mock / isolated only, never touches physical robot)
if ($RunTests) {
    Write-Host ''
    Write-Host '========================================' -ForegroundColor Cyan
    Write-Host 'RUNNING REGRESSION TESTS (MOCK / ISOLATED)' -ForegroundColor Cyan
    Write-Host '========================================' -ForegroundColor Cyan
    Push-Location $RepoRoot
    try {
        & $VenvPython -m unittest discover -s tests -v
        if ($LASTEXITCODE -ne 0) {
            Fail-Setup 'Python regression test suite failed.'
        }
    } finally {
        Pop-Location
    }
    Push-Location $WebDir
    try {
        & $NpmCmd run typecheck
        if ($LASTEXITCODE -ne 0) { Fail-Setup 'Frontend typecheck failed.' }
        & $NpmCmd run lint
        if ($LASTEXITCODE -ne 0) { Fail-Setup 'Frontend lint failed.' }
        & $NpmCmd test
        if ($LASTEXITCODE -ne 0) { Fail-Setup 'Frontend vitest suite failed.' }
    } finally {
        Pop-Location
    }
}

Write-Host ''
Write-Host '========================================' -ForegroundColor Green
Write-Host 'FR5 DEVELOPMENT SETUP COMPLETE' -ForegroundColor Green
Write-Host '========================================' -ForegroundColor Green
Write-Host 'Start the application in safe Mock Mode using:'
Write-Host '  .\.venv\Scripts\python.exe -m scripts.run_web_dev --config config/robot_config.yaml' -ForegroundColor White
Write-Host ''
exit 0
