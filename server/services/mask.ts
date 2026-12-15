/**
 * ZÉNITH — Enmascarado de datos personales para los logs.
 *
 * Los logs de cPanel (stderr.log) los puede leer cualquiera con acceso al hosting,
 * así que nunca deben llevar un teléfono o un correo completo. Para diagnosticar
 * basta con los últimos dígitos del número o la inicial y el dominio del correo.
 */

/** "+51987654321" -> "***321". Sin dígitos suficientes -> "***". */
export const maskPhone = (phone: unknown): string => {
  const digits = String(phone ?? '').replace(/\D/g, '');
  return digits.length >= 6 ? `***${digits.slice(-3)}` : '***';
};

/** "kike@gmail.com" -> "k***@gmail.com". Sin formato de correo -> "***". */
export const maskEmail = (email: unknown): string => {
  const s = String(email ?? '').trim();
  const at = s.lastIndexOf('@');
  if (at < 1 || at === s.length - 1) return '***';
  return `${s[0]}***@${s.slice(at + 1)}`;
};

export const isProduction = (): boolean => process.env.NODE_ENV === 'production';
