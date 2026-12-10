param(
    [ValidateSet('15', '17')][string]$Android = '15',
    [string]$Serial = 'emulator-5554',
    [switch]$FailureProbe
)

$ErrorActionPreference = 'Stop'
$env:ANDROID_HOME = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
$env:Path = "$(Join-Path $env:ANDROID_HOME 'platform-tools');$env:Path"
$env:EVA3_ANDROID_VERSION = $Android
$env:EVA3_ANDROID_UDID = $Serial
if (!$env:EVA3_APK_PATH) { $env:EVA3_APK_PATH = Join-Path $env:USERPROFILE 'Desktop\app-debug.apk' }
if (!$env:APPIUM_HOME) { $env:APPIUM_HOME = Join-Path $PSScriptRoot '.appium' }
$expected = if ($Android -eq '15') { 'Pixel_7' } else { 'Medium_Phone_API_37.0' }
$devices = @(adb devices | Select-String '^emulator-')
if ($devices.Count -ne 1 -or (adb -s $Serial shell getprop ro.boot.qemu.avd_name) -ne $expected) {
    throw 'Debe estar encendido solo el AVD seleccionado y conectado a ADB.'
}
if (Get-NetTCPConnection -State Listen -LocalPort 4723 -ErrorAction SilentlyContinue) {
    throw 'El puerto 4723 ya está en uso.'
}

$air = adb -s $Serial shell cmd connectivity airplane-mode
$wifi = adb -s $Serial shell settings get global wifi_on
$data = adb -s $Serial shell settings get global mobile_data
$server = $null
$isolated = $false
$temp = [IO.Path]::GetTempPath()
$instance = [guid]::NewGuid().ToString()
$env:EVA3_REPORT_RUN = $instance
$env:EVA3_CAPTURE_FAILURE_PROBE = if ($FailureProbe) { '1' } else { '0' }
$exitCode = 1
try {
    adb -s $Serial shell cmd connectivity airplane-mode enable
    adb -s $Serial shell svc wifi disable
    adb -s $Serial shell svc data disable
    Start-Sleep -Seconds 3
    $isolated = [bool](adb -s $Serial shell dumpsys connectivity | Select-String 'Active default network:\s*none')
    if (!$isolated) { throw 'No se pudo aislar el emulador de la red.' }
    $entry = Join-Path $PSScriptRoot 'node_modules\appium\index.js'
    $server = Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList (
        '"{0}" --address 127.0.0.1 --port 4723 --allow-insecure uiautomator2:chromedriver_autodownload --log-level error' -f $entry
    ) -WindowStyle Hidden -RedirectStandardOutput (Join-Path $temp "eva3-$instance.out.log") -RedirectStandardError (Join-Path $temp "eva3-$instance.err.log") -PassThru
    $ready = $false
    for ($i = 0; $i -lt 25; $i++) {
        try {
            $ready = (Invoke-RestMethod 'http://127.0.0.1:4723/status' -TimeoutSec 2).value.ready
            if ($ready) { break }
        } catch {}
        Start-Sleep -Seconds 1
    }
    if (!$ready) { throw 'Appium no respondió en localhost.' }
    npm.cmd --prefix $PSScriptRoot run smoke
    $exitCode = $LASTEXITCODE
    $report = Join-Path (Split-Path $PSScriptRoot) "evidencias-appium\android-$Android\ejecuciones\$instance\results.json"
    if ($FailureProbe) {
        if ($exitCode -eq 0 -or !(Test-Path -LiteralPath $report)) { throw 'La sonda no produjo el fallo esperado.' }
        $result = Get-Content -LiteralPath $report -Raw | ConvertFrom-Json
        if (!($result.captures | Where-Object { $_.result -eq 'failed' -and $_.file })) {
            throw 'La sonda no produjo una captura segura de fallo.'
        }
        $exitCode = 0
    }
} finally {
    if ($server -and !$server.HasExited) { Stop-Process -Id $server.Id }
    if ($isolated) { adb -s $Serial shell am force-stop cl.ipss.tareafacil }
    if ($air -eq 'disabled') { adb -s $Serial shell cmd connectivity airplane-mode disable }
    if ($wifi -eq '1') { adb -s $Serial shell svc wifi enable }
    if ($data -eq '1') { adb -s $Serial shell svc data enable }
}
exit $exitCode
