/**
 * ZÉNITH — PANEL ADMIN: aprobar/rechazar motorizados.
 * Hasta ahora esto se hacía a mano por phpMyAdmin (UPDATE driver_profiles ... SET status='APPROVED').
 * Solo cuentas con users.is_admin = 1 pueden usar estas rutas (ver requireAppRole(['admin'])).
 */
import type { RowDataPacket } from 'mysql2/promise';
import { getPool } from '../config/mysql';
import { HttpError } from './http-error';
import { clearSettingsCache } from './settings.service';
import { notify } from '../realtime/bus';

export type DriverReviewStatus = 'PENDING' | 'UNDER_REVIEW' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
export type VehicleCategory = 'MOTO' | 'AUTO';

export interface DriverApplicationView {
  userId: string;
  fullName: string;
  phone: string | null;
  status: DriverReviewStatus;
  isBlocked: boolean;
  vehicle: {
    category: string | null;
    plate: string | null;
    brand: string | null;
    model: string | null;
    year: number | null;
    color: string | null;
  };
  licenseNumber: string | null;
  licenseExpiry: string | null;
  rejectionReason: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
  hasLicensePhoto: boolean;
  hasVehiclePhoto: boolean;
  documentsSubmittedAt: string | null;
  rating: number;
}

export interface UserAccountView {
  id: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  dni: string | null;
  role: 'passenger' | 'driver';
  isBlocked: boolean;
  kycStatus: string;
  rating: number;
  pendingDebt: number;
  createdAt: string;
}

export interface LiveDriverView {
  driverId: string;
  fullName: string;
  phone: string | null;
  status: 'AVAILABLE' | 'BUSY';
  currentRideId: string | null;
  lat: number;
  lng: number;
  heading: number | null;
  speedKmh: number | null;
  city: string | null;
  lastActive: string;
}

export interface DashboardSummary {
  ridesToday: number;
  revenueToday: number;
  activeDrivers: number;
  pendingDriverApprovals: number;
  pendingTopups: number;
  openSosEvents: number;
  pendingCancellations: number;
  pendingWaitEscalations: number;
}

export interface RideListItem {
  id: string;
  status: string;
  orderType: string | null;
  passengerName: string | null;
  driverName: string | null;
  protectedPrice: number;
  originAddress: string;
  destinationAddress: string;
  createdAt: string;
}

export interface AppSettingView {
  key: string;
  value: string;
  description: string | null;
  updatedAt: string;
}

export interface RestaurantAdminView {
  id: string;
  name: string;
  address: string;
  phone: string | null;
  city: string | null;
  isOpen: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface WalletDebtView {
  driverId: string;
  fullName: string;
  phone: string | null;
  cashDebt: number;
  availableBalance: number;
  tipCustodyPending: number;
}

export interface BankMovementView {
  id: string;
  source: string;
  amount: number;
  payerName: string;
  operationNumber: string | null;
  status: string;
  confirmedAt: string;
}

export interface CustodyTipDriverView {
  driverId: string;
  fullName: string;
  phone: string | null;
  tipCustodyPending: number;
}

export interface AuditLogView {
  id: string;
  actorId: string | null;
  actorRole: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
}

const toIso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : v ? String(v) : null);

const toUserView = (r: RowDataPacket): UserAccountView => ({
  id: String(r.id),
  fullName: String(r.full_name),
  email: r.email ?? null,
  phone: r.phone ?? null,
  dni: r.dni ?? null,
  role: r.role as 'passenger' | 'driver',
  isBlocked: Boolean(r.is_blocked),
  kycStatus: String(r.kyc_status),
  rating: Number(r.rating ?? 5),
  pendingDebt: Number(r.pending_debt ?? 0),
  createdAt: toIso(r.created_at) || '',
});

const toView = (r: RowDataPacket): DriverApplicationView => ({
  userId: String(r.user_id),
  fullName: String(r.full_name),
  phone: r.phone ?? null,
  status: r.status as DriverReviewStatus,
  isBlocked: Boolean(r.is_blocked),
  vehicle: {
    category: r.vehicle_category ?? null,
    plate: r.vehicle_plate ?? null,
    brand: r.vehicle_brand ?? null,
    model: r.vehicle_model ?? null,
    year: r.vehicle_year ?? null,
    color: r.vehicle_color ?? null,
  },
  licenseNumber: r.license_number ?? null,
  licenseExpiry: toIso(r.license_expiry),
  rejectionReason: r.rejection_reason ?? null,
  reviewedBy: r.reviewed_by ?? null,
  reviewedAt: toIso(r.reviewed_at),
  createdAt: toIso(r.created_at) || '',
  hasLicensePhoto: Boolean(r.license_photo_path),
  hasVehiclePhoto: Boolean(r.vehicle_photo_path),
  documentsSubmittedAt: toIso(r.documents_submitted_at),
  rating: Number(r.rating ?? 5),
});

