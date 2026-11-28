[CmdletBinding()]
param(
    [string]$OutputPath,
    [string]$CacheDir,
    [switch]$Force
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.IO.Compression.FileSystem

function Resolve-NormalizedPath {
    param([Parameter(Mandatory = $true)][string]$Path)
    return [IO.Path]::GetFullPath($Path)
}

function Get-NdkVersion {
    param([Parameter(Mandatory = $true)][string]$NdkDir)
    $raw = $null
    $propsPath = Join-Path $NdkDir 'source.properties'
    if (Test-Path -LiteralPath $propsPath) {
        foreach ($line in Get-Content -LiteralPath $propsPath) {
            if ($line -match '^\s*Pkg\.Revision\s*=\s*(.+?)\s*$') {
                $raw = $Matches[1]
                break
            }
        }
    }
    if ([string]::IsNullOrWhiteSpace($raw)) {
        $raw = Split-Path -Leaf $NdkDir
    }
    $clean = ($raw -replace '[-+].*$', '').Trim()
    $parsed = $null
    if ([System.Version]::TryParse($clean, [ref]$parsed)) {
        return $parsed
    }
    return $null
}

function Find-AndroidSdkRoot {
    $candidates = @(
        $env:ANDROID_HOME,
        $env:ANDROID_SDK_ROOT,
        $(if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA 'Android\Sdk' }),
        $(if ($env:USERPROFILE) { Join-Path $env:USERPROFILE 'AppData\Local\Android\Sdk' }),
        $(if ($env:HOME) { Join-Path $env:HOME 'Library/Android/sdk' }),
        $(if ($env:HOME) { Join-Path $env:HOME 'Android/Sdk' })
    ) | Where-Object { -not [string]::IsNullOrWhiteSpace($_) } | Select-Object -Unique

    foreach ($candidate in $candidates) {
        if (Test-Path -LiteralPath $candidate -PathType Container) {
            return (Resolve-NormalizedPath $candidate)
        }
    }
    throw 'Could not locate Android SDK. Set ANDROID_HOME or ANDROID_SDK_ROOT.'
}

function Find-AndroidNdkRoot {
    param([Parameter(Mandatory = $true)][string]$AndroidSdkRoot)

    if (-not [string]::IsNullOrWhiteSpace($env:ANDROID_NDK_HOME)) {
        $explicit = Resolve-NormalizedPath $env:ANDROID_NDK_HOME
        if (-not (Test-Path -LiteralPath $explicit -PathType Container)) {
            throw "ANDROID_NDK_HOME points to missing directory: $explicit"
        }
        $ver = Get-NdkVersion -NdkDir $explicit
        if ($null -ne $ver -and $ver.Major -lt 27) {
            throw "ANDROID_NDK_HOME ($explicit, version $ver) is older than NDK r27; NDK r27+ is required for 16 KB ELF alignment."
        }
        return $explicit
    }

    $ndkRootParent = Join-Path $AndroidSdkRoot 'ndk'
    if (-not (Test-Path -LiteralPath $ndkRootParent -PathType Container)) {
        throw "No side-by-side NDK directory found at '$ndkRootParent'. Install NDK r27+ (e.g. ndk;27.2.12479018) or set ANDROID_NDK_HOME."
    }

    $candidates = @()
    foreach ($dir in Get-ChildItem -LiteralPath $ndkRootParent -Directory) {
        $prebuilt = Join-Path $dir.FullName 'toolchains\llvm\prebuilt'
        if (-not (Test-Path -LiteralPath $prebuilt -PathType Container)) {
            continue
        }
        $ver = Get-NdkVersion -NdkDir $dir.FullName
        if ($null -ne $ver -and $ver.Major -ge 27) {
            $candidates += [PSCustomObject]@{
                Path    = Resolve-NormalizedPath $dir.FullName
                Version = $ver
            }
        }
    }

    if ($candidates.Count -eq 0) {
        throw "No NDK r27+ installation found under '$ndkRootParent'. Install NDK 27.2.12479018 or set ANDROID_NDK_HOME."
    }

    $selected = $candidates | Sort-Object -Property Version -Descending | Select-Object -First 1
    return $selected.Path
}

