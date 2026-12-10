import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { browser } from '@wdio/globals';
import { appId, caseScope, credentials, requireWriteApproval } from '../environment.js';
import { click, clickElement, enterWebview, type, visible, waitRoute } from '../ui.js';
import { artifacts } from '../config.js';
import { checkpoint, type CaptureTarget } from '../capture.js';
import { activeTasks, hasAuthorizedSession, lastSync, verifiedBaseline, verifySyncedInventory, writeFinalInventory } from '../isolation.js';
import { captureCamera, readPosition, setPosition, verifyVirtualCamera, type Position } from '../peripherals.js';
import { cardInfo, taskCard } from '../task-card.js';

const evidence = (id: string, selector: string, ...text: string[]) =>
  checkpoint(artifacts, id, 'ok', [{ selector, text }]);
const emptyState: CaptureTarget = {
  selector: '.empty-state h3',
  text: ['No tienes tareas registradas', 'No hay tareas que coincidan'],
};

const taskForm = 'app-task-form:not(.ion-page-hidden)';
const listBack = 'app-tasks:not(.ion-page-hidden) ion-button[routerlink="/summary"]';
const formBack = `${taskForm} ion-back-button`;
const titleField = `${taskForm} ion-input[placeholder="Ingrese el título"] input`;
const loginHeading = 'app-login #login-title';
const loginEmail = 'app-login ion-input[type="email"] input';
const loginPassword = 'app-login ion-input input[autocomplete="current-password"]';
const loginButton = 'app-login .login-button';
const rejectionMessage = 'Correo o contraseña incorrectos.';
const descriptionField = `${taskForm} ion-input[placeholder="Ingrese la descripción"] input`;
const createButton = `${taskForm} .form-actions .primary-button`;
const searchField = 'app-tasks:not(.ion-page-hidden) ion-searchbar input';
const description = 'Tarea sintética de la evaluación EVA3';
const runId = process.env.EVA3_REPORT_RUN ?? randomUUID();
let isolationChecked = false;
let completed = false;
let initialPosition: Position | undefined;
let baseline: ReturnType<typeof verifiedBaseline>;
const ownIds = new Set<string>();
const gpsPoint = { latitude: 0.123456, longitude: -140.654321, altitude: 0 };
const defaultPoint = { latitude: 0.234567, longitude: -141.345678, altitude: 0 };

function titleFor(caseId: string): string {
  return `EVA3-APPIUM-${caseId}-${runId}`;
}

async function taskEvidence(id: string, title: string, expectedDescription = description): Promise<void> {
  const info = taskCard(title) + cardInfo;
  await evidence(`${id}-titulo`, `${info}/h3`, title);
  await evidence(`${id}-descripcion`, `${info}/p[not(@class)]`, expectedDescription);
}

async function submitLogin(email: string, password: string): Promise<void> {
  try {
    await visible(loginHeading);
  } catch {
    throw new Error('eva3-login-formulario-no-disponible');
  }
  try {
    await type(loginEmail, email);
    await type(loginPassword, password);
    await browser.waitUntil(async () => {
      const emailField = await browser.$(loginEmail);
      const passwordField = await browser.$(loginPassword);
      return browser.execute((e: HTMLInputElement, p: HTMLInputElement, expectedEmail, expectedPassword) =>
        e.value === expectedEmail && p.value === expectedPassword,
      emailField as unknown as HTMLInputElement, passwordField as unknown as HTMLInputElement, email, password);
    }, { timeout: 4000 });
  } catch {
    throw new Error('eva3-login-campos-no-confirmados');
  }
  try { await click(loginButton); } catch { throw new Error('eva3-login-envio-no-confirmado'); }
}

async function login(): Promise<void> {
  if (process.env.EVA3_EXISTING_SESSION === '1') {
    throw new Error('Se requiere sesion Appium existente; no se enviaran credenciales ficticias.');
  }
  const { email, password } = credentials();
  await submitLogin(email, password);
  await visible('ion-button.logout-button');
  await browser.waitUntil(() => {
    try { activeTasks(); return true; } catch { return false; }
  }, { timeoutMsg: 'No se confirmó el UID de la sesión de Appium.' });
}