const SELECT = `
  SELECT p.user_id, p.status, p.rejection_reason, p.reviewed_by, p.reviewed_at, p.created_at, p.rating,
         p.vehicle_category, p.vehicle_plate, p.vehicle_brand, p.vehicle_model, p.vehicle_year, p.vehicle_color,
         p.license_number, p.license_expiry, p.license_photo_path, p.vehicle_photo_path, p.documents_submitted_at,
         u.full_name, u.phone, u.is_blocked
  FROM driver_profiles p JOIN users u ON u.id = p.user_id
`;

const audit = async (adminId: string, action: string, targetId: string, details: Record<string, unknown>) => {
  await getPool().execute(
    'INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)',
    [adminId, 'ADMIN', action, 'driver_profile', targetId, JSON.stringify(details)]
  ).catch((err) => console.error('[ADMIN] No se pudo auditar:', (err as Error).message));
};

export class AdminService {
  /** vehicleCategory filtra la flota (MOTO/AUTO) sin tocar el resto del listado. */
  static async listDrivers(status?: DriverReviewStatus, vehicleCategory?: VehicleCategory): Promise<DriverApplicationView[]> {
    const pool = getPool();
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (status) { conditions.push('p.status = ?'); params.push(status); }
    if (vehicleCategory) { conditions.push('p.vehicle_category = ?'); params.push(vehicleCategory); }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const order = status || vehicleCategory
      ? 'ORDER BY p.created_at ASC'
      : `ORDER BY FIELD(p.status,'UNDER_REVIEW','PENDING','APPROVED','SUSPENDED','REJECTED'), p.created_at ASC`;
    const [rows] = await pool.query<RowDataPacket[]>(`${SELECT} ${where} ${order}`, params);
    return rows.map(toView);
  }

  static async approve(driverId: string, adminId: string): Promise<DriverApplicationView> {
    const pool = getPool();
    const [res] = await pool.execute(
      `UPDATE driver_profiles SET status = 'APPROVED', rejection_reason = NULL, reviewed_by = ?, reviewed_at = NOW(3) WHERE user_id = ?`,
      [adminId, driverId]
    );
    if ((res as { affectedRows: number }).affectedRows === 0) throw new HttpError(404, 'Motorizado no encontrado.');
    await audit(adminId, 'DRIVER_APPROVED', driverId, {});
    notify([{ userId: driverId, event: { type: 'account_status', status: 'DRIVER_APPROVED' } }]);
    const [rows] = await pool.query<RowDataPacket[]>(`${SELECT} WHERE p.user_id = ?`, [driverId]);
    return toView(rows[0]);
  }

  static async reject(driverId: string, adminId: string, reason: string): Promise<DriverApplicationView> {
    const cleanReason = reason.trim().slice(0, 255);
    if (!cleanReason) throw new HttpError(400, 'Escribe el motivo del rechazo.');
    const pool = getPool();
    const [res] = await pool.execute(
      `UPDATE driver_profiles SET status = 'REJECTED', rejection_reason = ?, reviewed_by = ?, reviewed_at = NOW(3) WHERE user_id = ?`,
      [cleanReason, adminId, driverId]
    );
    if ((res as { affectedRows: number }).affectedRows === 0) throw new HttpError(404, 'Motorizado no encontrado.');
    await audit(adminId, 'DRIVER_REJECTED', driverId, { reason: cleanReason });
    notify([{ userId: driverId, event: { type: 'account_status', status: 'DRIVER_REJECTED' } }]);
    const [rows] = await pool.query<RowDataPacket[]>(`${SELECT} WHERE p.user_id = ?`, [driverId]);
    return toView(rows[0]);
  }

  /** IDs de cuentas admin (users.is_admin = 1). Reutilizado para avisar al panel de soporte: SOS, escalamientos. */
  static async listAdminIds(): Promise<string[]> {
    const [rows] = await getPool().query<RowDataPacket[]>('SELECT id FROM users WHERE is_admin = 1');
    return rows.map((r) => String(r.id));
  }

