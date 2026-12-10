# EVA3 · Pruebas E2E de TareaFácil U3

Proyecto npm independiente. El smoke abre el APK existente, comprueba los contextos de Appium y consulta el DOM sin autenticar ni operar sobre tareas. La suite completa usa WebdriverIO, Mocha y TypeScript.

## Instalación reproducible en PowerShell

Desde la raíz del repositorio:

```powershell
Set-Location e2e-appium
npm.cmd ci
$env:ANDROID_HOME = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
$env:Path = "$(Join-Path $env:ANDROID_HOME 'platform-tools');$env:Path"
$env:APPIUM_HOME = Join-Path (Get-Location) '.appium'
$env:EVA3_APK_PATH = Join-Path $env:USERPROFILE 'Desktop\app-debug.apk'
$env:EVA3_ANDROID_UDID = 'emulator-5554'
$env:EVA3_ANDROID_VERSION = '15'

$appium = '.\node_modules\.bin\appium.cmd'
& $appium --version
& $appium driver install uiautomator2@10.3.0
& $appium driver list --installed
& $appium driver doctor uiautomator2
npm.cmd run check
```

Appium `4.0.2` y las dependencias de WebdriverIO `10.1.0` están fijados en `package.json` y `package-lock.json`. `JAVA_HOME` debe apuntar al JDK. Ejecuta la instalación del driver una vez por `APPIUM_HOME`. Para usar el driver ya instalado en la etapa 1, establece `$env:APPIUM_HOME = Join-Path $env:TEMP 'TareaFacil-EVA3\drivers'` y omite su instalación.

Enciende únicamente el AVD `Pixel_7` (API 35) y espera que termine el arranque. La suite exige el SHA-256 de la etapa 1 tanto en el APK indicado como en el APK instalado. Si está ausente, instala ese archivo en el Pixel 7. Si hay una compilación distinta instalada, verifica primero cómo preservar los datos del emulador.

```powershell
adb devices -l
adb -s $env:EVA3_ANDROID_UDID shell getprop sys.boot_completed
adb -s $env:EVA3_ANDROID_UDID shell dumpsys webviewupdate
Get-FileHash -LiteralPath $env:EVA3_APK_PATH -Algorithm SHA256
# Solo si el paquete está ausente
# adb -s $env:EVA3_ANDROID_UDID install $env:EVA3_APK_PATH
```

Inicia Appium en una segunda consola con el mismo `ANDROID_HOME`, `PATH` y `APPIUM_HOME`. El acceso está limitado a localhost. La capacidad de descarga automática permite obtener ChromeDriver para el WebView del emulador. La descarga ocurre en el equipo anfitrión.

```powershell
& '.\node_modules\.bin\appium.cmd' --address 127.0.0.1 --port 4723 --allow-insecure uiautomator2:chromedriver_autodownload --log-level error
```

## Comprobación sin escritura

El script `smoke-offline.ps1` también inicia y detiene Appium automáticamente. Para Android 17, apaga primero el Pixel 7, arranca únicamente `Medium_Phone_API_37.0` y usa el script con `-Android 17`. Para la suite completa, selecciona `EVA3_ANDROID_VERSION=17` en la sesión y verifica el dispositivo y la cuenta antes de autorizar escrituras.

Ejecuta el smoke desde la primera consola. Conserva los ajustes de red del AVD y detén la app antes de restaurarlos. El preflight exige un solo emulador, verifica los dos hashes y bloquea el arranque de la sesión si hay una red predeterminada activa.

```powershell
$device = $env:EVA3_ANDROID_UDID
if (@(adb devices | Select-String '^emulator-').Count -ne 1 -or
    (adb -s $device shell getprop ro.boot.qemu.avd_name) -ne 'Pixel_7') {
    throw 'El Pixel 7 debe ser el único emulador.'
}
$air = adb -s $device shell cmd connectivity airplane-mode
$wifi = adb -s $device shell settings get global wifi_on
$data = adb -s $device shell settings get global mobile_data
try {
    adb -s $device shell cmd connectivity airplane-mode enable
    adb -s $device shell svc wifi disable
    adb -s $device shell svc data disable
    adb -s $device shell dumpsys connectivity | Select-String 'Active default network'
    npm.cmd run smoke
    if ($LASTEXITCODE -ne 0) { throw 'El smoke no terminó correctamente.' }
} finally {
    adb -s $device shell am force-stop cl.ipss.tareafacil
    if ($air -eq 'disabled') { adb -s $device shell cmd connectivity airplane-mode disable }
    if ($wifi -eq '1') { adb -s $device shell svc wifi enable }
    if ($data -eq '1') { adb -s $device shell svc data enable }
}
```

