import { strict as assert } from 'node:assert';
import { browser } from '@wdio/globals';
import { enterWebview, visible } from '../ui.js';
import { artifacts } from '../config.js';
import { checkpoint, safeViews } from '../capture.js';
import { verifyVirtualCamera } from '../peripherals.js';

describe('Comprobación EVA3 de solo lectura', () => {
  it('Abre el APK, verifica NATIVE_APP y consulta Ionic en WEBVIEW', async () => {
    assert.equal(await browser.getAppiumContext(), 'NATIVE_APP');
    verifyVirtualCamera();
    await enterWebview();
    assert.equal(await browser.execute(() => !!document.querySelector('ion-app')), true);
    const title = await visible('#login-title');
    assert.equal(await title.getText(), 'Bienvenida');
    assert.equal(await checkpoint(artifacts, 'smoke-encabezado', 'ok', [safeViews[0]]), true,
      'No se obtuvo el recorte real del encabezado.');
    const passwordField = 'ion-input input[autocomplete="current-password"]';
    await visible(passwordField);
    assert.equal(await checkpoint(artifacts, 'smoke-bloqueo-formulario', 'ok', [
      { selector: passwordField, text: [''] },
    ]), false, 'Un campo de credenciales debe quedar fuera de las capturas.');
    if (process.env.EVA3_CAPTURE_FAILURE_PROBE === '1') {
      assert.fail('Fallo controlado para comprobar la evidencia visual.');
    }
  });
});
