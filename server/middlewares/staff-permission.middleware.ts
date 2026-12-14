/**
 * ZÉNITH — Permisos del personal (catálogo y admisión de vehículos TAXI).
 *
 * El router /admin exige ser administrador; el inspector y el revisor no lo son.
 * Este middleware lee staff_roles en cada pedido (en el servidor) y deja en la
 * petición qué puede hacer la persona. No cambia el login ni session.middleware.ts:
 * se usa DESPUÉS de requireSession.
 */
import type { Response, NextFunction } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { getPool } from '../config/mysql';
import type { SessionRequest } from './session.middleware';

export type StaffRole = 'INSPECTOR' | 'REVIEWER' | 'CATALOG_EDITOR';

export interface StaffContext {
  userId: string;
  isAdmin: boolean;
  roles: Set<StaffRole>;
  canApprove: boolean;
}

export interface StaffRequest extends SessionRequest {
  staff?: StaffContext;
}

export const loadStaffContext = async (userId: string, isAdmin: boolean): Promise<StaffContext> => {
  const [rows] = await getPool().query<RowDataPacket[]>(
    'SELECT role, can_approve FROM staff_roles WHERE user_id = ? AND revoked_at IS NULL', [userId]
  );
  const roles = new Set<StaffRole>(rows.map((r) => r.role as StaffRole));
  const canApprove = isAdmin || rows.some((r) => r.role === 'INSPECTOR' && Number(r.can_approve) === 1);
  return { userId, isAdmin, roles, canApprove };
};

/** Carga el contexto y deja pasar solo a admin o a quien tenga algún rol de personal. */
export const requireStaff = async (req: StaffRequest, res: Response, next: NextFunction) => {
  const s = req.session;
  if (!s) return res.status(401).json({ success: false, message: 'Debes iniciar sesión.' });
  try {
    const ctx = await loadStaffContext(s.sub, Boolean(s.adm));
    if (!ctx.isAdmin && ctx.roles.size === 0) {
      return res.status(403).json({ success: false, message: 'No tienes permiso para esto.' });
    }
    req.staff = ctx;
    next();
  } catch (err) {
    console.error('[STAFF] No se pudo leer permisos:', (err as Error).message);
    res.status(500).json({ success: false, message: 'Error del servidor. Intenta de nuevo.' });
  }
};

/** El admin siempre pasa; los demás, solo con alguno de los roles indicados. */
export const hasRole = (ctx: StaffContext | undefined, roles: StaffRole[]): boolean =>
  Boolean(ctx && (ctx.isAdmin || roles.some((r) => ctx.roles.has(r))));

export const requireStaffRole = (roles: StaffRole[] | 'ADMIN') =>
  (req: StaffRequest, res: Response, next: NextFunction) => {
    const ctx = req.staff;
    const ok = roles === 'ADMIN' ? Boolean(ctx?.isAdmin) : hasRole(ctx, roles);
    if (!ok) return res.status(403).json({ success: false, message: 'No tienes permiso para esto.' });
    next();
  };

/** Rol que se guarda en el historial y en audit_logs. */
export const actorRole = (ctx: StaffContext): string =>
  ctx.isAdmin ? 'ADMIN' : ctx.roles.has('REVIEWER') ? 'REVIEWER' : ctx.roles.has('INSPECTOR') ? 'INSPECTOR' : 'CATALOG_EDITOR';
