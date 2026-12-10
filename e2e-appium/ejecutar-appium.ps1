param([ValidateSet('15','17')][string]$Android='15',[string]$Cases='EVA3-CAM,EVA3-GPS',[switch]$UseExistingSession,[switch]$WaitForDevice,[switch]$VisibleEmulator)
$ErrorActionPreference='Stop'
$OutputEncoding=[Text.UTF8Encoding]::new($false)
$project=Split-Path $PSScriptRoot
$sdk=Join-Path $env:LOCALAPPDATA 'Android\Sdk'
$adb=Join-Path $sdk 'platform-tools\adb.exe'
$target=if($Android -eq '15'){'Pixel_7'}else{'Medium_Phone_API_37.0'}
$api=if($Android -eq '15'){'35'}else{'37'}
$serial='emulator-5554';$plain=$null;$payload=$null;$result=1
try {
 if(!$UseExistingSession -and !$env:EVA3_TEST_PASSWORD){
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  $form=[Windows.Forms.Form]::new();$form.Text='TareaFacil - cuenta exclusiva Appium'
  $form.ClientSize=[Drawing.Size]::new(440,150);$form.StartPosition='CenterScreen';$form.TopMost=$true;$form.FormBorderStyle='FixedDialog'
  $label=[Windows.Forms.Label]::new();$label.Text='Contrasena existente de Appium. Solo se usara en memoria.';$label.AutoSize=$true;$label.Location=[Drawing.Point]::new(15,15)
  $input=[Windows.Forms.TextBox]::new();$input.UseSystemPasswordChar=$true;$input.Width=405;$input.Location=[Drawing.Point]::new(15,55)
  $ok=[Windows.Forms.Button]::new();$ok.Text='Continuar';$ok.DialogResult=[Windows.Forms.DialogResult]::OK;$ok.Location=[Drawing.Point]::new(240,100)
  $cancel=[Windows.Forms.Button]::new();$cancel.Text='Cancelar';$cancel.DialogResult=[Windows.Forms.DialogResult]::Cancel;$cancel.Location=[Drawing.Point]::new(335,100)
  $form.Controls.AddRange(@($label,$input,$ok,$cancel));$form.AcceptButton=$ok;$form.CancelButton=$cancel;$form.Add_Shown({$input.Focus()})
  $decision=$form.ShowDialog()
  if($decision -ne [Windows.Forms.DialogResult]::OK -or !$input.Text){$input.Clear();$form.Dispose();throw 'Entrada cancelada; no se cambio ninguna cuenta.'}
  $plain=$input.Text;$input.Clear();$form.Dispose()
 }elseif(!$UseExistingSession){$plain=$env:EVA3_TEST_PASSWORD}
 $deviceReady=$false;$started=$false;$deadline=[DateTime]::UtcNow.AddMinutes(15)
 do {
  $devices=(& $adb devices 2>$null | Out-String)
  if(!$WaitForDevice -and !$started -and $devices -notmatch 'emulator-\d+'){
   $args=@('-avd',$target,'-no-snapshot','-no-audio','-gpu','auto');if(!$VisibleEmulator){$args+='-no-window'}
   $log=Join-Path $env:TEMP ('eva3-emulator-'+[guid]::NewGuid()+'.log')
   $windowStyle=if($VisibleEmulator){'Normal'}else{'Hidden'}
   Start-Process -FilePath (Join-Path $sdk 'emulator\emulator.exe') -ArgumentList $args -WindowStyle $windowStyle -RedirectStandardOutput $log -RedirectStandardError ($log+'.err') | Out-Null
   $started=$true
  }
  if($devices -match 'emulator-\d+\s+device'){
   try {
    $sdkVersion=(& $adb -s $serial shell getprop ro.build.version.sdk 2>$null | Out-String).Trim()
    $boot=(& $adb -s $serial shell getprop sys.boot_completed 2>$null | Out-String).Trim()
   } catch { Start-Sleep -Seconds 2; continue }
   if($sdkVersion -eq $api -and $boot -eq '1'){$deviceReady=$true;break}
   if(!$WaitForDevice -and $sdkVersion -and $sdkVersion -ne $api){throw 'Otro AVD esta abierto. Cerrarlo antes de seleccionar esta version.'}
  }
  Start-Sleep -Seconds 2
 }while([DateTime]::UtcNow -lt $deadline)
 if(!$deviceReady){throw 'No estuvo disponible el emulador seleccionado.'}
 Set-Location -LiteralPath $project
 $demoArgs=@();if($Cases -eq 'EVA3-CAM,EVA3-GPS'){$demoArgs=@('--demo')}
 if($UseExistingSession){& node e2e-appium/run-simple.mjs --android $Android --cases $Cases @demoArgs}
 else{$payload=@{password=$plain}|ConvertTo-Json -Compress;$payload | & node e2e-appium/run-simple.mjs --android $Android --cases $Cases --password-stdin @demoArgs}
 $result=$LASTEXITCODE
}finally{$plain=$null;$payload=$null}
exit $result