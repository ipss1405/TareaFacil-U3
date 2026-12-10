import { mkdirSync, writeFileSync } from 'node:fs';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { browser } from '@wdio/globals';

export type CaptureTarget = { selector: string; text: readonly string[] };

export const safeViews: CaptureTarget[] = [
  { selector: '#login-title', text: ['Bienvenida'] },
  { selector: '#welcome-heading', text: ['¡Hola! 👋'] },
  { selector: '#app-heading', text: ['TareaFácil 3'] },
  { selector: '#list-heading', text: ['Mis tareas'] },
  { selector: '#form-heading', text: ['Agregar nueva tarea', 'Editar tarea'] },
];

type Capture = { id: string; result: string; file: string | null; reason?: string };

export function readCaptures(directory: string): Capture[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    if (!entry.isDirectory()) return [];
    const folder = resolve(directory, entry.name);
    return readdirSync(folder).filter(file => file.endsWith('.capture.json'))
      .map(file => JSON.parse(readFileSync(resolve(folder, file), 'utf8')) as Capture);
  });
}

export async function checkpoint(
  directory: string, id: string, result: 'ok' | 'failed', targets: readonly CaptureTarget[],
): Promise<boolean> {
  const caseId = id.match(/^EVA3-(?:0[1-6]|CAM|GPS)(?=-)/)?.[0] ?? 'smoke';
  const file = `${caseId}/${id}.png`;
  const record = (capture: Capture) => {
    const manifest = resolve(directory, caseId, `${id}.capture.json`);
    mkdirSync(dirname(manifest), { recursive: true });
    writeFileSync(manifest, JSON.stringify(capture, null, 2), { flag: 'wx' });
  };
  const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();
  try {
    const context = await browser.getAppiumContext();
    if (typeof context !== 'string' || !context.startsWith('WEBVIEW_')) {
      throw new Error('WebView unavailable');
    }

    for (const target of targets) {
      for (const element of await browser.$$(target.selector)) {
        if (!(await element.isDisplayed()) || !target.text.includes(normalize(await element.getText()))) continue;

        await element.scrollIntoView({ block: 'center', inline: 'nearest' });
        const inspect = () => browser.execute((node: HTMLElement, allowed) => {
          const unsafe = 'input,textarea,select,iframe,img,video,canvas,[contenteditable],ion-input,ion-textarea,ion-searchbar';
          if (!node.isConnected || node.closest(unsafe) || node.querySelector(unsafe) ||
            !allowed.includes(node.innerText.replace(/\s+/g, ' ').trim())) return false;
          const { left, top, right, bottom, width, height } = node.getBoundingClientRect();
          if (width < 2 || height < 2 || left < -1 || top < -1 ||
            right > innerWidth + 1 || bottom > innerHeight + 1) return false;
          return [0.05, 0.5, 0.95].every(x => [0.05, 0.5, 0.95].every(y => {
            const hit = document.elementFromPoint(left + width * x, top + height * y);
            return hit !== null && node.contains(hit);
          }));
        }, element as unknown as HTMLElement, target.text);

        try {
          await browser.waitUntil(inspect, { timeout: 1500, interval: 150 });
        } catch {
          continue;
        }
        const png = await browser.takeElementScreenshot(element.elementId);
        if (!(await inspect())) continue;
        mkdirSync(dirname(resolve(directory, file)), { recursive: true });
        writeFileSync(resolve(directory, file), Buffer.from(png, 'base64'), { flag: 'wx' });
        record({ id, result, file });
        return true;
      }
    }
  } catch {
    // Browser and driver errors can contain page content. Retain only a fixed code.
  }
  record({ id, result, file: null, reason: 'captura-segura-no-disponible' });
  return false;
}
