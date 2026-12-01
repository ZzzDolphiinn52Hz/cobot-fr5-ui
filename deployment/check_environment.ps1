<#
.SYNOPSIS
    Diagnostic-only environment verification for FAIRINO FR5 Control Center (Phase 4.2.1).
.DESCRIPTION
    Checks Python, .venv, locked Python packages, pip check, offline FAIRINO SDK import,
    Node.js, npm, Git, frontend node_modules/lockfile, URDF/STL assets, default safe config,
    and frontend production build. Does NOT install packages, modify files, start servers,
    or connect to any physical robot.
#>
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'

$RepoRoot = (Resolve-Path (Split-Path -Parent $PSScriptRoot)).Path
$EnvJsonPath = Join-Path $RepoRoot 'environment.json'

$script:FailCount = 0
$script:WarnCount = 0

function Write-Check {
    param(
        [ValidateSet('PASS', 'WARN', 'FAIL')]
        [string]$Status,
        [string]$Label,
        [string]$Detail = ''
    )
    if ($Status -eq 'FAIL') { $script:FailCount++ }
    elseif ($Status -eq 'WARN') { $script:WarnCount++ }

    $line = "[$Status] $Label"
    if ($Detail) { $line += " — $Detail" }
    switch ($Status) {
        'PASS' { Write-Host $line -ForegroundColor Green }
        'WARN' { Write-Host $line -ForegroundColor Yellow }
        'FAIL' { Write-Host $line -ForegroundColor Red }
    }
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

Write-Host ''
Write-Host '========================================' -ForegroundColor Cyan
Write-Host 'FR5 DEVELOPMENT ENVIRONMENT CHECK' -ForegroundColor Cyan
Write-Host '========================================' -ForegroundColor Cyan
Write-Host "Repository: $RepoRoot"
Write-Host ''

# 1. environment.json & required project files
$EnvSpec = $null
if (Test-Path $EnvJsonPath) {
    try {
        $EnvSpec = Get-Content -Path $EnvJsonPath -Raw -Encoding UTF8 | ConvertFrom-Json
        $reqFiles = @(
            'config/robot_config.yaml',
            'requirements-runtime.txt',
            'requirements-dev.txt',
            'requirements-runtime.lock.txt',
            'requirements-dev.lock.txt',
            'scripts/run_web_dev.py',
            'scripts/run_web_server.py',
            'web_frontend/package.json',
            'web_frontend/package-lock.json'
        )
        $missingFiles = @()
        foreach ($rf in $reqFiles) {
            if (-not (Test-Path (Join-Path $RepoRoot $rf))) { $missingFiles += $rf }
        }
        if ($missingFiles.Count -eq 0) {
            Write-Check 'PASS' 'Required project files' 'All core manifests and launchers present'
        } else {
            Write-Check 'FAIL' 'Required project files' ("Missing: " + ($missingFiles -join ', '))
        }
    } catch {
        Write-Check 'FAIL' 'Required project files' "Failed to parse environment.json: $($_.Exception.Message)"
    }
} else {
    Write-Check 'FAIL' 'Required project files' 'environment.json is missing'
}

$ReqPyMajorMinor = if ($EnvSpec) { $EnvSpec.python.required_major_minor } else { '3.11' }
$MinNodeMajor = if ($EnvSpec) { [int]$EnvSpec.node.minimum_major } else { 20 }

# 2. Virtual environment & Python version / architecture
$VenvPython = Join-Path $RepoRoot '.venv\Scripts\python.exe'
$VenvReady = $false
if (Test-Path $VenvPython) {
    $pyInfo = & $VenvPython -c "import sys, platform; print(f'{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}|{platform.architecture()[0]}|{platform.machine()}')" 2>&1
    if ($LASTEXITCODE -eq 0) {
        $parts = ($pyInfo | Select-Object -Last 1).ToString().Trim().Split('|')
        $pyVer = $parts[0]
        $pyArch = $parts[1]
        $pyMach = $parts[2]
        if ($pyVer.StartsWith("$ReqPyMajorMinor.") -and $pyArch -eq '64bit') {
            Write-Check 'PASS' 'Python version' "Python $pyVer ($pyArch, $pyMach)"
            Write-Check 'PASS' 'Python virtual environment' $VenvPython
            $VenvReady = $true
        } else {
            Write-Check 'FAIL' 'Python version' "Found Python $pyVer ($pyArch); required Python ${ReqPyMajorMinor}.x 64-bit"
            Write-Check 'FAIL' 'Python virtual environment' 'Incompatible .venv Python version or architecture'
        }
    } else {
        Write-Check 'FAIL' 'Python virtual environment' "Could not execute .venv python: $pyInfo"
    }
} else {
    Write-Check 'FAIL' 'Python virtual environment' '.venv\Scripts\python.exe not found (run .\deployment\setup_dev.ps1)'
}

# 3. pip availability
if ($VenvReady) {
    $pipOut = & $VenvPython -m pip --version 2>&1
    if ($LASTEXITCODE -eq 0) {
        $pipLine = (($pipOut | ForEach-Object { $_.ToString() }) -join ' ').Trim()
        Write-Check 'PASS' 'pip availability' $pipLine
    } else {
        Write-Check 'FAIL' 'pip availability' 'pip is not available inside .venv'
    }
} else {
    Write-Check 'FAIL' 'pip availability' 'Skipped because .venv is unavailable'
}

# 4. Required Python packages & exact lock verification
if ($VenvReady) {
    $pkgCheckScript = @"
import importlib.metadata as m, pathlib, sys
root = pathlib.Path(sys.argv[1])
def parse_lock(path):
    reqs = {}
    for raw in path.read_text(encoding='utf-8').splitlines():
        line = raw.strip()
        if not line or line.startswith('#'):
            continue
        if line.startswith('-r '):
            reqs.update(parse_lock(path.parent / line[3:].strip()))
            continue
        spec = line.split(';')[0].strip()
        if '==' in spec:
            name, ver = spec.split('==', 1)
            reqs[name.strip()] = ver.strip()
    return reqs

expected = parse_lock(root / 'requirements-dev.lock.txt')
missing, mismatched = [], []
for name, ver in expected.items():
    try:
        actual = m.version(name)
        if actual != ver:
            mismatched.append(f'{name} (have {actual}, lock {ver})')
    except m.PackageNotFoundError:
        missing.append(f'{name}=={ver}')
if missing:
    print('MISSING|' + ', '.join(missing[:8]) + (f' (+{len(missing)-8} more)' if len(missing) > 8 else ''))
elif mismatched:
    print('MISMATCH|' + ', '.join(mismatched[:6]) + (f' (+{len(mismatched)-6} more)' if len(mismatched) > 6 else ''))
else:
    print(f'OK|{len(expected)} locked packages verified')
"@
    $pkgOut = & $VenvPython -c $pkgCheckScript $RepoRoot 2>&1
    $pkgLine = ($pkgOut | Select-Object -Last 1).ToString().Trim()
    if ($LASTEXITCODE -eq 0 -and $pkgLine.StartsWith('OK|')) {
        Write-Check 'PASS' 'Python dependencies' $pkgLine.Substring(3)
    } elseif ($pkgLine.StartsWith('MISMATCH|')) {
        Write-Check 'WARN' 'Python dependencies' ("Version drift vs lockfile: " + $pkgLine.Substring(9))
    } elseif ($pkgLine.StartsWith('MISSING|')) {
        Write-Check 'FAIL' 'Python dependencies' ("Missing packages: " + $pkgLine.Substring(8))
    } else {
        Write-Check 'FAIL' 'Python dependencies' "Package check error: $pkgOut"
    }

    # 5. pip check consistency
    $pipCheckOut = & $VenvPython -m pip check 2>&1
    if ($LASTEXITCODE -eq 0) {
        Write-Check 'PASS' 'Python dependency consistency' 'pip check reported no broken requirements'
    } else {
        Write-Check 'FAIL' 'Python dependency consistency' (($pipCheckOut | Out-String).Trim())
    }
} else {
    Write-Check 'FAIL' 'Python dependencies' 'Skipped because .venv is unavailable'
    Write-Check 'FAIL' 'Python dependency consistency' 'Skipped because .venv is unavailable'
}

# 6. FAIRINO SDK availability & offline import (never connects to robot)
$SdkRobotPy = Join-Path $RepoRoot 'third_party\windows\fairino\Robot.py'
if (-not (Test-Path $SdkRobotPy)) {
    Write-Check 'FAIL' 'FAIRINO SDK import' 'third_party\windows\fairino\Robot.py not found'
} elseif (-not $VenvReady) {
    Write-Check 'FAIL' 'FAIRINO SDK import' 'Skipped because .venv is unavailable'
} else {
    $sdkScript = @"
import sys, pathlib
sys.path.insert(0, str(pathlib.Path(sys.argv[1]) / 'third_party' / 'windows'))
import mbedtls
from fairino import Robot
assert hasattr(Robot, 'RPC'), 'Robot.RPC missing'
print(f'mbedtls {getattr(mbedtls, \"__version__\", \"ok\")}, fairino.Robot imported offline')
"@
    $sdkOut = & $VenvPython -c $sdkScript $RepoRoot 2>&1
    if ($LASTEXITCODE -eq 0) {
        Write-Check 'PASS' 'FAIRINO SDK import' (($sdkOut | Select-Object -Last 1).ToString().Trim())
    } else {
        Write-Check 'FAIL' 'FAIRINO SDK import' (($sdkOut | Out-String).Trim())
    }
}

# 7. Node.js version
$NodeExe = Resolve-ToolPath -Names @('node.exe', 'node') -Fallbacks @('C:\Program Files\nodejs\node.exe')
$NodeReady = $false
if ($NodeExe) {
    $nodeVerRaw = (& $NodeExe --version 2>&1).ToString().Trim()
    if ($LASTEXITCODE -eq 0 -and $nodeVerRaw -match '^v(\d+)\.') {
        $major = [int]$Matches[1]
        if ($major -ge $MinNodeMajor) {
            Write-Check 'PASS' 'Node.js version' "$nodeVerRaw ($NodeExe)"
            $NodeReady = $true
        } else {
            Write-Check 'FAIL' 'Node.js version' "Found $nodeVerRaw; minimum required is v${MinNodeMajor}.x"
        }
    } else {
        Write-Check 'FAIL' 'Node.js version' "Could not parse node version: $nodeVerRaw"
    }
} else {
    Write-Check 'FAIL' 'Node.js version' 'node.exe not found on PATH or C:\Program Files\nodejs'
}

# 8. npm version
$NpmCmd = Resolve-ToolPath -Names @('npm.cmd', 'npm') -Fallbacks @('C:\Program Files\nodejs\npm.cmd')
if ($NpmCmd) {
    $npmVer = (& $NpmCmd --version 2>&1).ToString().Trim()
    if ($LASTEXITCODE -eq 0) {
        Write-Check 'PASS' 'npm' "v$npmVer ($NpmCmd)"
    } else {
        Write-Check 'FAIL' 'npm' "Failed to run npm: $npmVer"
    }
} else {
    Write-Check 'FAIL' 'npm' 'npm.cmd not found on PATH or C:\Program Files\nodejs'
}

# 9. Git availability
$GitExe = Resolve-ToolPath -Names @('git.exe', 'git')
if ($GitExe) {
    $gitVer = (& $GitExe --version 2>&1).ToString().Trim()
    Write-Check 'PASS' 'Git' $gitVer
} else {
    Write-Check 'FAIL' 'Git' 'git.exe not found on PATH'
}

# 10. Frontend dependencies & lockfile consistency
$WebDir = Join-Path $RepoRoot 'web_frontend'
$NodeModulesDir = Join-Path $WebDir 'node_modules'
$PkgLockPath = Join-Path $WebDir 'package-lock.json'
if (-not (Test-Path $PkgLockPath)) {
    Write-Check 'FAIL' 'Frontend dependencies' 'web_frontend/package-lock.json is missing'
} elseif (-not (Test-Path $NodeModulesDir)) {
    Write-Check 'FAIL' 'Frontend dependencies' 'web_frontend/node_modules not found (run .\deployment\setup_dev.ps1)'
} else {
    $coreModules = @('react', 'react-dom', 'three', 'vite', 'typescript', 'vitest')
    $missingMods = @($coreModules | Where-Object { -not (Test-Path (Join-Path $NodeModulesDir $_)) })
    if ($missingMods.Count -gt 0) {
        Write-Check 'FAIL' 'Frontend dependencies' ("Missing modules: " + ($missingMods -join ', '))
    } elseif (-not (Test-Path (Join-Path $NodeModulesDir '.package-lock.json'))) {
        Write-Check 'WARN' 'Frontend dependencies' 'node_modules exists but .package-lock.json marker missing (re-run npm ci)'
    } else {
        Write-Check 'PASS' 'Frontend dependencies' 'node_modules present with lockfile marker and core packages'
    }
}

# 11. URDF / STL assets
$UrdfRel = if ($EnvSpec) { $EnvSpec.assets.urdf } else { 'assets/fairino_description/urdf/fairino5_v6.urdf' }
$MeshDirRel = if ($EnvSpec) { $EnvSpec.assets.mesh_dir } else { 'assets/fairino_description/meshes/fairino5_v6' }
$ReqMeshes = if ($EnvSpec) { $EnvSpec.assets.required_meshes } else { @('base_link.STL','shoulder_link.STL','upperarm_link.STL','forearm_link.STL','wrist1_link.STL','wrist2_link.STL','wrist3_link.STL') }
$missingAssets = @()
if (-not (Test-Path (Join-Path $RepoRoot $UrdfRel))) { $missingAssets += $UrdfRel }
foreach ($m in $ReqMeshes) {
    $mPath = Join-Path (Join-Path $RepoRoot $MeshDirRel) $m
    if (-not (Test-Path $mPath)) { $missingAssets += "$MeshDirRel/$m" }
}
if ($missingAssets.Count -eq 0) {
    Write-Check 'PASS' 'URDF/STL assets' "URDF + $($ReqMeshes.Count) FR5 STL meshes verified"
} else {
    Write-Check 'FAIL' 'URDF/STL assets' ("Missing: " + ($missingAssets -join ', '))
}

# 12. Default configuration validity (safe mock + read_only)
if ($VenvReady) {
    $cfgScript = @'
import sys, pathlib
sys.path.insert(0, sys.argv[1])
from backend.config import load_config
cfg = load_config(pathlib.Path(sys.argv[1]) / 'config' / 'robot_config.yaml')
assert cfg['driver'] == 'mock', 'driver=' + str(cfg['driver'])
assert cfg['read_only'] is True, 'read_only=' + str(cfg['read_only'])
assert cfg['web']['host'] == '127.0.0.1', 'host=' + str(cfg['web']['host'])
m = cfg.get('motion', {})
for flag in ('physical_movej_enabled','physical_jog_enabled','physical_movel_enabled','physical_service_controls_enabled','unrestricted_limits'):
    assert m.get(flag) is False, flag + '=' + str(m.get(flag))
print('driver=mock, read_only=true, loopback=127.0.0.1, all physical gates false')
'@
    $cfgOut = & $VenvPython -c $cfgScript $RepoRoot 2>&1
    if ($LASTEXITCODE -eq 0) {
        Write-Check 'PASS' 'Default configuration' (($cfgOut | Select-Object -Last 1).ToString().Trim())
    } else {
        Write-Check 'FAIL' 'Default configuration' (($cfgOut | Out-String).Trim())
    }
} else {
    Write-Check 'FAIL' 'Default configuration' 'Skipped because .venv is unavailable'
}

# 13. Frontend production build availability
$DistIndex = Join-Path $WebDir 'dist\index.html'
$DistAssets = Join-Path $WebDir 'dist\ui-assets'
if ((Test-Path $DistIndex) -and (Test-Path $DistAssets)) {
    Write-Check 'PASS' 'Frontend production build' 'web_frontend/dist/index.html + ui-assets present'
} else {
    Write-Check 'WARN' 'Frontend production build' 'web_frontend/dist not built yet (run npm run build in web_frontend or .\deployment\setup_dev.ps1)'
}

Write-Host ''
Write-Host '========================================' -ForegroundColor Cyan
if ($script:FailCount -eq 0) {
    if ($script:WarnCount -gt 0) {
        Write-Host "ENVIRONMENT READY ($($script:WarnCount) warning(s))" -ForegroundColor Yellow
    } else {
        Write-Host 'ENVIRONMENT READY' -ForegroundColor Green
    }
    Write-Host '========================================' -ForegroundColor Cyan
    exit 0
} else {
    Write-Host "ENVIRONMENT NOT READY ($($script:FailCount) failed, $($script:WarnCount) warning(s))" -ForegroundColor Red
    Write-Host '========================================' -ForegroundColor Cyan
    exit 1
}