async function openTaskList(): Promise<void> {
  await click('app-home:not(.ion-page-hidden) ion-button[routerlink="/home"]');
  await waitRoute('/home');
  await visible('#list-heading');
}

async function logout(): Promise<void> {
  if (await browser.$('#list-heading').isDisplayed()) {
    await click(listBack);
  }
  await click('ion-button.logout-button');
  await visible(loginHeading);
  await browser.waitUntil(async () => !(await browser.$('ion-button.logout-button').isDisplayed()),
    { timeoutMsg: 'eva3-login-cierre-no-confirmado' });
}

async function verifyInventory(): Promise<void> {
  if (isolationChecked) return;
  requireWriteApproval();
  if (!hasAuthorizedSession()) await login();
  if (await browser.$('#list-heading').isDisplayed()) {
    await click(listBack);
  }
  activeTasks();
  const button = await visible('ion-button.sync-button');
  await button.waitForEnabled({ timeout: 20000, timeoutMsg: 'eva3-sync-sin-confirmacion' });
  const previous = lastSync();
  await clickElement(button);
  const status = await visible('.sync-panel [role="status"] > span');
  let failure: string | undefined;
  await browser.waitUntil(async () => {
    const label = (await status.getText()).trim();
    failure = ({
      'Inicia sesión para sincronizar': 'eva3-sync-sesion-remota-no-confirmada',
      'Sin conexión': 'eva3-sync-sin-conexion',
      'Error': 'eva3-sync-error',
      'Conflicto': 'eva3-sync-conflicto',
    } as Record<string, string>)[label];
    return !!failure || (label === 'Sincronizado' && lastSync() !== previous);
  }, { timeout: 45_000, timeoutMsg: 'eva3-sync-sin-confirmacion' });
  if (failure) throw new Error(failure);
  try { verifySyncedInventory(baseline); }
  catch { throw new Error('eva3-sync-inventario-distinto'); }
  await openTaskList();
  isolationChecked = true;
}

async function openForm(): Promise<void> {
  await click('app-tasks:not(.ion-page-hidden) ion-button[routerlink="/task-form"]');
  await waitRoute('/task-form');
  await visible('#form-heading');
}

async function backFromForm(): Promise<void> {
  await click(formBack);
  await waitRoute('/home');
}

async function search(title: string): Promise<void> {
  try {
    await waitRoute('/home');
    await visible('#list-heading');
  } catch { throw new Error('eva3-tarea-lista-no-visible'); }
  try { await type(searchField, title); }
  catch { throw new Error('eva3-tarea-busqueda-no-confirmada'); }
}

async function assertTask(title: string, expectedDescription = description): Promise<void> {
  try {
    const selector = taskCard(title);
    const card = await visible(selector);
    assert.equal((await card.$('.task-info > h3').getText()).trim(), title);
    assert.equal((await card.$('.task-info > p:not([class])').getText()).trim(), expectedDescription);
    assert.equal((await browser.$$(selector)).length, 1);
  } catch { throw new Error('eva3-tarea-tarjeta-no-confirmada'); }
}

async function assertAbsent(title: string): Promise<void> {
  await search(title);
  const empty = await visible('.empty-state h3');
  assert.match(await empty.getText(), /No tienes tareas registradas|No hay tareas que coincidan/);
  assert.equal(await browser.$(taskCard(title)).isDisplayed(), false);
}

async function createTask(title: string): Promise<void> {
  await verifyInventory();
  assert.ok(isolationChecked, 'La cuenta temporal debe verificarse antes de crear tareas.');
  assert.equal(activeTasks().some(task => task.title === title), false);
  await assertAbsent(title);
  await openForm();
  await type(titleField, title);
  await type(descriptionField, description);
  await click(createButton);
  await browser.waitUntil(async () => (await browser.$('#list-heading').isDisplayed()) ||
    (await browser.$('[aria-label="No se pudo registrar la ubicación"]').isDisplayed()),
  { timeout: 45_000, timeoutMsg: 'No se completó la creación ni apareció la opción sin ubicación.' });
  if (await browser.$('[aria-label="No se pudo registrar la ubicación"]').isDisplayed()) {
    await click('ion-button=Continuar sin ubicación');
  }
  await browser.waitUntil(() => {
    const fixture = activeTasks().find(task => !task.deletedAt && task.title === title);
    if (!fixture?.remoteId || baseline.rows.some(row => row.id === fixture.remoteId)) return false;
    ownIds.add(fixture.remoteId);
    if (title.startsWith('EVA3-APPIUM-03-')) {
      baseline.creationRecovery = { title, remoteId: fixture.remoteId };
    }
    return true;
  }, { timeout: 12000, timeoutMsg: 'eva3-tarea-guardado-no-confirmado' });
  await search(title);
  await assertTask(title);
}