## Suite completa · pendiente de verificación y autorización

La [guía de ejecución protegida](../docs/EVA3-Appium-ejecucion-protegida.md) describe el flujo vigente de UID, comprobante de cuenta nueva, manifiesto privado y corrida secuencial. Los pasos siguientes documentan el alcance de la primera versión de la suite.

Antes de habilitar el comando, confirma mediante una revisión de solo lectura que la cuenta temporal corresponde al entorno al que apunta el APK, que su identidad remota es exclusiva de EVA3 y que no tiene tareas ni datos compartidos con cuentas existentes. Registra el resultado sin credenciales y solicita autorización explícita para la ejecución. Las variables de aprobación representan decisiones humanas. La suite verifica además que se pueda iniciar sesión desde la pantalla de acceso y que la cuenta esté sincronizada y vacía antes de la primera creación.

Una vez cumplidas ambas condiciones, inicia Appium como arriba y agrega `*> $null` para descartar su salida durante la ejecución con credenciales. En la consola del ejecutor:

```powershell
$env:EVA3_TEST_EMAIL = Read-Host 'Correo de la cuenta temporal'
$secret = Read-Host 'Contraseña de la cuenta temporal' -AsSecureString
$env:EVA3_TEST_PASSWORD = [System.Net.NetworkCredential]::new('', $secret).Password
$env:EVA3_ACCOUNT_ISOLATED = 'verified'
$env:EVA3_WRITE_APPROVAL = 'approved'
try {
    npm.cmd test *> $null
    if ($LASTEXITCODE -ne 0) { throw 'Revisa el reporte seguro en evidencias-appium.' }
} finally {
    Remove-Item Env:EVA3_TEST_EMAIL, Env:EVA3_TEST_PASSWORD, Env:EVA3_ACCOUNT_ISOLATED, Env:EVA3_WRITE_APPROVAL
    Remove-Variable secret
}
```

| Caso | Comprobación |
|---|---|
| EVA3-01 | Inicia sesión, comprueba la pantalla autenticada y vuelve al acceso mediante el cierre de sesión. |
| EVA3-02 | Intenta acceder una vez con una contraseña incorrecta y verifica el mensaje y la permanencia en el acceso. |
| EVA3-03 | Crea una tarea y comprueba título y descripción al cerrar y abrir el proceso Android. |
| EVA3-04 | Crea su propia tarea, cambia título y descripción y comprueba el resultado en la lista. |
| EVA3-05 | Valida título y descripción por separado y confirma que el intento con título único no creó una tarea. |
| EVA3-06 | Crea su propia tarea, comprueba que cancelar la conserva y confirma su ausencia después de eliminarla y reabrir la app. |

Cada tarea usa `EVA3-APPIUM-<caso>-<UUID>`. Las acciones de edición y eliminación se limitan al título exacto generado para esa ejecución. Los casos 03 y 04 conservan sus tareas sintéticas para verificar el resultado. Una repetición requiere una cuenta temporal vacía verificada o una decisión autorizada sobre esos datos sintéticos. La app puede sincronizar las acciones de prueba con el entorno remoto de esa cuenta.

## Reportes y capturas

Cada ejecución nueva escribe `entorno.json`, `results.json` y `summary.json` en `../evidencias-appium/android-<versión>/ejecuciones/<UUID>/`. Los PNG se guardan en subcarpetas por caso y recortan elementos reales de Ionic con texto previamente permitido. El reporte referencia cada paso y registra la omisión si el elemento no se puede capturar con seguridad. Se excluyen capturas de pantalla completa, campos de acceso, listados, volcados del DOM y cuerpos de las solicitudes. Consulta el [índice de evidencias](../evidencias-appium/README.md).

## Evidencia de la etapa 2

El 7 de diciembre de 2026, la comprobación `npm.cmd run check` pasó y `npm.cmd run smoke` completó **1 de 1** casos en el Pixel 7. El caso tardó 8,63 s y verificó `NATIVE_APP`, el cambio a `WEBVIEW_cl.ipss.tareafacil` y la presencia de `ion-app`. La carpeta [evidencia](evidencia/) contiene el reporte aprobado y el recorte del encabezado «Bienvenida». Se utilizó el controlador UiAutomator2 y el ChromeDriver descargado en la etapa 1.

El comando `npm.cmd test` sin las variables de aprobación se bloqueó con código 1 en `pretest`, antes de lanzar WebdriverIO. Los casos EVA3-01 a EVA3-06 quedaron pendientes. La evidencia original está en [EVA3-Appium-etapa-1.md](../EVA3-Appium-etapa-1.md).
