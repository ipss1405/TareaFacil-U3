/** Runs in the WebView. ChromeDriver 124 can reject a physical click on an Ionic shadow link. */
export function activateIonicControl(host: HTMLElement & { disabled?: boolean }): boolean {
  if (!host.isConnected || host.closest('.ion-page-hidden,[aria-hidden="true"]') || host.disabled) return false;
  const target = host.matches('ion-button,ion-back-button')
    ? host.shadowRoot?.querySelector<HTMLButtonElement | HTMLAnchorElement>('button,a')
    : host;
  if (!target || ('disabled' in target && target.disabled)) return false;
  target.scrollIntoView({ block: 'center', inline: 'nearest' });
  const rect = target.getBoundingClientRect();
  const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
  if (rect.width <= 0 || rect.height <= 0 || !hit ||
      !(host === hit || host.contains(hit) || target === hit)) return false;
  target.click();
  return true;
}
