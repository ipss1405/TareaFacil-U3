import { strict as assert } from 'node:assert';
import { browser } from '@wdio/globals';
import { appId } from './environment.js';
import { activateIonicControl } from './ionic-controls.js';

export const webview = `WEBVIEW_${appId}`;

export async function enterWebview(): Promise<void> {
  await browser.waitUntil(async () => {
    const contexts = await browser.getAppiumContexts();
    return contexts.includes(webview);
  }, { timeoutMsg: 'No se encontró la WebView de TareaFácil.' });
  await browser.switchAppiumContext(webview);
  await browser.$('ion-app').waitForExist();
}

export async function visible(selector: string): Promise<WebdriverIO.Element> {
  let match: WebdriverIO.Element | undefined;
  await browser.waitUntil(async () => {
    for (const element of await browser.$$(selector)) {
      if (await element.isDisplayed()) {
        match = element;
        return true;
      }
    }
    return false;
  }, { timeoutMsg: `No se encontró un control visible: ${selector}` });
  assert.ok(match);
  return match;
}

export async function click(selector: string): Promise<void> {
  const host = await visible(selector);
  await clickElement(host);
}

export async function clickElement(host: WebdriverIO.Element): Promise<void> {
  const tag = (await host.getTagName()).toLowerCase();
  if (tag !== 'ion-button' && tag !== 'ion-back-button') {
    await host.click();
    return;
  }
  await browser.waitUntil(() => browser.execute(activateIonicControl, host as unknown as HTMLElement),
    { timeout: 8000, interval: 200, timeoutMsg: 'El control Ionic no estaba listo para activarse.' });
}

export async function waitRoute(path: string): Promise<void> {
  await browser.waitUntil(async () => new URL(await browser.getUrl()).pathname === path,
    { timeout: 15000, timeoutMsg: 'No se confirmó la ruta esperada.' });
}

export async function type(selector: string, value: string): Promise<void> {
  try {
    const field = await visible(selector);
    await field.clearValue();
    if (value) await field.setValue(value);
    await browser.execute((input: HTMLInputElement, expected: string) => {
      if (input.value !== expected) throw new Error('El texto del control no coincide.');
      input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      input.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      input.blur();
    }, field as unknown as HTMLInputElement, value);
    await browser.waitUntil(() => browser.execute((input: HTMLInputElement, expected: string) => {
      const host = input.closest('ion-input,ion-searchbar') as (HTMLElement & { value?: string }) | null;
      return input.value === expected && (!host || host.value === expected);
    }, field as unknown as HTMLInputElement, value), { timeout: 4000 });
  } catch {
    throw new Error('No se pudo escribir en el campo esperado.');
  }
}

