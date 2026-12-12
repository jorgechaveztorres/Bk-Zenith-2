/**
 * Ayuda para las pruebas con MySQL: desde la migración 031 el registro es con DNI +
 * celular verificado por WhatsApp, y sin fotos de verificación no se puede pedir.
 * Registra por el flujo real (código WhatsApp simulado) marca las fotos como subidas y la identidad como APROBADA
 * (sin aprobación del admin no se puede pedir ni conectarse).
 */
import { setWhatsappSender } from '../../server/services/whatsapp.service';
import { requiredDocs } from '../../server/services/identity.service';
import { getPool } from '../../server/config/mysql';

const waInbox = new Map<string, string>();
setWhatsappSender({ async sendCode(phone, code) { waInbox.set(phone, code); } });

type Call = (method: string, path: string, token?: string, body?: unknown) => Promise<{ status: number; json: Record<string, any> }>;

export const registerVerified = async (call: Call, email: string | null, phone: string, name: string, role: string) => {
  const digits = phone.replace(/\D/g, '').slice(-9);
  const e164 = `+51${digits}`;
  const dni = digits.slice(-8);
  await call('POST', '/auth/register/phone/start', undefined, { phone: e164 });
  const r = await call('POST', '/auth/register/phone/verify', undefined, {
    dni, phone: e164, code: waInbox.get(e164), password: 'clave123', fullName: name, role, ...(email ? { email } : {}),
  });
  const id = String(r.json.user?.id || '');
  if (id) {
    const pool = getPool();
    const kinds = requiredDocs(role === 'MOTORIZADO' || role === 'driver' ? 'driver' : 'passenger');
    for (const k of kinds) {
      await pool.query('INSERT IGNORE INTO identity_documents (user_id, kind, file_path) VALUES (?, ?, ?)', [id, k, `${id}/prueba-${k}.jpg`]);
    }
    await pool.query(`UPDATE users SET identity_status = 'APPROVED' WHERE id = ?`, [id]);
  }
  return r;
};