  /** Lista de cuentas (clientes y/o motorizados) para el panel "Usuarios". No incluye admins. */
  static async listUsers(opts: { role?: 'passenger' | 'driver'; search?: string; blockedOnly?: boolean }): Promise<UserAccountView[]> {
    const pool = getPool();
    const conditions: string[] = ['is_admin = 0'];
    const params: unknown[] = [];
    if (opts.role) { conditions.push('role = ?'); params.push(opts.role); }
    if (opts.blockedOnly) { conditions.push('is_blocked = 1'); }
    if (opts.search?.trim()) {
      conditions.push('(full_name LIKE ? OR phone LIKE ? OR email LIKE ? OR dni LIKE ?)');
      const like = `%${opts.search.trim()}%`;
      params.push(like, like, like, like);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id, full_name, email, phone, dni, role, is_blocked, kyc_status, rating, pending_debt, created_at
       FROM users ${where} ORDER BY created_at DESC LIMIT 200`,
      params
    );
    return rows.map(toUserView);
  }

  static async blockUser(userId: string, adminId: string, reason?: string): Promise<UserAccountView> {
    const pool = getPool();
    const [res] = await pool.execute(`UPDATE users SET is_blocked = 1 WHERE id = ? AND is_admin = 0`, [userId]);
    if ((res as { affectedRows: number }).affectedRows === 0) throw new HttpError(404, 'Usuario no encontrado.');
    await audit(adminId, 'USER_BLOCKED', userId, { reason: reason?.trim() || null });
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id, full_name, email, phone, dni, role, is_blocked, kyc_status, rating, pending_debt, created_at FROM users WHERE id = ?`,
      [userId]
    );
    return toUserView(rows[0]);
  }

