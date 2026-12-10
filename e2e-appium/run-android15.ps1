param(
    [switch]$Authorized,
    [ValidatePattern('^emulator-\d+$')][string]$Serial = 'emulator-5554',
    [ValidateSet('all','EVA3-02','remaining')][string]$Scope = 'all',
    [ValidatePattern('^[0-9a-fA-F-]{36}$')][string]$PriorAuthRun,
    [ValidatePattern('^[0-9a-fA-F-]{36}$')][string]$ResumeRun
)

$ErrorActionPreference = 'Stop'
$run = [guid]::NewGuid().ToString()
$runsDirectory = Join-Path (Split-Path $PSScriptRoot) 'evidencias-appium\android-15\ejecuciones'
$evidence = Join-Path $runsDirectory $run
$started = [DateTimeOffset]::UtcNow
$stage = 'autorizacion-o-variables'
$exitCode = 1
$server = $null
$worker = $null
$serverArgs = '--address 127.0.0.1 --port 4723 --allow-insecure uiautomator2:chromedriver_autodownload --log-level error'
$taskCases = @('EVA3-03','EVA3-04','EVA3-05','EVA3-06','EVA3-CAM','EVA3-GPS')
$expected = @(switch ($Scope) {
    'EVA3-02' { 'EVA3-02' }
    'remaining' { $taskCases }
    default { 'EVA3-01','EVA3-02'; $taskCases }
})
$resumeInventory = $null

function Start-QuietNode([string]$Arguments, [switch]$Server) {
    $info = [Diagnostics.ProcessStartInfo]::new()
    $info.FileName = (Get-Command node.exe).Source
    $info.Arguments = $Arguments
    $info.WorkingDirectory = $PSScriptRoot
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    foreach ($name in @($info.EnvironmentVariables.Keys)) {
        if ($name -match '^(GOOGLE_APPLICATION_CREDENTIALS$|SUPABASE_|DATABASE_URL$)' -or
            ($Server -and $name -match '^EVA3_')) {
            $info.EnvironmentVariables.Remove($name)
        }
    }
    $process = [Diagnostics.Process]::Start($info)
    $process.BeginOutputReadLine()
    $process.BeginErrorReadLine()
    $process
}

