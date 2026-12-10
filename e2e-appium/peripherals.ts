import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { browser } from '@wdio/globals';
import { androidVersion, appId, targets, serial } from './environment.js';
import { enterWebview, visible } from './ui.js';

export type Position = { latitude: number; longitude: number; altitude: number };

export async function readPosition(): Promise<Position> {
  if (process.env.EVA3_DEMO_MODE === '1') {
    // A live emulator demo owns its synthetic starting point; it does not
    // depend on a GPS fix from a previous run and does not spoof the app API.
    const baseline = { latitude: 0.234567, longitude: -141.345678, altitude: 0 };
    await setPosition(baseline);
    const run = process.env.EVA3_REPORT_RUN;
    if (!run || !/^[a-f0-9-]{36}$/i.test(run)) throw new Error('Invalid demo report identity.');
    writeFileSync(join(process.cwd(), '..', 'evidencias-appium', 'android-' + androidVersion(),
      'ejecuciones', run, 'gps-demo.json'), JSON.stringify({
        mode: 'explicit-synthetic-baseline',
        previousGpsFixRequired: false,
        originalPositionClaimedRestored: false,
        restoreTarget: 'initialized-demo-baseline',
        initialized: true,
        baseline,
      }, null, 2), { flag: 'wx' });
    return baseline;
  }
  try {
    const { latitude, longitude, altitude } = await browser.getGeoLocation() as Position;
    if ([latitude, longitude, altitude].every(Number.isFinite)) return { latitude, longitude, altitude };
  } catch { /* Android 17 may reject io.appium.settings location reads. */ }
  const dump = execFileSync('adb', ['-s', serial, 'shell', 'dumpsys', 'location'],
    { encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] });
  const fix = dump.match(/Location\[gps\s+(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)/);
  if (!fix) throw new Error('No initial GPS fix available for restoration.');
  return { latitude: Number(fix[1]), longitude: Number(fix[2]), altitude: 0 };
}

export async function setPosition(position: Position): Promise<void> {
  await browser.execute('mobile: setGeolocation', position);
}

export function verifyVirtualCamera(): void {
  try {
    const root = process.env.ANDROID_AVD_HOME ?? join(homedir(), '.android', 'avd');
    const name = targets[androidVersion()].avd;
    const pointer = readFileSync(join(root, `${name}.ini`), 'utf8').match(/^path=(.+)$/m)?.[1]?.trim();
    if (!pointer) throw new Error();
    const config = readFileSync(join(pointer, 'config.ini'), 'utf8');
    if (!/^hw.camera.back=virtualscene\s*$/m.test(config) ||
        !/^hw.camera.front=emulated\s*$/m.test(config) || !/^hw.gps=yes\s*$/m.test(config)) throw new Error();
  } catch {
    throw new Error('El AVD debe tener cámara trasera virtual, cámara frontal emulada y GPS habilitado.');
  }
}

export async function captureCamera(): Promise<void> {
  await browser.switchAppiumContext('NATIVE_APP');
  const camera = /^(?:com\.android\.camera2?|com\.google\.android\.(?:GoogleCamera|camera|camera2))$/i;
  const controller = /^(?:com\.android|com\.google\.android)\.permissioncontroller$/;
  await browser.waitUntil(async () => {
    const current = await browser.getCurrentPackage();
    if (camera.test(current)) return true;
    if (controller.test(current)) {
      const allow = await browser.$('android=new UiSelector().resourceIdMatches(".*:id/permission_allow_foreground_only_button")');
      if (await allow.isDisplayed()) await allow.click();
    }
    return false;
  }, { timeout: 25_000, timeoutMsg: 'No apareció una actividad de cámara Android admitida.' });
  const shutter = await visible('android=new UiSelector().resourceIdMatches(".*:id/(shutter_button|capture_button|shutter|shutterButton)")');
  if (!camera.test(await browser.getCurrentPackage())) throw new Error('La cámara dejó de estar en primer plano.');
  await shutter.click();
  await browser.waitUntil(async () => {
    const current = await browser.getCurrentPackage();
    if (current === appId) return true;
    if (!camera.test(current)) return false;
    const confirm = await browser.$('android=new UiSelector().resourceIdMatches(".*:id/(done_button|btn_done|confirm_button|review_done|confirm|done|button_done)")');
    if (await confirm.isDisplayed()) await confirm.click();
    return false;
  }, { timeout: 30_000, timeoutMsg: 'No se confirmó el retorno de la captura virtual a TareaFácil.' });
  await enterWebview();
}
