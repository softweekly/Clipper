# Signs a Windows binary or installer using a PFX certificate.
# Intended as Tauri bundle.windows.signCommand.
#
# Required environment variables when signing is enabled:
#   WINDOWS_CERTIFICATE       Base64-encoded PFX certificate
#   WINDOWS_CERTIFICATE_PASSWORD   Password for the PFX
#
# Optional:
#   WINDOWS_TIMESTAMP_URL     RFC 3161 timestamp server (default: DigiCert)
#   WINDOWS_SIGNTOOL_PATH     Path to signtool.exe (auto-detected if omitted)

param(
    [Parameter(Mandatory = $true)]
    [string]$Path
)

$ErrorActionPreference = "Stop"

if (-not $env:WINDOWS_CERTIFICATE -or -not $env:WINDOWS_CERTIFICATE_PASSWORD) {
    Write-Host "No signing certificate configured; skipping sign for $Path"
    exit 0
}

$timestampUrl = $env:WINDOWS_TIMESTAMP_URL
if (-not $timestampUrl) {
    $timestampUrl = "http://timestamp.digicert.com"
}

$signtool = $env:WINDOWS_SIGNTOOL_PATH
if (-not $signtool -or -not (Test-Path $signtool)) {
    $sdkBin = "${env:ProgramFiles(x86)}\Windows Kits\10\bin"
    $signtool = Get-ChildItem -Path $sdkBin -Recurse -Filter signtool.exe -ErrorAction SilentlyContinue |
        Where-Object { $_.FullName -match "x64" } |
        Sort-Object FullName -Descending |
        Select-Object -First 1 -ExpandProperty FullName
}

if (-not $signtool -or -not (Test-Path $signtool)) {
    throw "signtool.exe not found. Set WINDOWS_SIGNTOOL_PATH or install the Windows SDK."
}

$certFile = [System.IO.Path]::GetTempFileName() + ".pfx"
try {
    [System.IO.File]::WriteAllBytes($certFile, [Convert]::FromBase64String($env:WINDOWS_CERTIFICATE))

    & $signtool sign `
        /f "$certFile" `
        /p "$env:WINDOWS_CERTIFICATE_PASSWORD" `
        /tr "$timestampUrl" `
        /td sha256 `
        /fd sha256 `
        "$Path"

    if ($LASTEXITCODE -ne 0) {
        throw "signtool failed with exit code $LASTEXITCODE"
    }

    Write-Host "Signed $Path"
}
finally {
    Remove-Item $certFile -Force -ErrorAction SilentlyContinue
}
