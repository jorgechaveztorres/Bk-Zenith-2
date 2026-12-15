/**
 * ZÉNITH — Reporte de errores de la app al servidor propio (cPanel).
 *
 * Captura: pantallazo en blanco (RootErrorBoundary), errores de JavaScript y
 * promesas rechazadas sin manejar. No usa servicios de terceros.
 * No manda nombres, teléfonos, correos ni ubicación; el servidor vuelve a limpiar.
 * Si no hay internet, el reporte se pierde: nunca bloquea ni rompe la app.
 */
import { getApiBase, getAccessToken } from './http';

type Kind = 'crash' | 'js_error' | 'unhandled' | 'api';

const MAX_PER_MINUTE = 5;
const SAME_ERROR_GAP_MS = 60_000;

let sentTimes: number[] = [];
const lastSent = new Map<string, number>();
let appVersion: string | null = null;
let platform: string | null = null;
let installed = false;

const screenNow = (): string => {
  try {
    // Solo la ruta: sin parámetros (?id=...) ni dominio.
    return `${window.location.pathname}${window.location.hash.split('?')[0]}`.slice(0, 120);
  } catch {
    return '';
  }
};

const loadDeviceInfo = async () => {
  try {
    const { Capacitor } = await import('@capacitor/core');
    platform = Capacitor.getPlatform();
    if (Capacitor.isNativePlatform()) {
      const { App } = await import('@capacitor/app');
      appVersion = (await App.getInfo()).version;
    }
  } catch {
    platform = platform ?? 'web';
  }
};

const describe = (err: unknown): { message: string; stack?: string } => {
  if (err instanceof Error) return { message: `${err.name}: ${err.message}`, stack: err.stack };
  if (typeof err === 'string') return { message: err };
  try {
    return { message: JSON.stringify(err).slice(0, 300) };
  } catch {
    return { message: 'Error desconocido' };
  }
};

/** Manda un error al servidor. Nunca lanza. */
export const reportError = async (kind: Kind, err: unknown, extraStack?: string): Promise<void> => {
  try {
    const { message, stack } = describe(err);
    const key = `${kind}|${message}`;
    const now = Date.now();
    if ((lastSent.get(key) ?? 0) > now - SAME_ERROR_GAP_MS) return;
    sentTimes = sentTimes.filter((t) => t > now - 60_000);
    if (sentTimes.length >= MAX_PER_MINUTE) return;
    sentTimes.push(now);
    lastSent.set(key, now);

    const token = await getAccessToken().catch(() => null);
    await fetch(`${getApiBase()}/api/client-errors`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({
        kind,
        message: message.slice(0, 500),
        stack: [stack, extraStack].filter(Boolean).join('\n--\n').slice(0, 4000) || undefined,
        screen: screenNow(),
        appVersion,
        platform,
      }),
      keepalive: true,
    });
  } catch {
    // Sin conexión o servidor caído: el reporte se pierde, la app sigue.
  }
};

/** Llamar una vez al arrancar la app. */
export const installErrorReporter = (): void => {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  void loadDeviceInfo();
  window.addEventListener('error', (e) => {
    // Imágenes o scripts que no cargan también disparan "error" sin e.error: se ignoran.
    if (!e.error && !e.message) return;
    void reportError('js_error', e.error ?? e.message);
  });
  window.addEventListener('unhandledrejection', (e) => {
    void reportError('unhandled', e.reason);
  });
};

/** Solo para pruebas. */
export const _resetErrorReporterForTest = () => {
  sentTimes = [];
  lastSent.clear();
};