  /** Posiciones en vivo de todos los conductores conectados (tabla drivers_online), para el mapa del panel. */
  static async listLiveDrivers(): Promise<LiveDriverView[]> {
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT d.driver_id, d.status, d.current_ride_id, d.lat, d.lng, d.heading, d.speed_kmh, d.city, d.last_active,
              u.full_name, u.phone
       FROM drivers_online d JOIN users u ON u.id = d.driver_id
       WHERE d.status != 'OFFLINE'
       ORDER BY d.last_active DESC`
    );
    return rows.map((r) => ({
      driverId: String(r.driver_id),
      fullName: String(r.full_name),
      phone: r.phone ?? null,
      status: r.status as 'AVAILABLE' | 'BUSY',
      currentRideId: r.current_ride_id ?? null,
      lat: Number(r.lat),
      lng: Number(r.lng),
      heading: r.heading ?? null,
      speedKmh: r.speed_kmh !== null ? Number(r.speed_kmh) : null,
      city: r.city ?? null,
      lastActive: toIso(r.last_active) || '',
    }));
  }

  /**
   * Soporte resuelve la deuda de un pasajero (pagó, o se determinó que no corresponde
   * cobrarla) — libera el pending_debt para que pueda volver a pedir viajes.
   * (Fase 3 SOS conductor: "pasajero no quiere pagar".)
   */
  static async resolvePendingDebt(userId: string, adminId: string, note?: string): Promise<UserAccountView> {
    const pool = getPool();
    const [res] = await pool.execute(
      `UPDATE users SET pending_debt = 0, pending_debt_reason = NULL WHERE id = ?`, [userId]
    );
    if ((res as { affectedRows: number }).affectedRows === 0) throw new HttpError(404, 'Usuario no encontrado.');
    await audit(adminId, 'USER_DEBT_RESOLVED', userId, { note: note?.trim() || null });
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id, full_name, email, phone, dni, role, is_blocked, kyc_status, rating, pending_debt, created_at FROM users WHERE id = ?`,
      [userId]
    );
    return toUserView(rows[0]);
  }

  static async unblockUser(userId: string, adminId: string): Promise<UserAccountView> {
    const pool = getPool();
    const [res] = await pool.execute(`UPDATE users SET is_blocked = 0 WHERE id = ? AND is_admin = 0`, [userId]);
    if ((res as { affectedRows: number }).affectedRows === 0) throw new HttpError(404, 'Usuario no encontrado.');
    await audit(adminId, 'USER_UNBLOCKED', userId, {});
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id, full_name, email, phone, dni, role, is_blocked, kyc_status, rating, pending_debt, created_at FROM users WHERE id = ?`,
      [userId]
    );
    return toUserView(rows[0]);
  }

  /** Resumen del día para la pestaña "Resumen" (KPIs rápidos al entrar al panel). */
  static async getDashboardSummary(): Promise<DashboardSummary> {
    const pool = getPool();
    const [[ridesRow]] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN protected_price ELSE 0 END), 0) AS revenue
       FROM rides WHERE created_at >= CURDATE()`
    );
    const [[driversRow]] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM drivers_online WHERE status != 'OFFLINE' AND last_active > NOW(3) - INTERVAL 10 MINUTE`
    );
    const [[pendingDriversRow]] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS n FROM driver_profiles WHERE status IN ('PENDING','UNDER_REVIEW')`
    );
    const [[topupsRow]] = await pool.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM topup_requests WHERE status = 'PENDING'`);
    const [[sosRow]] = await pool.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM emergency_events WHERE status = 'PENDING'`);
    const [[cxRow]] = await pool.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM cancellation_requests WHERE status = 'PENDING'`);
    const [[waitRow]] = await pool.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM wait_escalations WHERE status = 'PENDING'`);
    return {
      ridesToday: Number(ridesRow.n),
      revenueToday: Number(ridesRow.revenue),
      activeDrivers: Number(driversRow.n),
      pendingDriverApprovals: Number(pendingDriversRow.n),
      pendingTopups: Number(topupsRow.n),
      openSosEvents: Number(sosRow.n),
      pendingCancellations: Number(cxRow.n),
      pendingWaitEscalations: Number(waitRow.n),
    };
  }

  /** Historial completo de pedidos: buscar por estado, tipo o texto (ID, nombre, dirección). */
  static async listRides(opts: { status?: string; search?: string }): Promise<RideListItem[]> {
    const pool = getPool();
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (opts.status) { conditions.push('status = ?'); params.push(opts.status); }
    if (opts.search?.trim()) {
      conditions.push('(id LIKE ? OR passenger_name LIKE ? OR driver_name LIKE ? OR origin_address LIKE ? OR destination_address LIKE ?)');
      const like = `%${opts.search.trim()}%`;
      params.push(like, like, like, like, like);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id, status, order_type, passenger_name, driver_name, protected_price, origin_address, destination_address, created_at
       FROM rides ${where} ORDER BY created_at DESC LIMIT 100`,
      params
    );
    return rows.map((r) => ({
      id: String(r.id),
      status: String(r.status),
      orderType: r.order_type ?? null,
      passengerName: r.passenger_name ?? null,
      driverName: r.driver_name ?? null,
      protectedPrice: Number(r.protected_price),
      originAddress: String(r.origin_address),
      destinationAddress: String(r.destination_address),
      createdAt: toIso(r.created_at) || '',
    }));
  }

  /** Parámetros de negocio (app_settings), editables desde el panel en vez de phpMyAdmin. */
  static async listSettings(): Promise<AppSettingView[]> {
    const [rows] = await getPool().query<RowDataPacket[]>(
      'SELECT setting_key, setting_value, description, updated_at FROM app_settings ORDER BY setting_key ASC'
    );
    return rows.map((r) => ({
      key: String(r.setting_key),
      value: String(r.setting_value).replace(/^"|"$/g, ''),
      description: r.description ?? null,
      updatedAt: toIso(r.updated_at) || '',
    }));
  }

  static async updateSetting(key: string, value: string, adminId: string): Promise<AppSettingView> {
    const cleanKey = key.trim().slice(0, 80);
    if (!cleanKey) throw new HttpError(400, 'Falta la clave del ajuste.');
    const pool = getPool();
    await pool.execute(
      `INSERT INTO app_settings (setting_key, setting_value, description) VALUES (?, ?, NULL)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
      [cleanKey, JSON.stringify(value)]
    );
    clearSettingsCache();
    await audit(adminId, 'SETTING_UPDATED', cleanKey, { value });
    const [rows] = await pool.query<RowDataPacket[]>(
      'SELECT setting_key, setting_value, description, updated_at FROM app_settings WHERE setting_key = ?', [cleanKey]
    );
    const r = rows[0];
    return { key: String(r.setting_key), value: String(r.setting_value).replace(/^"|"$/g, ''), description: r.description ?? null, updatedAt: toIso(r.updated_at) || '' };
  }

  /** Moderación de restaurantes (los dueños crean/editan el suyo; admin solo activa/desactiva en la plataforma). */
  static async listRestaurants(): Promise<RestaurantAdminView[]> {
    const [rows] = await getPool().query<RowDataPacket[]>(
      'SELECT id, name, address, phone, city, is_open, is_active, created_at FROM restaurants ORDER BY created_at DESC LIMIT 200'
    );
    return rows.map((r) => ({
      id: String(r.id), name: String(r.name), address: String(r.address), phone: r.phone ?? null, city: r.city ?? null,
      isOpen: Boolean(r.is_open), isActive: Boolean(r.is_active), createdAt: toIso(r.created_at) || '',
    }));
  }

  static async setRestaurantActive(restaurantId: string, active: boolean, adminId: string): Promise<RestaurantAdminView> {
    const pool = getPool();
    const [res] = await pool.execute('UPDATE restaurants SET is_active = ? WHERE id = ?', [active ? 1 : 0, restaurantId]);
    if ((res as { affectedRows: number }).affectedRows === 0) throw new HttpError(404, 'Restaurante no encontrado.');
    await audit(adminId, active ? 'RESTAURANT_ACTIVATED' : 'RESTAURANT_DEACTIVATED', restaurantId, {});
    const [rows] = await pool.query<RowDataPacket[]>(
      'SELECT id, name, address, phone, city, is_open, is_active, created_at FROM restaurants WHERE id = ?', [restaurantId]
    );
    const r = rows[0];
    return { id: String(r.id), name: String(r.name), address: String(r.address), phone: r.phone ?? null, city: r.city ?? null, isOpen: Boolean(r.is_open), isActive: Boolean(r.is_active), createdAt: toIso(r.created_at) || '' };
  }

  /** Conductores con deuda de comisión (cash_debt), para la vista de finanzas. */
  static async listWalletDebts(): Promise<WalletDebtView[]> {
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT w.driver_id, w.cash_debt, w.available_balance, w.tip_custody_pending, u.full_name, u.phone
       FROM wallets w JOIN users u ON u.id = w.driver_id
       WHERE w.cash_debt > 0 ORDER BY w.cash_debt DESC LIMIT 200`
    );
    return rows.map((r) => ({
      driverId: String(r.driver_id), fullName: String(r.full_name), phone: r.phone ?? null,
      cashDebt: Number(r.cash_debt), availableBalance: Number(r.available_balance), tipCustodyPending: Number(r.tip_custody_pending ?? 0),
    }));
  }

  /** Movimientos bancarios (recargas Yape) recientes, para conciliación. */
  static async listBankMovements(): Promise<BankMovementView[]> {
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT id, source, amount, payer_name, operation_number, status, confirmed_at
       FROM bank_movements ORDER BY confirmed_at DESC LIMIT 100`
    );
    return rows.map((r) => ({
      id: String(r.id), source: String(r.source), amount: Number(r.amount), payerName: String(r.payer_name),
      operationNumber: r.operation_number ?? null, status: String(r.status), confirmedAt: toIso(r.confirmed_at) || '',
    }));
  }

  /** Conductores con propinas en custodia pendientes de depositar (se liquidan los lunes). */
  static async listCustodyTips(): Promise<CustodyTipDriverView[]> {
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT w.driver_id, w.tip_custody_pending, u.full_name, u.phone
       FROM wallets w JOIN users u ON u.id = w.driver_id
       WHERE w.tip_custody_pending > 0 ORDER BY w.tip_custody_pending DESC LIMIT 200`
    );
    return rows.map((r) => ({
      driverId: String(r.driver_id), fullName: String(r.full_name), phone: r.phone ?? null,
      tipCustodyPending: Number(r.tip_custody_pending),
    }));
  }

  /** Bitácora de acciones admin (audit_logs): quién aprobó/bloqueó/rechazó qué y cuándo. */
  static async listAuditLogs(opts: { actorId?: string; targetType?: string; search?: string }): Promise<AuditLogView[]> {
    const pool = getPool();
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (opts.actorId) { conditions.push('actor_id = ?'); params.push(opts.actorId); }
    if (opts.targetType) { conditions.push('target_type = ?'); params.push(opts.targetType); }
    if (opts.search?.trim()) {
      conditions.push('(action LIKE ? OR target_id LIKE ?)');
      const like = `%${opts.search.trim()}%`;
      params.push(like, like);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id, actor_id, actor_role, action, target_type, target_id, details, created_at
       FROM audit_logs ${where} ORDER BY created_at DESC LIMIT 200`,
      params
    );
    return rows.map((r) => ({
      id: String(r.id), actorId: r.actor_id ?? null, actorRole: r.actor_role ?? null, action: String(r.action),
      targetType: r.target_type ?? null, targetId: r.target_id ?? null,
      details: r.details ? (typeof r.details === 'string' ? JSON.parse(r.details) : r.details) : null,
      createdAt: toIso(r.created_at) || '',
    }));
  }
}