try {
    if (!$Authorized -or !$env:EVA3_TEST_UID -or !$env:EVA3_TEST_EMAIL -or
        !$env:EVA3_TEST_PASSWORD -or !$env:EVA3_REMOTE_BASELINE_PATH -or
        !(Test-Path -LiteralPath $env:EVA3_REMOTE_BASELINE_PATH -PathType Leaf)) {
        throw 'Falta la autorización, la cuenta o la línea base.'
    }

    $stage = 'linea-base-inicial'
    $baseline = Get-Content -LiteralPath $env:EVA3_REMOTE_BASELINE_PATH -Raw | ConvertFrom-Json
    $age = [DateTimeOffset]::UtcNow - [DateTimeOffset]::Parse($baseline.checkedAt)
    if (!($baseline.rows -is [Array]) -or (!$ResumeRun -and $baseline.rows.Count -ne 0) -or
        $age.TotalMinutes -gt 30 -or $age.TotalSeconds -lt -60) {
        throw 'Se requiere una línea base reciente de cero filas.'
    }
    if ($ResumeRun) {
        $stage = 'corrida-anterior-no-reanudable'
        if ($Scope -ne 'remaining') { throw 'La reanudación requiere Scope remaining.' }
        $resume = Join-Path $runsDirectory $ResumeRun
        $resumeLaunch = Get-Content -LiteralPath (Join-Path $resume 'lanzador.json') -Raw | ConvertFrom-Json
        $resumeResults = @((Get-Content -LiteralPath (Join-Path $resume 'results.json') -Raw | ConvertFrom-Json).results)
        if ($resumeLaunch.scope -ne 'remaining' -or $resumeLaunch.exitCode -eq 0 -or
            $resumeResults.Count -eq 0) { throw 'Se requiere una corrida anterior interrumpida y con resultados.' }
        if (!$PriorAuthRun) { $PriorAuthRun = $resumeLaunch.priorAuthRun }
        if ($resumeLaunch.selectedCases) {
            $first = [array]::IndexOf($taskCases, $resumeLaunch.selectedCases[0])
            if ($first -lt 0) { throw 'Selección anterior inválida.' }
            $expected = @($taskCases[$first..($taskCases.Count - 1)])
        }
        $approved = 0
        for ($i = 0; $i -lt $resumeResults.Count; $i++) {
            if ($i -ge $expected.Count -or $resumeResults[$i].id -ne $expected[$i]) {
                throw 'Los casos previos no coinciden con el orden esperado.'
            }
            if (!$resumeResults[$i].passed) {
                if ($i -ne $resumeResults.Count - 1) { throw 'Hay resultados posteriores al fallo.' }
                break
            }
            $approved++
        }
        if ($approved -ge $expected.Count) { throw 'No hay casos pendientes para reanudar.' }
        $manifest = Join-Path $PSScriptRoot ".private\reanudacion-$ResumeRun.json"
        if (Test-Path -LiteralPath $manifest -PathType Leaf) {
            $resumeInventory = $manifest
        } elseif ($baseline.rows.Count -ne 0 -or $approved -ne 0 -or $resumeLaunch.resumeRun) {
            $stage = 'inventario-de-reanudacion-no-verificado'
            throw 'Las tareas existentes requieren un inventario comprobado de la corrida interrumpida.'
        }
        $expected = @($expected[$approved..($expected.Count - 1)])
    }
    if ($Scope -eq 'remaining') {
        $stage = 'reintento-eva3-02-no-verificado'
        if (!$PriorAuthRun) { throw 'Indica el UUID del reintento aprobado de EVA3-02.' }
        $previous = Join-Path $runsDirectory $PriorAuthRun
        $previousLaunch = Get-Content -LiteralPath (Join-Path $previous 'lanzador.json') -Raw | ConvertFrom-Json
        $previousResults = (Get-Content -LiteralPath (Join-Path $previous 'results.json') -Raw | ConvertFrom-Json).results
        if ($previousLaunch.scope -ne 'EVA3-02' -or $previousLaunch.exitCode -ne 0 -or
            @($previousResults).Count -ne 1 -or $previousResults[0].id -ne 'EVA3-02' -or
            $previousResults[0].passed -ne $true) {
            throw 'Se requiere un reintento de solo EVA3-02 aprobado.'
        }
    }

    $stage = 'configuracion-android-y-servidor'
    $env:ANDROID_HOME = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk' }
    $env:Path = "$(Join-Path $env:ANDROID_HOME 'platform-tools');$env:Path"
    if (!$env:APPIUM_HOME) { $env:APPIUM_HOME = Join-Path $env:TEMP 'TareaFacil-EVA3\drivers' }
    if (!$env:EVA3_APK_PATH) { $env:EVA3_APK_PATH = Join-Path $env:USERPROFILE 'Desktop\app-debug.apk' }
    $env:EVA3_ANDROID_UDID = $Serial
    $env:EVA3_ANDROID_VERSION = '15'
    $env:EVA3_REPORT_RUN = $run
    $env:EVA3_CASE_SCOPE = $Scope
    Remove-Item Env:EVA3_RESUME_RUN, Env:EVA3_REMAINING_FROM -ErrorAction SilentlyContinue
    if ($ResumeRun) {
        $env:EVA3_RESUME_RUN = $ResumeRun
        $env:EVA3_REMAINING_FROM = $expected[0]
    }
    $env:EVA3_ACCOUNT_ISOLATED = 'verified'
    $env:EVA3_WRITE_APPROVAL = 'approved'
    Remove-Item Env:EVA3_PRIOR_INVENTORY_PATH -ErrorAction SilentlyContinue
    if ($resumeInventory) { $env:EVA3_PRIOR_INVENTORY_PATH = $resumeInventory }

    if (Get-NetTCPConnection -State Listen -LocalPort 4723 -ErrorAction SilentlyContinue) {
        $stage = 'puerto-4723-ocupado'
        throw 'El puerto local ya está ocupado.'
    }

    $stage = 'appium-no-disponible'
    $server = Start-QuietNode ('"node_modules\appium\index.js" ' + $serverArgs) -Server
    $ready = $false
    for ($i = 0; $i -lt 25 -and !$server.HasExited; $i++) {
        try {
            $ready = (Invoke-RestMethod 'http://127.0.0.1:4723/status' -TimeoutSec 2).value.ready
            if ($ready) { break }
        } catch {}
        Start-Sleep -Seconds 1
    }
    if (!$ready) { throw 'Appium no respondió.' }

    $stage = 'controles-previos-o-casos-funcionales'
    $worker = Start-QuietNode '"node_modules\@wdio\cli\bin\wdio.js" run wdio.conf.ts'
    $worker.WaitForExit()
    $exitCode = $worker.ExitCode
    if ($exitCode -eq 0) {
        $inventory = Join-Path $PSScriptRoot ".private\inventario-$run.json"
        $report = Join-Path $evidence 'results.json'
        $stage = 'verificacion-de-evidencia-final'
        if (($Scope -ne 'EVA3-02' -and !(Test-Path -LiteralPath $inventory)) -or
            !(Test-Path -LiteralPath $report)) {
            $exitCode = 1
        } else {
            $tests = (Get-Content -LiteralPath $report -Raw | ConvertFrom-Json).results
            if (@($tests).Count -ne @($expected).Count -or
                ($tests.id -join ',') -ne ($expected -join ',') -or
                @($tests | Where-Object { !$_.passed }).Count -ne 0) {
                $exitCode = 1
            } else {
                $stage = 'completado'
            }
        }
    } elseif (Test-Path -LiteralPath (Join-Path $evidence 'results.json')) {
        $stage = 'fallo-con-reporte-por-caso'
    }
} catch {
    $exitCode = 1
} finally {
    if ($server -and !$server.HasExited) { $server.Kill(); $server.WaitForExit() }
    [IO.Directory]::CreateDirectory($evidence) | Out-Null
    $log = [ordered]@{
        android = '15'; run = $run; scope = $Scope; priorAuthRun = $PriorAuthRun
        resumeRun = $ResumeRun; selectedCases = $expected
        startedAt = $started.ToString('o')
        finishedAt = [DateTimeOffset]::UtcNow.ToString('o'); exitCode = $exitCode; stage = $stage
        serverCommand = "node node_modules/appium/index.js $serverArgs"
        testCommand = 'node node_modules/@wdio/cli/bin/wdio.js run wdio.conf.ts'
    }
    $path = Join-Path $evidence 'lanzador.json'
    [IO.File]::WriteAllText($path, ($log | ConvertTo-Json))
    "Android 15 | codigo: $exitCode | estado: $stage"
    "Corrida: $run"
    "Evidencia: $evidence"
}
exit $exitCode
