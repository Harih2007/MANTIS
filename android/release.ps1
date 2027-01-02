[CmdletBinding()]
param([switch]$CreateKey)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$folder = Join-Path $HOME '.android\mantis-signing'
$key = Join-Path $folder 'release.p12'
$secret = Join-Path $folder 'release.dpapi'
if (!$env:JAVA_HOME) { throw 'Set JAVA_HOME to JDK 17.' }
if (!$env:ANDROID_HOME) { $env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
if ($CreateKey) {
    if ((Test-Path -LiteralPath $key) -or (Test-Path -LiteralPath $secret)) { throw 'Mantis signing files already exist. Run without -CreateKey.' }
    New-Item -ItemType Directory -Force -Path $folder | Out-Null
    $random = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $bytes = New-Object byte[] 36
    try { $random.GetBytes($bytes) } finally { $random.Dispose() }
    $secured = ConvertTo-SecureString -String ([Convert]::ToBase64String($bytes)) -AsPlainText -Force
    $secured | ConvertFrom-SecureString | Set-Content -LiteralPath $secret -Encoding ascii
}
if (!(Test-Path -LiteralPath $secret)) { throw 'Restore the Mantis signing credential or initialize a new app with -CreateKey.' }
$protected = (Get-Content -LiteralPath $secret -Raw).Trim() | ConvertTo-SecureString
try {
    $env:MANTIS_RELEASE_PASSWORD = [System.Net.NetworkCredential]::new('', $protected).Password
    if ($CreateKey) {
        & "$env:JAVA_HOME\bin\keytool.exe" -genkeypair -storetype PKCS12 -keystore $key -storepass:env MANTIS_RELEASE_PASSWORD -alias mantis -keyalg RSA -keysize 3072 -validity 10950 -dname "CN=Mantis Android"
        if ($LASTEXITCODE -ne 0) { throw 'Signing key setup failed.' }
    }
    if (!(Test-Path -LiteralPath $key)) { throw 'Restore your original Mantis signing key.' }
    & .\gradlew.bat --no-daemon assembleRelease
    if ($LASTEXITCODE -ne 0) { throw 'Release build failed.' }
    & "$env:ANDROID_HOME\build-tools\35.0.0\apksigner.bat" verify --verbose '.\app\build\outputs\apk\release\app-release.apk'
    if ($LASTEXITCODE -ne 0) { throw 'Signature verification failed.' }
} finally {
    [Environment]::SetEnvironmentVariable('MANTIS_RELEASE_PASSWORD',$null,'Process')
    $protected.Dispose()
}
