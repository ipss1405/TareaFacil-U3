import { mkdirSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { androidVersion, appId, caseScope, remainingCases, requireWriteApproval, serial, verifyDevice } from './environment.js';
import { checkpoint, readCaptures, safeViews } from './capture.js';
import { verifyBeforeLaunch } from './isolation.js';

const inheritedRun = process.env.EVA3_REPORT_RUN ?? '';
const run = /^[a-f0-9-]{36}$/.test(inheritedRun) ? inheritedRun : randomUUID();
export const artifacts = fileURLToPath(new URL(`../evidencias-appium/android-${androidVersion()}/ejecuciones/${run}/`, import.meta.url));

export function makeConfig(smoke: boolean): WebdriverIO.Config {
  const mode = smoke ? 'smoke' : 'e2e';
  const scope = smoke ? 'all' : caseScope();
  const failureProbe = smoke && process.env.EVA3_CAPTURE_FAILURE_PROBE === '1';
  // The worker inherits a single report directory from the launcher.
  process.env.EVA3_REPORT_RUN = run;
  let ownsReportDirectory = false;
  const results: Array<{ id: string; test: string; passed: boolean; durationMs: number; errorCode: string | null }> = [];
  return {
    runner: 'local',
    hostname: '127.0.0.1',
    port: 4723,
    path: '/',
    specs: [smoke ? './specs/smoke.e2e.ts' : './specs/eva3.e2e.ts'],
    maxInstances: 1,
    capabilities: [{
      platformName: 'Android',
      'appium:automationName': 'UiAutomator2',
      'appium:udid': serial,
      'appium:appPackage': appId,
      'appium:appActivity': '.MainActivity',
      'appium:noReset': true,
      'appium:forceAppLaunch': true,
      'appium:shouldTerminateApp': true,
      'appium:ensureWebviewsHavePages': true,
    }],
    logLevel: 'silent',
    waitforTimeout: 15_000,
    connectionRetryCount: 0,
    connectionRetryTimeout: 120_000,
    framework: 'mocha',
    mochaOpts: {
      ui: 'bdd', timeout: 120_000, bail: !smoke,
      ...(process.env.EVA3_CASE_IDS ? { grep: `(?:${process.env.EVA3_CASE_IDS.split(',').join('|')})\\b` } : scope === 'EVA3-02' ? { grep: 'EVA3-02\\b' } :
        scope === 'remaining' ? { grep: `(?:${remainingCases().join('|')})\\b` } : {}),
    },
    onPrepare() {
      if (!smoke) requireWriteApproval();
      const device = verifyDevice(smoke);
      if (!smoke) verifyBeforeLaunch();
      mkdirSync(dirname(artifacts), { recursive: true });
      mkdirSync(artifacts);
      ownsReportDirectory = true;
      writeFileSync(resolve(artifacts, 'entorno.json'), JSON.stringify({
        ...device, mode, scope, run, failureProbe, timestamp: new Date().toISOString(), node: process.version,
        wdio: '10.1.0', appium: '4.0.2', uiautomator2: '10.3.0',
        command: smoke ? 'npm.cmd run smoke' : 'npm.cmd test',
      }, null, 2), { flag: 'wx' });
    },
    afterHook(_hook, _context, result) {
      if (result.error) writeFileSync(resolve(artifacts, 'error-preparacion.json'), JSON.stringify({
        errorType: result.error.name,
        unsupportedCommand: /unknown.*command|not.*implemented|unknown.*method/i.test(result.error.message),
        timeout: /timeout|timed out/i.test(result.error.message),
        virtualCamera: /AVD.*cam|AVD.*c?mara|AVD.*c.mara/i.test(result.error.message),
        location: /posici.n|location|geolocation/i.test(result.error.message),
      }, null, 2));
    },
    async afterTest(test, _context, result) {
      const id = test.title.match(/^EVA3-(?:0[1-6]|CAM|GPS)\b/)?.[0] ?? 'smoke';
      await checkpoint(artifacts, `${id}-final`, result.passed ? 'ok' : 'failed', safeViews);
      const intentionalFailure = failureProbe &&
        result.error?.message === 'Fallo controlado para comprobar la evidencia visual.';
      const loginDiagnostic = result.error?.message.match(
        /^(eva3-login-(?:formulario-no-disponible|campos-no-confirmados|envio-no-confirmado|cierre-no-confirmado|reapertura-fallida|sin-respuesta|credencial-invalida-aceptada|limite-intentos|conexion-firebase|mensaje-inesperado))$/,
      )?.[1];
      const syncDiagnostic = result.error?.message.match(
        /^(eva3-sync-(?:sin-confirmacion|sesion-remota-no-confirmada|sin-conexion|error|conflicto|inventario-distinto))$/,
      )?.[1];
      const taskDiagnostic = result.error?.message.match(
        /^(eva3-tarea-(?:lista-no-visible|busqueda-no-confirmada|tarjeta-no-confirmada|guardado-no-confirmado|recuperacion-no-confirmada))$/,
      )?.[1];
      results.push({ id, test: test.title, passed: result.passed, durationMs: result.duration,
        errorCode: result.passed ? null : intentionalFailure ? 'fallo-controlado' :
          loginDiagnostic ?? syncDiagnostic ?? taskDiagnostic ?? (id === 'EVA3-CAM' ? 'flujo-camara-no-confirmado' :
            id === 'EVA3-GPS' ? 'flujo-gps-no-confirmado' : 'verificacion-fallida') });
      writeFileSync(resolve(artifacts, 'results.json'), JSON.stringify({
        mode, results, captures: readCaptures(artifacts),
      }, null, 2));
    },
    onComplete(exitCode) {
      if (ownsReportDirectory) {
        writeFileSync(resolve(artifacts, 'summary.json'), JSON.stringify({ mode, exitCode }, null, 2), { flag: 'wx' });
      }
    },
  };
}
