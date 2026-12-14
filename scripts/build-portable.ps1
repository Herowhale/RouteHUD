# Build a self-contained Windows archive using only the files listed below.
param([string]$NodeZip)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root = Split-Path $PSScriptRoot -Parent
$dist = Join-Path $root 'dist'
$version = '22.24.0'
$sha256 = '4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366'
$archiveName = "node-v$version-win-x64"
$files = @(
    'Start-RouteHUD.bat', '启动RouteHUD.bat', 'LICENSE',
    'demo/launcher.mjs', 'demo/server.mjs', 'demo/client-discovery.mjs', 'demo/node-probe.mjs', 'demo/routing-options.mjs', 'demo/override-installer.mjs', 'demo/updater.mjs', 'demo/index.html',
    'demo/hud-capsule.ps1', 'demo/enable-flclash-controller.mjs', 'demo/bind-flclash-script.mjs',
    'mihomo-override/flclash-routelens.js'
)
[void][IO.Directory]::CreateDirectory($dist)
if (-not $NodeZip) {
    $NodeZip = Join-Path $dist "$archiveName.zip"
    if (-not (Test-Path -LiteralPath $NodeZip)) {
        Invoke-WebRequest -UseBasicParsing -Uri "https://nodejs.org/dist/v$version/$archiveName.zip" -OutFile $NodeZip
    }
}
if ((Get-FileHash -LiteralPath $NodeZip -Algorithm SHA256).Hash -ne $sha256) {
    throw 'Unexpected Node.js archive checksum.'
}
$output = Join-Path $dist 'RouteHUD-windows-x64-portable.zip'
$buffer = [IO.MemoryStream]::new()
try {
    $release = [IO.Compression.ZipArchive]::new($buffer, [IO.Compression.ZipArchiveMode]::Create, $true, [Text.Encoding]::UTF8)
    try {
        foreach ($name in $files) {
            [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($release, (Join-Path $root $name), "RouteHUD/$name")
        }
        $node = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $NodeZip).Path)
        try {
            foreach ($name in @('node.exe', 'LICENSE')) {
                $source = $node.GetEntry("$archiveName/$name").Open()
                try {
                    $target = $release.CreateEntry("RouteHUD/runtime/$name").Open()
                    try { $source.CopyTo($target) } finally { $target.Dispose() }
                } finally { $source.Dispose() }
            }
        } finally { $node.Dispose() }
    } finally { $release.Dispose() }
    [IO.File]::WriteAllBytes($output, $buffer.ToArray())
} finally { $buffer.Dispose() }
Get-FileHash -LiteralPath $output -Algorithm SHA256
