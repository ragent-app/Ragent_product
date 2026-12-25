param(
  [string]$Package,
  [string]$AppRoot,
  [string]$Executable,
  [int]$ParentId,
  [string]$Result,
  [int]$Port,
  [string]$Digest,
  [string]$TargetVersion = '',
  [string]$TargetBuild = '',
  [string]$TargetCommit = '',
  [string]$LogPath = '',
  [string]$InstallerLogPath = ''
)
$ErrorActionPreference = 'Stop'
$utf8NoBom = [Text.UTF8Encoding]::new($false)
$script:CurrentPhase = 'init'
$script:ExitCode = 0
$script:ErrorCode = ''
$script:ErrorMessage = ''
$script:Failed = $false
$script:ReadySent = $false
$script:InstalledVerified = $false

if ([string]::IsNullOrWhiteSpace($LogPath)) {
  $pkgDir = if ($Package) { Split-Path -Parent $Package } else { [IO.Path]::GetTempPath() }
  $LogPath = Join-Path $pkgDir 'auto-update-ps.log'
}

function Write-Log([string]$Message) {
  try {
    $parent = Split-Path -Parent $LogPath
    if ($parent -and -not (Test-Path -LiteralPath $parent)) { [IO.Directory]::CreateDirectory($parent) | Out-Null }
    $line = ('[{0}] [{1}] {2}{3}' -f ([DateTime]::UtcNow.ToString('o')), $script:CurrentPhase, $Message, [Environment]::NewLine)
    # Electron still has the log open for append until it exits on READY.
    $stream = [IO.File]::Open($LogPath, [IO.FileMode]::Append, [IO.FileAccess]::Write, [IO.FileShare]::ReadWrite)
    try {
      $bytes = $utf8NoBom.GetBytes($line)
      $stream.Write($bytes, 0, $bytes.Length)
    } finally { $stream.Dispose() }
  } catch {}
}

function Save-Result([string]$State) {
  try {
    $parent = Split-Path -Parent $Result
    if ($parent -and -not (Test-Path -LiteralPath $parent)) { [IO.Directory]::CreateDirectory($parent) | Out-Null }
    $payload = [ordered]@{
      schemaVersion    = 1
      platform         = 'win32'
      status           = $State
      phase            = $script:CurrentPhase
      digest           = $Digest
      targetVersion    = $TargetVersion
      targetBuild      = $TargetBuild
      targetCommit     = $TargetCommit
      exitCode         = $script:ExitCode
      errorCode        = $script:ErrorCode
      errorMessage     = $script:ErrorMessage
      logPath          = $LogPath
      installerLogPath = $InstallerLogPath
      timestamp        = [DateTime]::UtcNow.ToString('o')
    } | ConvertTo-Json -Compress
    [IO.File]::WriteAllText($Result, $payload, $utf8NoBom)
  } catch {
    Write-Log ('Save-Result failed: ' + $_.Exception.Message)
  }
}

function Emit-Line([string]$Line) {
  try {
    [Console]::Out.WriteLine($Line)
    [Console]::Out.Flush()
  } catch {}
}

function Normalize-VersionMarker([string]$Value) {
  if ([string]::IsNullOrWhiteSpace($Value)) { return '' }
  return ($Value.Trim() -replace '^[vV]', '').Split('+')[0]
}

function Test-ActiveRuns([int]$ServicePort) {
  try {
    $health = Invoke-RestMethod -Uri ("http://127.0.0.1:{0}/healthz" -f $ServicePort) -TimeoutSec 3 -ErrorAction Stop
    if ($null -ne $health.observedRuns -and [int]$health.observedRuns.entries -gt 0) { return $true }
    if ($null -ne $health.backgroundQueue -and [int]$health.backgroundQueue.active -gt 0) { return $true }
    if ($null -ne $health.caches) {
      foreach ($cache in $health.caches) {
        if ($cache.name -eq 'adaptive.harnessRuns' -and $null -ne $cache.active -and [int]$cache.active -gt 0) { return $true }
      }
    }
    return $false
  } catch {
    # Service may already be stopped or unreachable; allow upgrade to proceed.
    return $false
  }
}

Write-Log ('Starting Windows updater ps=' + $PSVersionTable.PSVersion + ' pid=' + $PID + ' parent=' + $ParentId + ' port=' + $Port + ' targetVersion=' + $TargetVersion + ' targetBuild=' + $TargetBuild)