function ownTask(title: string) {
  assert.ok(title.includes(runId));
  const fixtures = activeTasks().filter(task => !task.deletedAt && task.title === title && ownIds.has(task.remoteId));
  assert.equal(fixtures.length, 1, 'La acción exige una tarea creada y registrada en esta corrida.');
  return fixtures[0];
}

async function editOwnTask(title: string): Promise<void> {
  const task = ownTask(title);
  await clickElement(await (await visible(taskCard(title))).$('ion-button.edit-button'));
  await waitRoute(`/task-form/${task.id}`);
  await visible(`${taskForm} .form-actions .save-button`);
}

async function checkCoordinates(point: Position): Promise<void> {
  await browser.waitUntil(async () => {
    const fields = await browser.$$(`${taskForm} .location-coordinates .resource-detail`);
    if (fields.length < 2) return false;
    const lat = (await fields[0].getText()).match(/^Latitud:\s*(-?\d+\.\d+)$/)?.[1];
    const lng = (await fields[1].getText()).match(/^Longitud:\s*(-?\d+\.\d+)$/)?.[1];
    return lat !== undefined && lng !== undefined && Math.abs(Number(lat) - point.latitude) <= 0.00005 &&
      Math.abs(Number(lng) - point.longitude) <= 0.00005;
  }, { timeoutMsg: 'La ubicación mostrada no coincide con el punto de simulación.' });
}

async function reopenApp(): Promise<void> {
  await browser.switchAppiumContext('NATIVE_APP');
  await browser.terminateApp(appId);
  await browser.activateApp(appId);
  await enterWebview();
}

async function restartApp(): Promise<void> {
  await reopenApp();
  if (await browser.$('#list-heading').isDisplayed()) return;
  await openTaskList();
}

