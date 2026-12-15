/** Prueba del reporte de errores del celular: no repite el mismo error y manda máximo 5 por minuto. Uso: npx tsx scripts/test-error-reporter.ts */
export {};
(async () => {
const calls: any[] = [];
(globalThis as any).localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
(globalThis as any).window = { location: { pathname: '/conductor/viaje', hash: '' }, addEventListener() {} };
(globalThis as any).fetch = async (url: string, init: any) => { calls.push({ url, body: JSON.parse(init.body) }); return { ok: true, json: async () => ({}) }; };
const m = await import('../src/api/errorReporter');
await m.reportError('crash', new TypeError('boom'));
await m.reportError('crash', new TypeError('boom'));
for (let i = 0; i < 10; i++) await m.reportError('js_error', new Error('e' + i));
console.log('calls', calls.length, calls[0].url, calls[0].body.kind, calls[0].body.screen, calls[0].body.message);
console.log(calls.length === 5 ? 'PASS dedupe+limite' : 'FAIL');
})();