try {
  # An Electron parent launched from pwsh can inherit PS7 module paths.
  # Load the Windows PowerShell modules by absolute path, without changing
  # the environment inherited by Setup or the relaunched desktop.
  $script:CurrentPhase = 'load-modules'
  Import-Module "$PSHOME\Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1" -ErrorAction Stop
  Import-Module "$PSHOME\Modules\Microsoft.PowerShell.Management\Microsoft.PowerShell.Management.psd1" -ErrorAction Stop
  $script:CurrentPhase = 'verify-package'
  if ($Digest -cnotmatch '^[a-f0-9]{64}$') {
    $script:ErrorCode = 'invalid-digest'
    throw 'Invalid package digest'
  }
  $actualHash = (Get-FileHash -LiteralPath $Package -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actualHash -cne $Digest) {
    $script:ErrorCode = 'checksum-mismatch'
    throw 'Package checksum mismatch'
  }
  Write-Log ('Package SHA-256 verified: ' + $actualHash)

  $script:CurrentPhase = 'waiting-idle'
  $waited = 0
  while ($true) {
    if (-not (Test-ActiveRuns -ServicePort $Port)) { break }
    if ($waited -ge 180) {
      $script:ErrorCode = 'wait-timeout'
      throw 'Timed out waiting for running tasks to finish'
    }
    if ($waited -eq 0) { Write-Log 'Active runs detected; waiting for idle' }
    Emit-Line 'RAGENT_WAITING'
    Start-Sleep -Seconds 5
    $waited++
  }

  $script:CurrentPhase = 'handoff'
  $script:ReadySent = $true
  Emit-Line 'RAGENT_READY'
  Write-Log 'Emitted RAGENT_READY; waiting for desktop exit'

  $script:CurrentPhase = 'wait-parent-exit'
  try {
    Wait-Process -Id $ParentId -Timeout 90 -ErrorAction Stop
  } catch {
    if (Get-Process -Id $ParentId -ErrorAction SilentlyContinue) {
      $script:ErrorCode = 'parent-exit-timeout'
      throw 'Desktop did not close within 90 seconds'
    }
  }

  $script:CurrentPhase = 'install'
  $setupArgs = @('/passive', '/norestart')
  if (-not [string]::IsNullOrWhiteSpace($InstallerLogPath)) {
    $instLogParent = Split-Path -Parent $InstallerLogPath
    if ($instLogParent -and -not (Test-Path -LiteralPath $instLogParent)) { [IO.Directory]::CreateDirectory($instLogParent) | Out-Null }
    $setupArgs += ('/log=' + $InstallerLogPath)
  }
  Write-Log ('Launching installer: ' + $Package + ' args=' + ($setupArgs -join ' '))
  $installer = Start-Process -FilePath $Package -ArgumentList $setupArgs -Wait -PassThru
  $script:ExitCode = [int]$installer.ExitCode
  Write-Log ('Installer exited with code ' + $script:ExitCode)
  if ($script:ExitCode -ne 0 -and $script:ExitCode -ne 3010) {
    $script:ErrorCode = 'installer-failed'
    throw ('Installer failed with exit code ' + $script:ExitCode)
  }

  $script:CurrentPhase = 'post-verify'
  $expectedVer = Normalize-VersionMarker $TargetVersion
  $verFile = Join-Path $AppRoot '.ragent-package-version'
  if ($expectedVer -and (Test-Path -LiteralPath $verFile -PathType Leaf)) {
    $installedVer = Normalize-VersionMarker ([IO.File]::ReadAllText($verFile))
    if ($installedVer -cne $expectedVer) {
      $script:ErrorCode = 'post-verify-mismatch'
      throw ('Version mismatch after install: expected ' + $expectedVer + ' got ' + $installedVer)
    }
  }
  $expectedBuild = Normalize-VersionMarker $TargetBuild
  $buildFile = Join-Path $AppRoot '.ragent-package-build'
  if ($expectedBuild -and (Test-Path -LiteralPath $buildFile -PathType Leaf)) {
    $installedBuild = Normalize-VersionMarker ([IO.File]::ReadAllText($buildFile))
    if ($installedBuild -cne $expectedBuild) {
      $script:ErrorCode = 'post-verify-mismatch'
      throw ('Build mismatch after install: expected ' + $expectedBuild + ' got ' + $installedBuild)
    }
  }
  $expectedCommit = if ($TargetCommit) { $TargetCommit.Trim().ToLowerInvariant() } else { '' }
  $commitFile = Join-Path $AppRoot '.ragent-source-commit'
  if ($expectedCommit -and (Test-Path -LiteralPath $commitFile -PathType Leaf)) {
    $installedCommit = [IO.File]::ReadAllText($commitFile).Trim().ToLowerInvariant()
    if ($installedCommit -cne $expectedCommit) {
      $script:ErrorCode = 'post-verify-mismatch'
      throw ('Commit mismatch after install: expected ' + $expectedCommit + ' got ' + $installedCommit)
    }
  }
  $healthy = $false
  for ($i = 0; $i -lt 60; $i++) {
    try {
      $resp = Invoke-RestMethod -Uri ("http://127.0.0.1:{0}/healthz" -f $Port) -TimeoutSec 2 -ErrorAction Stop
      if ($resp.ok -eq $true) { $healthy = $true; break }
    } catch {}
    Start-Sleep -Seconds 1
  }
  if (-not $healthy) {
    $script:ErrorCode = 'service-unhealthy'
    throw ('Service /healthz did not become ready on port ' + $Port)
  }

  $script:InstalledVerified = $true
  $script:CurrentPhase = 'installed'
  Write-Log 'Post-install verification passed'
  Save-Result 'installed'
} catch {
  $script:Failed = $true
  if ([string]::IsNullOrWhiteSpace($script:ErrorCode)) { $script:ErrorCode = 'installation-failed' }
  $script:ErrorMessage = $_.Exception.Message
  Write-Log ('ERROR: ' + $script:ErrorMessage)
  Save-Result 'failed'
  if (-not $script:ReadySent) {
    $errJson = [ordered]@{ phase = $script:CurrentPhase; code = $script:ErrorCode; message = $script:ErrorMessage } | ConvertTo-Json -Compress
    Emit-Line ('RAGENT_ERROR:' + $errJson)
  }
} finally {
  if (Test-Path -LiteralPath $Executable -PathType Leaf) {
    # The desktop removes the update cache at startup. Inheriting that directory
    # as its working directory would keep it locked for the entire session.
    try { Start-Process -FilePath $Executable -WorkingDirectory ([IO.Path]::GetDirectoryName($Executable)) | Out-Null } catch { Write-Log ('Relaunch failed: ' + $_.Exception.Message) }
  }
  if ($script:Failed) { exit 1 }
}