describe('EVA3 · TareaFácil', () => {
  before(async () => {
    const phase = (stage: string) => writeFileSync(join(artifacts, 'preparacion.json'), JSON.stringify({ stage, timestamp: new Date().toISOString() }));
    phase('autorizacion');
    requireWriteApproval();
    baseline = verifiedBaseline();
    if (caseScope() !== 'EVA3-02') {
      phase('configuracion-perifericos');
      verifyVirtualCamera();
      phase('leer-posicion');
      initialPosition = await readPosition();
      phase('establecer-posicion');
      await setPosition(defaultPoint);
    }
    phase('abrir-webview');
    await enterWebview();
    phase('comprobar-sesion');
    if (caseScope() !== 'remaining' || !hasAuthorizedSession()) await visible('#login-title');
    phase('preparado');
  });

  afterEach(function () {
    const selected = process.env.EVA3_CASE_IDS?.split(',');
    const id = this.currentTest?.title.match(/^EVA3-(?:0[1-6]|CAM|GPS)\b/)?.[0];
    if (selected?.length && id === selected[selected.length - 1] && this.currentTest?.state === 'passed') completed = true;
  });

  after(async () => {
    try {
      if (completed) {
        await click(listBack);
        await click('ion-button.sync-button');
        await browser.waitUntil(async () => {
          const panel = await visible('.sync-panel');
          return (await panel.getText()).includes('Sincronizado') &&
            activeTasks().every(task => task.syncStatus === 'synced');
        }, { timeout: 50_000, timeoutMsg: 'No se confirmó el inventario final sincronizado.' });
        writeFinalInventory(artifacts, runId, baseline, ownIds);
        if (process.env.EVA3_EXISTING_SESSION !== '1') await logout();
      } else if (isolationChecked) {
        // Preserve only inventories proven complete and synchronized; uncertain states require review.
        try { writeFinalInventory(artifacts, runId, baseline, ownIds, true); } catch { /* Resume stays gated. */ }
      }
    } finally {
      if (initialPosition) {
        await browser.switchAppiumContext('NATIVE_APP');
        await setPosition(initialPosition);
      }
    }
  });

  it('EVA3-01 · Inicia y cierra sesión', async () => {
    await login();
    await visible('#welcome-heading');
    await evidence('EVA3-01-acceso', '#app-heading', 'TareaFácil 3');
    await logout();
    await evidence('EVA3-01-cierre', '#login-title', 'Bienvenida');
  });

  it('EVA3-02 · Rechaza credenciales incorrectas', async () => {
    try { await reopenApp(); } catch { throw new Error('eva3-login-reapertura-fallida'); }
    await submitLogin(credentials().email, `incorrecta-${randomUUID()}`);
    let message = '';
    let authenticated = false;
    await browser.waitUntil(async () => {
      authenticated = await browser.$('ion-button.logout-button').isDisplayed();
      const status = await browser.$('app-login .login-message');
      if (await status.isDisplayed()) message = (await status.getText()).trim();
      return authenticated || !!message;
    }, { timeout: 25000, timeoutMsg: 'eva3-login-sin-respuesta' });
    if (authenticated) throw new Error('eva3-login-credencial-invalida-aceptada');
    if (message !== rejectionMessage) {
      const code = /demasiados intentos/i.test(message) ? 'limite-intentos'
        : /No se pudo conectar/i.test(message) ? 'conexion-firebase'
        : 'mensaje-inesperado';
      throw new Error(`eva3-login-${code}`);
    }
    await visible(loginHeading);
    await evidence('EVA3-02-rechazo', 'app-login .login-message', rejectionMessage);
  });

  it('EVA3-03 · Crea una tarea y confirma su persistencia al reabrir la app', async () => {
    const recovery = baseline.creationRecovery;
    const title = recovery?.title ?? titleFor('03');
    if (recovery) {
      await verifyInventory();
      const matches = activeTasks().filter(task =>
        !task.deletedAt && task.remoteId === recovery.remoteId && task.title === title);
      if (matches.length !== 1) throw new Error('eva3-tarea-recuperacion-no-confirmada');
      await search(title);
      await assertTask(title);
    } else {
      await createTask(title);
    }
    await taskEvidence('EVA3-03-creada', title);
    await restartApp();
    await search(title);
    await assertTask(title);
    await taskEvidence('EVA3-03-persistencia', title);
    delete baseline.creationRecovery;
  });

  it('EVA3-04 · Edita una tarea creada por este caso', async () => {
    const title = titleFor('04');
    const edited = `${title}-editada`;
    const updatedDescription = 'Descripción actualizada por EVA3';
    await createTask(title);
    await assertAbsent(edited);
    await search(title);
    await taskEvidence('EVA3-04-antes', title);
    await editOwnTask(title);
    await type(titleField, edited);
    await type(descriptionField, updatedDescription);
    await click('.form-actions .save-button');
    await search(edited);
    await assertTask(edited, updatedDescription);
    ownTask(edited);
    await taskEvidence('EVA3-04-despues', edited, updatedDescription);
    // Search is substring-based: the edited title still contains the original title.
    await search(title);
    assert.equal(await browser.$(taskCard(title)).isDisplayed(), false);
  });

  it('EVA3-05 · Valida título y descripción obligatorios por separado', async () => {
    await verifyInventory();
    activeTasks();
    const title = titleFor('05');
    await assertAbsent(title);
    await openForm();
    assert.equal(await (await visible(titleField)).getValue(), '');
    await type(descriptionField, description);
    await click(createButton);
    assert.match(await (await visible('.validation-message.is-visible')).getText(), /título/i);
    await evidence('EVA3-05-titulo', '.validation-message.is-visible > p', 'Completa el título antes de guardar.');
    // Discard the first component instance so its Angular form model cannot carry over.
    await restartApp();
    await openForm();
    const descriptionInput = await visible(descriptionField);
    assert.equal(await descriptionInput.getValue(), '');
    await type(titleField, title);
    await click(createButton);
    assert.match(await (await visible('.validation-message.is-visible')).getText(), /descripción/i);
    await evidence('EVA3-05-descripcion', '.validation-message.is-visible > p', 'Completa la descripción antes de guardar.');
    await backFromForm();
    await assertAbsent(title);
    await checkpoint(artifacts, 'EVA3-05-sin-tarea', 'ok', [emptyState]);
  });

  it('EVA3-06 · Cancela y luego confirma la eliminación de su propia tarea', async () => {
    const title = titleFor('06');
    await createTask(title);
    for (const decision of ['cancel-delete', 'confirm-delete']) {
      const current = ownTask(title);
      await clickElement(await (await visible(taskCard(title))).$('ion-button.delete-button'));
      const dialog = await visible('ion-alert.task-delete-alert');
      assert.equal((await dialog.$('.alert-sub-title').getText()).trim(), title);
      if (decision === 'cancel-delete') {
        await evidence('EVA3-06-dialogo', 'ion-alert.task-delete-alert .alert-title', '¿Eliminar tarea?');
        await evidence('EVA3-06-tarea-en-dialogo', 'ion-alert.task-delete-alert .alert-sub-title', title);
      }
      await evidence(`EVA3-06-${decision}`, `ion-alert.task-delete-alert .${decision}`,
        decision === 'cancel-delete' ? 'Cancelar' : 'Eliminar');
      assert.equal(ownTask(title).remoteId, current.remoteId);
      await click(`ion-alert.task-delete-alert .${decision}`);
      await dialog.waitForDisplayed({ reverse: true });
      if (decision === 'cancel-delete') {
        await assertTask(title);
        await taskEvidence('EVA3-06-cancelacion', title);
      }
    }
    await assertAbsent(title);
    await restartApp();
    await assertAbsent(title);
    await checkpoint(artifacts, 'EVA3-06-eliminacion', 'ok', [emptyState]);
  });

  it('EVA3-CAM · Captura una escena virtual y conserva la fotografía al reabrir', async () => {
    const title = titleFor('CAM');
    await createTask(title);
    await editOwnTask(title);
    await click('button[aria-label="Tomar foto"]');
    await captureCamera();
    const thumbnail = await visible('.photo-preview img.resource-thumbnail');
    await browser.waitUntil(() => browser.execute((img: HTMLImageElement) =>
      img.complete && img.naturalWidth > 0, thumbnail as unknown as HTMLImageElement),
    { timeoutMsg: 'La vista previa de la toma virtual no cargó.' });
    await evidence('EVA3-CAM-captura', '#camera-feedback', 'Fotografía guardada correctamente.');
    ownTask(title);
    await click('.form-actions .save-button');
    await search(title);
    const stored = ownTask(title).photoPath;
    assert.ok(stored?.startsWith('task-photos/'), 'La foto debe quedar guardada localmente.');
    await restartApp();
    await search(title);
    assert.equal(ownTask(title).photoPath, stored);
    await editOwnTask(title);
    const persisted = await visible('.photo-preview img.resource-thumbnail');
    await browser.waitUntil(() => browser.execute((img: HTMLImageElement) =>
      img.complete && img.naturalWidth > 0, persisted as unknown as HTMLImageElement),
    { timeoutMsg: 'La miniatura persistida no cargó.' });
    await evidence('EVA3-CAM-persistencia', 'button.photo-camera .resource-state', 'Registrada');
    await backFromForm();
    await visible('#list-heading');
  });

  it('EVA3-GPS · Guarda y recupera coordenadas simuladas', async () => {
    const title = titleFor('GPS');
    await createTask(title);
    await editOwnTask(title);
    await browser.switchAppiumContext('NATIVE_APP');
    await setPosition(gpsPoint);
    await enterWebview();
    await click('button.location-resource');
    await checkCoordinates(gpsPoint);
    await evidence('EVA3-GPS-ubicacion', '#location-feedback', 'Ubicación obtenida correctamente.');
    ownTask(title);
    await click('.form-actions .save-button');
    await search(title);
    await restartApp();
    await search(title);
    await editOwnTask(title);
    await checkCoordinates(gpsPoint);
    await evidence('EVA3-GPS-latitud-persistida', '.location-coordinates .resource-detail',
      `Latitud: ${gpsPoint.latitude.toFixed(6)}`);
    await evidence('EVA3-GPS-longitud-persistida', '.location-coordinates .resource-detail',
      `Longitud: ${gpsPoint.longitude.toFixed(6)}`);
    await backFromForm();
    await visible('#list-heading');
    completed = true;
  });
});
