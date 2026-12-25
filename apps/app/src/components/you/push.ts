/**
 * The switch of this device (docs/slices/P2-12.md, OFF-04; Push.astro). It is drawn only where the browser can be
 * notified, on when the browser's subscription is one of the person's devices (each named by the digest of its
 * address). Turned on, it asks the browser for permission and a subscription with the server's key and posts them;
 * turned off, it ends the subscription and posts the device to remove. On an iPhone or iPad a browser has push only in
 * the installed app: the sentence that says how to install it is drawn in its place.
 */
export function startPush(document: Document): void {
  const group = document.querySelector<HTMLElement>('#push');
  const form = document.querySelector<HTMLFormElement>('#push-form');
  if (group === null || form === null) return;
  const show = (id: string): void => document.getElementById(id)?.removeAttribute('hidden');
  const button = form.querySelector('button');
  const supported =
    'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const phone =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1);
  const devices = new Map(JSON.parse(form.dataset['devices'] ?? '[]') as [string, string][]);

  const fill = (name: string, value: string | undefined): void => {
    const field = form.elements.namedItem(name);
    if (field instanceof HTMLInputElement) field.value = value ?? '';
  };
  const bytesOf = (value: string): Uint8Array<ArrayBuffer> => {
    const base = value.replace(/-/g, '+').replace(/_/g, '/');
    const text = atob(base + '='.repeat((4 - (base.length % 4)) % 4));
    return Uint8Array.from(text, (character) => character.charCodeAt(0));
  };
  const markOf = async (text: string): Promise<string> => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  };
  const subscription = async (): Promise<PushSubscription | null> => {
    const registration = await navigator.serviceWorker.getRegistration('/');
    return (await registration?.pushManager.getSubscription()) ?? null;
  };

  const turnOn = async (): Promise<void> => {
    if ((await Notification.requestPermission()) !== 'granted') {
      show('push-denied');
      return;
    }
    const registration = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    const made = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: bytesOf(form.dataset['key'] ?? ''),
    });
    const json = made.toJSON();
    fill('action', 'device');
    fill('endpoint', json.endpoint);
    fill('p256dh', json.keys?.['p256dh']?.replace(/=+$/, ''));
    fill('auth', json.keys?.['auth']?.replace(/=+$/, ''));
    form.submit();
  };
  const turnOff = async (): Promise<void> => {
    const current = await subscription();
    const id = current === null ? undefined : devices.get(await markOf(current.endpoint));
    await current?.unsubscribe();
    if (id === undefined) {
      button?.setAttribute('aria-checked', 'false');
      return;
    }
    fill('action', 'remove');
    fill('id', id);
    form.submit();
  };

  if (supported) {
    void (async () => {
      const current = await subscription();
      const on = current !== null && devices.has(await markOf(current.endpoint));
      button?.setAttribute('aria-checked', on ? 'true' : 'false');
    })().catch(() => undefined);
    show('push-form');
    group.hidden = false;
  } else if (phone) {
    show('push-iphone');
    group.hidden = false;
  }
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const work = button?.getAttribute('aria-checked') === 'true' ? turnOff() : turnOn();
    work.catch(() => {
      show('push-failed');
    });
  });
}
