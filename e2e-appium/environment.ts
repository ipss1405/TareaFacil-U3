import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';

export const appId = 'cl.ipss.tareafacil';
export const serial = process.env.EVA3_ANDROID_UDID ?? 'emulator-5554';
const apkHash = '23e83c27830b3daee29879ae4da6ccbef16efe0355b15230b4734ba7f3ed6dd9';
export const targets = {
  '15': { avd: 'Pixel_7', api: '35' },
  '17': { avd: 'Medium_Phone_API_37.0', api: '37' },
} as const;

export function androidVersion(): keyof typeof targets {
  const version = process.env.EVA3_ANDROID_VERSION ?? '15';
  if (version !== '15' && version !== '17') throw new Error('Selecciona Android 15 o Android 17.');
  return version;
}

export function caseScope(): 'all' | 'EVA3-02' | 'remaining' {
  const value = process.env.EVA3_CASE_SCOPE ?? 'all';
  if (value === 'all' || value === 'EVA3-02' || value === 'remaining') return value;
  throw new Error('Selección de casos EVA3 no reconocida.');
}

const taskCases = ['EVA3-03', 'EVA3-04', 'EVA3-05', 'EVA3-06', 'EVA3-CAM', 'EVA3-GPS'];

export function remainingCases(): string[] {
  const first = process.env.EVA3_REMAINING_FROM ?? taskCases[0];
  const index = taskCases.indexOf(first);
  if (index < 0) throw new Error('Punto de reanudación EVA3 inválido.');
  return taskCases.slice(index);
}

function adb(...args: string[]): string {
  return execFileSync('adb', args, { encoding: 'utf8', timeout: 15_000 }).trim();
}

export function verifyDevice(offline: boolean) {
  const android = androidVersion();
  const target = targets[android];
  const devices = adb('devices').split(/\r?\n/).slice(1).filter(Boolean);
  if (!/^emulator-\d+$/.test(serial) || devices.length !== 1 ||
      devices[0].split(/\s+/).join(' ') !== `${serial} device`) {
    throw new Error('Conecta únicamente el emulador seleccionado y comprueba su estado en ADB.');
  }
  const shell = (...args: string[]) => adb('-s', serial, 'shell', ...args);
  if (shell('getprop', 'ro.boot.qemu.avd_name') !== target.avd ||
      shell('getprop', 'ro.build.version.sdk') !== target.api ||
      shell('getprop', 'sys.boot_completed') !== '1') {
    throw new Error('El AVD o la API no coinciden con el destino, o el arranque sigue en curso.');
  }
  const apk = process.env.EVA3_APK_PATH;
  if (!apk || !isAbsolute(apk) ||
      createHash('sha256').update(readFileSync(apk)).digest('hex') !== apkHash) {
    throw new Error('EVA3_APK_PATH debe apuntar al APK verificado en la etapa 1.');
  }
  const installed = shell('pm', 'path', appId).split(/\r?\n/)
    .find(line => line.startsWith('package:') && line.endsWith('/base.apk'));
  if (!installed || shell('sha256sum', installed.slice('package:'.length))
    .split(/\s+/)[0] !== apkHash) {
    throw new Error('El APK instalado no coincide con la evidencia de la etapa 1.');
  }
  if (offline && !/^\s*Active default network:\s*none\s*$/m.test(shell('dumpsys', 'connectivity'))) {
    throw new Error('El smoke requiere un emulador sin red predeterminada.');
  }
  return {
    android, ...target, apkHash,
    webview: shell('dumpsys', 'webviewupdate').match(/Current WebView package[^\r\n]*,\s*([\d.]+)\)/)?.[1] ?? null,
    adb: adb('version').match(/^Version ([\d.]+-\d+)/m)?.[1] ?? null,
  };
}

export function simpleIsolation(): boolean {
  return process.env.EVA3_SIMPLE_ISOLATION === '1';
}

export function credentials(): { email: string; password: string; uid: string } {
  const email = process.env.EVA3_TEST_EMAIL?.trim();
  const password = process.env.EVA3_TEST_PASSWORD ??
    (process.env.EVA3_EXISTING_SESSION === '1' ? 'existing-session-only' : undefined);
  const uid = process.env.EVA3_TEST_UID?.trim();
  if (!email || !password || !uid) throw new Error('Faltan las variables de la cuenta temporal.');
  return { email, password, uid };
}

export function requireWriteApproval(): void {
  if (process.env.EVA3_ACCOUNT_ISOLATED !== 'verified' ||
      process.env.EVA3_WRITE_APPROVAL !== 'approved') {
    throw new Error('Suite bloqueada hasta verificar el aislamiento y obtener autorización explícita.');
  }
  credentials();
}