function Find-LlvmReadelf {
    param([Parameter(Mandatory = $true)][string]$NdkRoot)

    $prebuiltDir = Join-Path $NdkRoot 'toolchains\llvm\prebuilt'
    if (-not (Test-Path -LiteralPath $prebuiltDir -PathType Container)) {
        throw "LLVM prebuilt directory missing in NDK: $prebuiltDir"
    }
    $names = @('llvm-readelf.exe', 'llvm-readelf')
    foreach ($hostDir in Get-ChildItem -LiteralPath $prebuiltDir -Directory) {
        foreach ($exeName in $names) {
            $candidate = Join-Path $hostDir.FullName (Join-Path 'bin' $exeName)
            if (Test-Path -LiteralPath $candidate -PathType Leaf) {
                return (Resolve-NormalizedPath $candidate)
            }
        }
    }
    throw "Could not find llvm-readelf under '$prebuiltDir'."
}

function Prepend-PathDir {
    param([Parameter(Mandatory = $true)][string]$Dir)
    $normalized = (Resolve-NormalizedPath $Dir).TrimEnd('\', '/')
    $parts = @($env:PATH -split [IO.Path]::PathSeparator | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
    foreach ($p in $parts) {
        if ($p.TrimEnd('\', '/') -ieq $normalized) {
            return
        }
    }
    $env:PATH = $normalized + [IO.Path]::PathSeparator + $env:PATH
}

function Find-Executable {
    param(
        [Parameter(Mandatory = $true)][string[]]$Names,
        [string[]]$ExtraDirs = @()
    )
    foreach ($name in $Names) {
        $cmd = Get-Command -Name $name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($null -ne $cmd) {
            return $cmd.Source
        }
    }
    foreach ($dir in $ExtraDirs) {
        if ([string]::IsNullOrWhiteSpace($dir) -or -not (Test-Path -LiteralPath $dir -PathType Container)) {
            continue
        }
        foreach ($name in $Names) {
            $candidate = Join-Path $dir $name
            if (Test-Path -LiteralPath $candidate -PathType Leaf) {
                return (Resolve-NormalizedPath $candidate)
            }
        }
    }
    return $null
}

function Get-P2PBuildCacheKey {
    param(
        [Parameter(Mandatory = $true)][string]$P2PDir,
        [Parameter(Mandatory = $true)][string]$GoVersion,
        [Parameter(Mandatory = $true)][string]$TargetSpec,
        [Parameter(Mandatory = $true)][string]$AndroidApi,
        [Parameter(Mandatory = $true)][string]$LdFlags,
        [Parameter(Mandatory = $true)][string]$CgoLdFlags
    )

    $inputs = New-Object System.Collections.Generic.List[object]
    foreach ($metaName in @('go.mod', 'go.sum')) {
        $metaPath = Join-Path $P2PDir $metaName
        if (-not (Test-Path -LiteralPath $metaPath -PathType Leaf)) {
            throw "Required Go module file missing: $metaPath"
        }
        $inputs.Add([PSCustomObject]@{
            RelPath  = $metaName
            FullPath = $metaPath
        })
    }

    $p2pBaseLen = $P2PDir.TrimEnd('\', '/').Length + 1
    foreach ($file in Get-ChildItem -LiteralPath $P2PDir -Recurse -File -Filter '*.go') {
        $rel = $file.FullName.Substring($p2pBaseLen).Replace('\', '/')
        if ($rel.StartsWith('cmd/', [StringComparison]::OrdinalIgnoreCase)) {
            continue
        }
        $inputs.Add([PSCustomObject]@{
            RelPath  = $rel
            FullPath = $file.FullName
        })
    }

    $sorted = $inputs | Sort-Object -Property @{ Expression = { $_.RelPath } } -CaseSensitive
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $sb = New-Object System.Text.StringBuilder
        foreach ($item in $sorted) {
            $fileHash = (Get-FileHash -LiteralPath $item.FullPath -Algorithm SHA256).Hash.ToLowerInvariant()
            [void]$sb.Append("FILE:$($item.RelPath)`n$fileHash`n")
        }
        [void]$sb.Append("GO_VERSION:$GoVersion`n")
        [void]$sb.Append("TARGETS:$TargetSpec`n")
        [void]$sb.Append("ANDROID_API:$AndroidApi`n")
        [void]$sb.Append("LDFLAGS:$LdFlags`n")
        [void]$sb.Append("CGO_LDFLAGS:$CgoLdFlags`n")
        [void]$sb.Append("PAGE_SIZE:16kb`n")

        $bytes = [System.Text.Encoding]::UTF8.GetBytes($sb.ToString())
        $digest = $sha.ComputeHash($bytes)
        return ([BitConverter]::ToString($digest) -replace '-', '').ToLowerInvariant()
    } finally {
        $sha.Dispose()
    }
}

function Assert-Elf16KbAligned {
    param(
        [Parameter(Mandatory = $true)][string]$LlvmReadelf,
        [Parameter(Mandatory = $true)][string]$SoPath,
        [Parameter(Mandatory = $true)][string]$Abi
    )

    $output = & $LlvmReadelf -l -W $SoPath 2>&1
    if ($LASTEXITCODE -ne 0) {
        throw "llvm-readelf failed for $Abi ($SoPath):`n$($output -join "`n")"
    }

    $loadLines = New-Object System.Collections.Generic.List[string]
    $alignments = New-Object System.Collections.Generic.List[UInt64]
    foreach ($line in $output) {
        $trimmed = $line.Trim()
        if ($trimmed -match '^LOAD\b') {
            $loadLines.Add($trimmed)
            if ($trimmed -match '(0x[0-9a-fA-F]+|\d+)\s*$') {
                $token = $Matches[1]
                if ($token.StartsWith('0x', [StringComparison]::OrdinalIgnoreCase)) {
                    $alignVal = [Convert]::ToUInt64($token.Substring(2), 16)
                } else {
                    $alignVal = [Convert]::ToUInt64($token, 10)
                }
                $alignments.Add($alignVal)
            } else {
                throw "Failed to parse PT_LOAD alignment on $Abi line: '$trimmed'"
            }
        }
    }

    if ($loadLines.Count -eq 0) {
        throw "No PT_LOAD segments found in $Abi ($SoPath). Output:`n$($output -join "`n")"
    }

    foreach ($align in $alignments) {
        if ($align -lt 16384) {
            throw ("16 KB alignment verification FAILED for {0} ({1}): found PT_LOAD Align={2} (0x{2:x}) < 16384 (0x4000).`n{3}" -f $Abi, $SoPath, $align, ($loadLines -join "`n"))
        }
    }

    $hexAligns = ($alignments | ForEach-Object { "0x{0:x}" -f $_ }) -join ', '
    Write-Host "[quic-aar] Verified 16 KB ELF alignment for $Abi ($($loadLines.Count) PT_LOAD segments, Align=$hexAligns)"
}

$repoRoot = Resolve-NormalizedPath (Split-Path -Parent $PSScriptRoot)
$p2pDir = Join-Path $repoRoot 'p2p'
if (-not (Test-Path -LiteralPath (Join-Path $p2pDir 'go.mod') -PathType Leaf)) {
    throw "p2p/go.mod not found under repository root '$repoRoot'."
}

$parentRoot = Split-Path -Parent $repoRoot
$siblingToolCache = Join-Path $parentRoot 'tool-cache'

if ([string]::IsNullOrWhiteSpace($OutputPath)) {
    $OutputPath = Resolve-NormalizedPath (Join-Path $repoRoot 'android\core\p2p\libs\ragent-quic-p2p.aar')
} else {
    $OutputPath = Resolve-NormalizedPath $OutputPath
}

if ([string]::IsNullOrWhiteSpace($CacheDir)) {
    if (-not [string]::IsNullOrWhiteSpace($env:RAGENT_QUIC_AAR_CACHE_DIR)) {
        $CacheDir = Resolve-NormalizedPath $env:RAGENT_QUIC_AAR_CACHE_DIR
    } else {
        $siblingQuicCache = Join-Path $siblingToolCache 'quic-aar'
        if ((Test-Path -LiteralPath $siblingQuicCache -PathType Container) -or (Test-Path -LiteralPath $siblingToolCache -PathType Container)) {
            $CacheDir = Resolve-NormalizedPath $siblingQuicCache
        } else {
            $CacheDir = Resolve-NormalizedPath (Join-Path $repoRoot 'android\core\p2p\build\quic-aar-cache')
        }
    }
} else {
    $CacheDir = Resolve-NormalizedPath $CacheDir
}

$goCmd = Get-Command go -CommandType Application -ErrorAction Stop
$goVersion = (& $goCmd.Source version 2>&1 | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($goVersion)) {
    throw "Failed to determine Go version."
}

$targetSpec = 'android/arm64,android/arm,android/amd64'
$androidApi = '26'
$ldFlags = '-s -w -checklinkname=0'
$cgoLdFlags = '-Wl,-z,max-page-size=16384'

$cacheKey = Get-P2PBuildCacheKey `
    -P2PDir $p2pDir `
    -GoVersion $goVersion `
    -TargetSpec $targetSpec `
    -AndroidApi $androidApi `
    -LdFlags $ldFlags `
    -CgoLdFlags $cgoLdFlags

$cachedAar = Join-Path $CacheDir ("ragent-quic-p2p-$cacheKey.aar")
$cachedSha = "$cachedAar.sha256"

$cacheHit = $false
if (-not $Force -and (Test-Path -LiteralPath $cachedAar -PathType Leaf)) {
    $cachedItem = Get-Item -LiteralPath $cachedAar
    if ($cachedItem.Length -gt 0) {
        $shaOk = $true
        if (Test-Path -LiteralPath $cachedSha -PathType Leaf) {
            $expectedSha = (Get-Content -LiteralPath $cachedSha -Raw).Trim().ToLowerInvariant()
            $actualSha = (Get-FileHash -LiteralPath $cachedAar -Algorithm SHA256).Hash.ToLowerInvariant()
            $shaOk = ($expectedSha -eq $actualSha)
        }
        if ($shaOk) {
            $outDir = Split-Path -Parent $OutputPath
            if (-not (Test-Path -LiteralPath $outDir -PathType Container)) {
                New-Item -ItemType Directory -Force -Path $outDir | Out-Null
            }
            Copy-Item -LiteralPath $cachedAar -Destination $OutputPath -Force
            Write-Host "[quic-aar] Cache hit ($cacheKey): copied $cachedAar -> $OutputPath ($($cachedItem.Length) bytes)"
            $cacheHit = $true
        }
    }
}

if (-not $cacheHit) {
    $prevGoPath = $env:GOPATH
    $prevGoModCache = $env:GOMODCACHE
    $prevGoCache = $env:GOCACHE
    $prevAndroidHome = $env:ANDROID_HOME
    $prevAndroidSdkRoot = $env:ANDROID_SDK_ROOT
    $prevAndroidNdkHome = $env:ANDROID_NDK_HOME
    $prevCgoLdFlags = $env:CGO_LDFLAGS
    $prevTemp = $env:TEMP
    $prevTmp = $env:TMP
    $prevTmpDir = $env:TMPDIR
    $prevPath = $env:PATH

    $workDir = $null
    try {
        if (Test-Path -LiteralPath $siblingToolCache -PathType Container) {
            $siblingGopath = Resolve-NormalizedPath (Join-Path $siblingToolCache 'gopath')
            if ((Test-Path -LiteralPath $siblingGopath -PathType Container) -and (
                [string]::IsNullOrWhiteSpace($env:GOPATH) -or (
                    (-not (Test-Path -LiteralPath (Join-Path $env:GOPATH 'bin\gomobile.exe') -PathType Leaf)) -and
                    (-not (Test-Path -LiteralPath (Join-Path $env:GOPATH 'bin\gomobile') -PathType Leaf))
                )
            )) {
                $env:GOPATH = $siblingGopath
            }
            if ([string]::IsNullOrWhiteSpace($env:GOMODCACHE) -and (Test-Path -LiteralPath (Join-Path $siblingToolCache 'go-mod') -PathType Container)) {
                $env:GOMODCACHE = Resolve-NormalizedPath (Join-Path $siblingToolCache 'go-mod')
            }
            if ([string]::IsNullOrWhiteSpace($env:GOCACHE) -and (Test-Path -LiteralPath (Join-Path $siblingToolCache 'go-build') -PathType Container)) {
                $env:GOCACHE = Resolve-NormalizedPath (Join-Path $siblingToolCache 'go-build')
            }
        }

        $androidHome = Find-AndroidSdkRoot
        $env:ANDROID_HOME = $androidHome
        $env:ANDROID_SDK_ROOT = $androidHome

        $ndkHome = Find-AndroidNdkRoot -AndroidSdkRoot $androidHome
        $env:ANDROID_NDK_HOME = $ndkHome

        $llvmReadelf = Find-LlvmReadelf -NdkRoot $ndkHome

        $javaExtra = @($(if ($env:JAVA_HOME) { Join-Path $env:JAVA_HOME 'bin' }))
        $javacPath = Find-Executable -Names @('javac.exe', 'javac') -ExtraDirs $javaExtra
        $jarPath = Find-Executable -Names @('jar.exe', 'jar') -ExtraDirs $javaExtra
        if (-not $javacPath -or -not $jarPath) {
            throw 'JDK javac and jar are required by gomobile bind. Ensure JDK 17+ is on PATH or JAVA_HOME is set.'
        }
        Prepend-PathDir (Split-Path -Parent $javacPath)

        $goEnvGopath = (& $goCmd.Source env GOPATH 2>$null | Out-String).Trim()
        $goBinDirs = @(
            $(if ($env:GOPATH) { Join-Path $env:GOPATH 'bin' }),
            $(if ($goEnvGopath) { Join-Path $goEnvGopath 'bin' }),
            $(if (Test-Path -LiteralPath $siblingToolCache -PathType Container) { Join-Path $siblingToolCache 'gopath\bin' }),
            $(if ($env:USERPROFILE) { Join-Path $env:USERPROFILE 'go\bin' }),
            $(if ($env:HOME) { Join-Path $env:HOME 'go/bin' })
        ) | Where-Object { -not [string]::IsNullOrWhiteSpace($_) } | Select-Object -Unique

        $gomobileExe = Find-Executable -Names @('gomobile.exe', 'gomobile') -ExtraDirs $goBinDirs
        if (-not $gomobileExe) {
            throw 'gomobile not found. Install with: go install golang.org/x/mobile/cmd/gomobile@latest'
        }
        Prepend-PathDir (Split-Path -Parent $gomobileExe)

        $gobindExe = Find-Executable -Names @('gobind.exe', 'gobind') -ExtraDirs $goBinDirs
        if (-not $gobindExe) {
            throw 'gobind not found. Install with: go install golang.org/x/mobile/cmd/gobind@latest'
        }
        Prepend-PathDir (Split-Path -Parent $gobindExe)

        $binParent = Split-Path -Parent $gomobileExe
        if ((Split-Path -Leaf $binParent) -ieq 'bin') {
            $derivedGopath = Resolve-NormalizedPath (Split-Path -Parent $binParent)
            if ([string]::IsNullOrWhiteSpace($env:GOPATH) -or (
                (Test-Path -LiteralPath (Join-Path $derivedGopath 'pkg\gomobile') -PathType Container) -and
                -not (Test-Path -LiteralPath (Join-Path $env:GOPATH 'pkg\gomobile') -PathType Container)
            )) {
                $env:GOPATH = $derivedGopath
            }
        } elseif ([string]::IsNullOrWhiteSpace($env:GOPATH) -and $goEnvGopath) {
            $env:GOPATH = $goEnvGopath
        }

        if (-not [string]::IsNullOrWhiteSpace($env:GOPATH)) {
            $gomobilePkgDir = Join-Path $env:GOPATH 'pkg\gomobile'
            if (-not (Test-Path -LiteralPath $gomobilePkgDir -PathType Container)) {
                Write-Host "[quic-aar] Running gomobile init in GOPATH=$($env:GOPATH) ..."
                & $gomobileExe init
                if ($LASTEXITCODE -ne 0) {
                    throw "gomobile init failed with exit code $LASTEXITCODE"
                }
            }
        }

        New-Item -ItemType Directory -Force -Path $CacheDir | Out-Null
        $workDir = Join-Path $CacheDir ('.work-' + [Guid]::NewGuid().ToString('N'))
        $extractDir = Join-Path $workDir 'extract'
        $goTempDir = Join-Path $workDir 'tmp'
        New-Item -ItemType Directory -Force -Path $workDir, $extractDir, $goTempDir | Out-Null
        $tempAar = Join-Path $workDir 'ragent-quic-p2p.aar'

        $env:TEMP = $goTempDir
        $env:TMP = $goTempDir
        $env:TMPDIR = $goTempDir
        Write-Host "[quic-aar] Building ragent-quic-p2p.aar (key=$cacheKey, NDK=$ndkHome) ..."
        $env:CGO_LDFLAGS = $cgoLdFlags

        Push-Location $p2pDir
        try {
            & $gomobileExe bind -v -androidapi $androidApi "-target=$targetSpec" "-ldflags=$ldFlags" -o $tempAar ./mobile
            if ($LASTEXITCODE -ne 0) {
                throw "gomobile bind failed with exit code $LASTEXITCODE"
            }
        } finally {
            Pop-Location
        }

        if (-not (Test-Path -LiteralPath $tempAar -PathType Leaf)) {
            throw "gomobile bind succeeded but did not produce '$tempAar'."
        }

        $zip = [System.IO.Compression.ZipFile]::OpenRead($tempAar)
        try {
            foreach ($abi in @('arm64-v8a', 'x86_64')) {
                $entryPath = "jni/$abi/libgojni.so"
                $entry = $zip.GetEntry($entryPath)
                if ($null -eq $entry) {
                    throw "AAR missing expected shared library entry '$entryPath'."
                }
                $soOut = Join-Path $extractDir ($abi + '-libgojni.so')
                [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $soOut, $true)
                Assert-Elf16KbAligned -LlvmReadelf $llvmReadelf -SoPath $soOut -Abi $abi
            }
        } finally {
            $zip.Dispose()
        }

        $aarSha = (Get-FileHash -LiteralPath $tempAar -Algorithm SHA256).Hash.ToLowerInvariant()
        $cachedAarTmp = "$cachedAar.tmp-$([Guid]::NewGuid().ToString('N'))"
        $cachedShaTmp = "$cachedSha.tmp-$([Guid]::NewGuid().ToString('N'))"

        Copy-Item -LiteralPath $tempAar -Destination $cachedAarTmp -Force
        [IO.File]::WriteAllText($cachedShaTmp, "$aarSha`n", [System.Text.UTF8Encoding]::new($false))
        Move-Item -LiteralPath $cachedAarTmp -Destination $cachedAar -Force
        Move-Item -LiteralPath $cachedShaTmp -Destination $cachedSha -Force

        $outDir = Split-Path -Parent $OutputPath
        if (-not (Test-Path -LiteralPath $outDir -PathType Container)) {
            New-Item -ItemType Directory -Force -Path $outDir | Out-Null
        }
        Copy-Item -LiteralPath $cachedAar -Destination $OutputPath -Force

        $finalSize = (Get-Item -LiteralPath $OutputPath).Length
        Write-Host "[quic-aar] Built and verified: $OutputPath ($finalSize bytes, sha256=$aarSha, cache=$cachedAar)"
    } finally {
        if ($null -ne $workDir -and (Test-Path -LiteralPath $workDir)) {
            Remove-Item -LiteralPath $workDir -Recurse -Force -ErrorAction SilentlyContinue
        }
        $env:GOPATH = $prevGoPath
        $env:GOMODCACHE = $prevGoModCache
        $env:GOCACHE = $prevGoCache
        $env:ANDROID_HOME = $prevAndroidHome
        $env:ANDROID_SDK_ROOT = $prevAndroidSdkRoot
        $env:ANDROID_NDK_HOME = $prevAndroidNdkHome
        $env:CGO_LDFLAGS = $prevCgoLdFlags
        $env:TEMP = $prevTemp
        $env:TMP = $prevTmp
        $env:TMPDIR = $prevTmpDir
        $env:PATH = $prevPath
    }
}
