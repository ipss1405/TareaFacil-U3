import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { activateIonicControl } from './ionic-controls.ts';
import { cardInfo, taskCard } from './task-card.ts';

const id = 'd3553605-1e58-4d61-8dc2-3c2b37e8c96a';
const title = `EVA3-APPIUM-03-${id}`;
const app = 'cl.ipss.tareafacil';
const serial = 'emulator-5554';
const sdk = process.env.ANDROID_HOME || join(process.env.LOCALAPPDATA, 'Android', 'Sdk');
const adbDir = join(sdk, 'platform-tools');
const adb = (...args) => execFileSync(join(adbDir, 'adb.exe'), args, { encoding: 'utf8', timeout: 20_000 }).trim();
const shell = (...args) => adb('-s', serial, 'shell', ...args);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const evidence = fileURLToPath(new URL(`../evidencias-appium/android-15/ejecuciones/${id}/sonda-${randomUUID()}/`, import.meta.url));
const sha = value => createHash('sha256').update(value).digest('hex');
const inventory = JSON.parse(readFileSync(new URL(`./.private/reanudacion-${id}.json`, import.meta.url), 'utf8'));
const driver = process.argv[2];
const report = { mode: 'offline-read-only', startedAt: new Date().toISOString(), steps: [], captures: [] };
const url = 'http://127.0.0.1:9515';
let session;
let server;
let radio;
let launched = false;
let before;
let stage = 'preflight';
const step = (id, detail = {}) => report.steps.push({ id, ...detail });

function snapshot() {
  const xml = shell('run-as', app, 'cat', 'shared_prefs/CapacitorStorage.xml');
  const pref = key => (xml.match(new RegExp(`<string name="${key}">([\\s\\S]*?)</string>`))?.[1] ?? '')
    .replace(/&(?:quot|apos|amp|lt|gt);/g, e => ({ '&quot;': '"', '&apos;': "'", '&amp;': '&', '&lt;': '<', '&gt;': '>' })[e]);
  const tasks = JSON.parse(pref('tareafacil_tasks'));
  const uid = pref('tareafacil_current_user_id');
  const user = JSON.parse(pref('tareafacil_users')).find(u => u.id === uid);
  assert.ok(user?.remoteUserId && sha(user.remoteUserId) === inventory.uidHash);
  assert.ok(tasks.every(task => task.syncStatus === 'synced'));
  const owned = tasks.filter(task => task.userId === uid);
  assert.equal(owned.length, 1);
  assert.equal(owned[0].title, title);
  assert.equal(owned[0].remoteId, inventory.creationRecovery.remoteId);
  assert.equal(owned[0].remoteRevision, inventory.rows[0].revision);
  assert.ok(!owned[0].deletedAt);
  return { hash: sha(JSON.stringify(tasks)), count: tasks.length, fixtureLocalId: owned[0].id };
}

