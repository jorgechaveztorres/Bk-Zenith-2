/**
 * Prueba: los logs no llevan teléfonos, correos ni códigos, y el modo prueba
 * (console) de SMS, correo y WhatsApp no funciona en producción.
 * No necesita MySQL. Uso: npx tsx scripts/test-logs-privacidad.ts
 */
import { maskEmail, maskPhone } from '../server/services/mask';
import { checkEnv } from '../server/config/env-check';

let pass = 0;
let fail = 0;
const ok = (cond: boolean, name: string) => {
  if (cond) { pass++; console.log(`PASS ${name}`); } else { fail++; console.log(`FAIL ${name}`); }
};

const captureStderr = async (fn: () => Promise<unknown>) => {
  const orig = console.error;
  const lines: string[] = [];
  console.error = (...a: unknown[]) => { lines.push(a.map(String).join(' ')); };
  let error: unknown = null;
  try { await fn(); } catch (e) { error = e; } finally { console.error = orig; }
  return { out: lines.join('\n'), error };
};

import * as smsMod from '../server/services/sms.service';
import * as emailMod from '../server/services/email.service';
import * as waMod from '../server/services/whatsapp.service';

// Cada servicio guarda su sender en memoria: se limpia para probar otro NODE_ENV.
const fresh = async <T>(path: string): Promise<T> => {
  smsMod.setSmsSender(null);
  emailMod.setEmailSender(null);
  waMod.setWhatsappSender(null);
  if (path.endsWith('sms.service')) return smsMod as unknown as T;
  if (path.endsWith('email.service')) return emailMod as unknown as T;
  return waMod as unknown as T;
};

(async () => {
  const PHONE = '+51987654321';
  const EMAIL = 'kike.prueba@gmail.com';
  const CODE = '482913';

  // 1. Enmascarado
  ok(maskPhone(PHONE) === '***321', 'maskPhone deja solo los 3 últimos dígitos');
  ok(maskPhone('12') === '***', 'maskPhone con pocos dígitos no muestra nada');
  ok(maskEmail(EMAIL) === 'k***@gmail.com', 'maskEmail deja inicial y dominio');
  ok(maskEmail('sin-arroba') === '***', 'maskEmail sin formato no muestra nada');

  const prevEnv = process.env.NODE_ENV;

  // 2. Desarrollo: el modo prueba sigue mostrando el código, pero no el teléfono ni el correo.
  process.env.NODE_ENV = 'development';
  process.env.SMS_PROVIDER = 'console';
  process.env.EMAIL_PROVIDER = 'console';
  process.env.WHATSAPP_PROVIDER = 'console';
  delete process.env.WHATSAPP_TOKEN;
  {
    const sms = await fresh<typeof import('../server/services/sms.service')>('../server/services/sms.service');
    const r = await captureStderr(() => sms.getSmsSender().send(PHONE, `Tu código es ${CODE}`));
    ok(!r.error && r.out.includes(CODE) && !r.out.includes('987654321') && r.out.includes('***321'), 'SMS prueba en desarrollo: código sí, teléfono enmascarado');
    const em = await fresh<typeof import('../server/services/email.service')>('../server/services/email.service');
    const r2 = await captureStderr(() => em.getEmailSender().send(EMAIL, 'Tu código', `Tu código es ${CODE}`));
    ok(!r2.error && r2.out.includes(CODE) && !r2.out.includes('kike.prueba') && r2.out.includes('k***@gmail.com'), 'Correo prueba en desarrollo: código sí, correo enmascarado');
    const wa = await fresh<typeof import('../server/services/whatsapp.service')>('../server/services/whatsapp.service');
    const r3 = await captureStderr(() => wa.getWhatsappSender().sendCode(PHONE, CODE));
    ok(!r3.error && !r3.out.includes('987654321') && r3.out.includes('***321'), 'WhatsApp prueba en desarrollo: teléfono enmascarado');
  }

  // 3. Producción: el modo prueba no envía ni escribe nada.
  {
    // Doble candado: un sender de prueba creado antes tampoco escribe si ya es producción.
    const sms = await fresh<typeof import('../server/services/sms.service')>('../server/services/sms.service');
    const s0 = sms.getSmsSender();
    process.env.NODE_ENV = 'production';
    const r0 = await captureStderr(() => s0.send(PHONE, `Tu código es ${CODE}`));
    ok((r0.error as { statusCode?: number })?.statusCode === 503 && r0.out === '', 'SMS de prueba ya creado: en producción no escribe el código');
  }
  {
    const sms = await fresh<typeof import('../server/services/sms.service')>('../server/services/sms.service');
    const r = await captureStderr(async () => sms.getSmsSender());
    ok((r.error as { statusCode?: number })?.statusCode === 503 && r.out === '', 'SMS console en producción: 503 y nada en el log');
    const em = await fresh<typeof import('../server/services/email.service')>('../server/services/email.service');
    const r2 = await captureStderr(async () => em.getEmailSender());
    ok((r2.error as { statusCode?: number })?.statusCode === 503 && r2.out === '', 'Correo console en producción: 503 y nada en el log');
    delete process.env.EMAIL_PROVIDER;
    const em2 = await fresh<typeof import('../server/services/email.service')>('../server/services/email.service');
    const r2b = await captureStderr(async () => em2.getEmailSender());
    ok((r2b.error as { statusCode?: number })?.statusCode === 503, 'Correo sin EMAIL_PROVIDER en producción: también 503');
    const wa = await fresh<typeof import('../server/services/whatsapp.service')>('../server/services/whatsapp.service');
    const r3 = await captureStderr(async () => wa.getWhatsappSender());
    ok((r3.error as { statusCode?: number })?.statusCode === 503 && r3.out === '', 'WhatsApp console en producción: 503 y nada en el log');

    // 4. El arranque avisa, sin tumbar el servidor.
    process.env.SMS_PROVIDER = 'console';
    process.env.WHATSAPP_PROVIDER = 'console';
    const issues = checkEnv();
    const names = issues.map((i) => i.name);
    ok(names.includes('EMAIL_PROVIDER') && names.includes('SMS_PROVIDER') && names.includes('WHATSAPP_PROVIDER'), 'env-check avisa de los 3 proveedores en modo prueba');
    ok(issues.filter((i) => /PROVIDER/.test(i.name)).every((i) => !i.fatal), 'esos avisos no son fatales (no tumban la app)');
    process.env.EMAIL_PROVIDER = 'smtp';
    process.env.SMS_PROVIDER = 'twilio';
    delete process.env.WHATSAPP_PROVIDER;
    ok(!checkEnv().some((i) => /PROVIDER/.test(i.name)), 'con smtp y twilio no hay aviso');
  }

  // 5. El logger tapa campos de contacto en el meta.
  {
    const { logger } = await import('../server/services/logger.service');
    const out = JSON.stringify(logger._redactForTest({ phone: PHONE, email: EMAIL, nested: { correo: EMAIL, telefono: PHONE } }));
    ok(!out.includes('987654321') && !out.includes('kike.prueba'), 'logger tapa phone/email/correo/teléfono en el meta');
  }

  process.env.NODE_ENV = prevEnv;
  console.log(`\n${pass} pasan, ${fail} fallan`);
  process.exit(fail ? 1 : 0);
})();