async function command(path, method = 'GET', body) {
  const response = await fetch(url + path, {
    method, signal: AbortSignal.timeout(25000),
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const { value } = await response.json();
  if (!response.ok || value?.error) {
    const error = new Error(value?.error || 'webdriver-http-error');
    error.operation = path.replace(/\/session\/[^/]+/g, '/session/{id}')
      .replace(/\/element\/[^/]+\//g, '/element/{id}/');
    error.detail = value?.message?.match(/(Cannot read properties of (?:null|undefined) \(reading '[\w]+'\)|\b\w+ is not a function|element not interactable|move target out of bounds|stale element reference|element click intercepted)/i)?.[0];
    throw error;
  }
  return value;
}
const wd = (path, method, body) => command(`/session/${session}${path}`, method, body);
const js = (script, ...args) => wd('/execute/sync', 'POST', { script, args });
const elementKey = 'element-6066-11e4-a52e-4f735466cecf';

async function until(probe, timeout = 12000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { const value = await probe(); if (value) return value; } catch { /* Allow the page to settle. */ }
    await delay(250);
  }
  throw new Error('timeout');
}

async function element(selector) {
  return until(async () => {
    return js(`
      const selector=arguments[0];
      const nodes=[];
      if(selector.startsWith('//')){
        const result=document.evaluate(selector,document,null,XPathResult.ORDERED_NODE_SNAPSHOT_TYPE,null);
        for(let i=0;i<result.snapshotLength;i++)nodes.push(result.snapshotItem(i));
      }else nodes.push(...document.querySelectorAll(selector));
      return nodes.find(e=>e.getClientRects().length&&!e.closest('.ion-page-hidden,[aria-hidden=true]')&&getComputedStyle(e).visibility==='visible')||null;
    `, selector);
  });
}
async function click(selector) {
  const host = await element(selector);
  await until(() => js(`return (${activateIonicControl})(arguments[0]);`, host));
}
const route = path => until(() => js('return location.pathname===arguments[0];', path));
const text = async node => (await wd(`/element/${node[elementKey]}/text`)).trim();

async function capture(name, selector, allowed) {
  const node = await element(selector);
  assert.equal(await text(node), allowed);
  const png = await wd(`/element/${node[elementKey]}/screenshot`);
  writeFileSync(join(evidence, name + '.png'), Buffer.from(png, 'base64'), { flag: 'wx' });
  report.captures.push(name + '.png');
}

mkdirSync(evidence, { recursive: true });
try {
  assert.equal(adb('devices').split(/\r?\n/).slice(1).filter(Boolean).join('').trim().replace(/\s+/g, ' '), serial + ' device');
  assert.equal(shell('getprop', 'ro.boot.qemu.avd_name'), 'Pixel_7');
  before = snapshot();
  assert.ok(driver);
  try { await command('/status'); throw new Error('occupied'); }
  catch (error) { if (error.message === 'occupied') throw error; }
  radio = {
    airplane: shell('cmd', 'connectivity', 'airplane-mode'),
    wifi: shell('settings', 'get', 'global', 'wifi_on'),
    data: shell('settings', 'get', 'global', 'mobile_data'),
  };
  shell('cmd', 'connectivity', 'airplane-mode', 'enable');
  shell('svc', 'wifi', 'disable');
  shell('svc', 'data', 'disable');
  await until(() => /Active default network:\s*none/.test(shell('dumpsys', 'connectivity')));
  step('no-default-network');
  stage = 'chromedriver';
  launched = true;
  shell('am', 'start', '-W', '-n', app + '/.MainActivity');
  server = spawn(driver, ['--port=9515'], {
    windowsHide: true, stdio: 'ignore', env: { ...process.env, PATH: adbDir + ';' + process.env.PATH },
  });
  server.on('error', () => {});
  await until(async () => (await command('/status')).ready);
  const created = await command('/session', 'POST', { capabilities: { alwaysMatch: {
    browserName: 'chrome',
    'goog:chromeOptions': {
      androidPackage: app, androidActivity: '.MainActivity',
      androidDeviceSerial: serial, androidUseRunningApp: true,
    },
  } } });
  session = created.sessionId;
  assert.ok(session);
  step('chromedriver-connected');
  stage = 'navigation-list';
  if (!await js('return location.pathname === "/home";')) {
    await click('app-home ion-button[routerlink="/home"]');
  }
  await route('/home');
  await capture('01-lista', '#list-heading', 'Mis tareas');
  step('list-visible');

  stage = 'search-input';
  step('searchbar-shape', await js(`
    const s=document.querySelector('app-tasks:not(.ion-page-hidden) ion-searchbar');
    return {host:!!s,lightInput:!!s?.querySelector('input'),shadowInput:!!s?.shadowRoot?.querySelector('input')};
  `));
  const inspectCard = () => js(`
    const page=document.querySelector('app-tasks:not(.ion-page-hidden)');
    const cards=[...(page?.querySelectorAll('.task-card')??[])];
    const card=cards.find(c=>c.querySelector('h3')?.innerText.trim()===arguments[0]);
    const edit=card?.querySelector('.edit-button');
    return {cards:cards.length, exactTitle:!!card, editElement:!!edit,
      editLabelMatches:edit?.getAttribute('aria-label')==='Editar tarea: '+arguments[0],
      innerEditLabelMatches:edit?.shadowRoot?.querySelector('button,a')?.getAttribute('aria-label')==='Editar tarea: '+arguments[0],
      noMatches:!!page?.querySelector('.empty-state'), hostValueMatches:page?.querySelector('ion-searchbar')?.value===arguments[0]};
  `, title);
  step('card-before-search', await inspectCard());
  const input = await element('app-tasks ion-searchbar input');
  stage = 'search-type';
  await wd(`/element/${input[elementKey]}/clear`, 'POST', {});
  await wd(`/element/${input[elementKey]}/value`, 'POST', { text: title });
  step('search-value', await js('return {matches:arguments[0].value===arguments[1],length:arguments[0].value.length};', input, title));
  stage = 'search-readback';
  await until(() => js('return arguments[0].value === arguments[1];', input, title));
  await js('arguments[0].blur();', input);
  stage = 'search-card';
  step('card-after-search', await inspectCard());
  const card = taskCard(title);
  await capture('02-titulo', card + cardInfo + '/h3', title);
  await capture('03-descripcion', card + cardInfo + '/p[not(@class)]', 'Tarea sintética de la evaluación EVA3');
  step('search-and-card-confirmed');
  stage = 'edit-preview';
  await click(`${card}//ion-button[contains(concat(' ',normalize-space(@class),' '),' edit-button ')]`);
  await route(`/task-form/${before.fixtureLocalId}`);
  await element('.form-actions .save-button');
  await element('button.photo-camera');
  await element('button.location-resource');
  await capture('04-edicion-sin-guardar', '#form-heading', 'Editar tarea');
  await click('app-task-form:not(.ion-page-hidden) ion-back-button');
  await route('/home');
  step('edit-navigation-and-resource-controls');
  stage = 'delete-cancel';
  await click(`${card}//ion-button[contains(concat(' ',normalize-space(@class),' '),' delete-button ')]`);
  await capture('05-confirmacion', 'ion-alert.task-delete-alert .alert-sub-title', title);
  await element('ion-alert.task-delete-alert .confirm-delete');
  await click('ion-alert.task-delete-alert .cancel-delete');
  await until(() => js('return !document.querySelector("ion-alert.task-delete-alert");'));
  await element(card);
  step('delete-cancel-kept-fixture');
  stage = 'creation-controls';
  await click('app-tasks ion-button[routerlink="/task-form"]');
  await route('/task-form');
  await element('.information-section ion-input[required] input');
  await element('.form-actions .primary-button');
  await capture('06-formulario-nuevo-sin-enviar', '#form-heading', 'Agregar nueva tarea');
  // The read-only probe never activates the submit button, including on invalid input.
  await click('app-task-form:not(.ion-page-hidden) ion-back-button');
  await route('/home');
  step('create-controls-and-back-without-submit');
  stage = 'completed';
} catch (error) {
  report.error = { stage, category: error.code === 'ERR_ASSERTION' ? 'assertion' : error.message,
    operation: error.operation, detail: error.detail };
  process.exitCode = 1;
} finally {
  if (session) await wd('', 'DELETE').catch(() => {});
  server?.kill();
  if (launched) shell('am', 'force-stop', app);
  if (radio) {
    if (radio.airplane === 'disabled') shell('cmd', 'connectivity', 'airplane-mode', 'disable');
    if (radio.wifi === '1') shell('svc', 'wifi', 'enable');
    if (radio.data === '1') shell('svc', 'data', 'enable');
  }
  if (before) {
    try { const after = snapshot(); report.inventory = { before: before.count, after: after.count, unchanged: before.hash === after.hash }; }
    catch { report.inventory = { unchanged: false }; }
    if (!report.inventory.unchanged) process.exitCode = 1;
  }
  report.finishedAt = new Date().toISOString();
  writeFileSync(join(evidence, 'results.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ folder: evidence, stage, steps: report.steps.map(s => s.id),
    error: report.error, inventory: report.inventory, captures: report.captures }));
}
