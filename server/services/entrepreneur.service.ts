/**
 * ZÉNITH — ENVÍO EMPRENDEDOR
 * El emprendedor sube su QR de cobro (Yape/Plin) UNA VEZ, queda en su perfil.
 * ZÉNITH no cobra, no custodia dinero, no paga a billetera por esto: solo transporta
 * y ayuda a cobrar (muestra el QR del emprendedor y deja constancia del aviso/confirmación).
 */
import path from 'path';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { getPool, withTransaction } from '../config/mysql';
import { HttpError } from './http-error';

export const UPLOAD_ROOT = path.join(process.cwd(), 'uploads', 'entrepreneur-qr');

export type QrProvider = 'YAPE' | 'PLIN';
export type EntrepreneurPaymentStatus = 'pending' | 'announced' | 'confirmed';

export interface EntrepreneurQrView {
  provider: QrProvider;
  updatedAt: string;
}

const toView = (r: RowDataPacket): EntrepreneurQrView => ({
  provider: r.provider as QrProvider,
  updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
});

export class EntrepreneurService {
  static async getQr(userId: string): Promise<EntrepreneurQrView | null> {
    const [rows] = await getPool().query<RowDataPacket[]>(
      'SELECT provider, updated_at FROM entrepreneur_qr WHERE user_id = ?', [userId]
    );
    return rows[0] ? toView(rows[0]) : null;
  }

  /** Solo el dueño puede ver/descargar su propio QR, o el motorizado que tiene un pedido activo de esa modalidad con él. */
  static async resolveQrPath(userId: string): Promise<string> {
    const [rows] = await getPool().query<RowDataPacket[]>(
      'SELECT qr_path FROM entrepreneur_qr WHERE user_id = ?', [userId]
    );
    if (!rows[0]) throw new HttpError(404, 'No has subido tu QR todavía.');
    return path.join(UPLOAD_ROOT, String(rows[0].qr_path));
  }

  static async setQr(userId: string, provider: unknown, qrRelativePath: string): Promise<EntrepreneurQrView> {
    const p: QrProvider = provider === 'PLIN' ? 'PLIN' : provider === 'YAPE' ? 'YAPE' : (() => {
      throw new HttpError(400, 'Elige Yape o Plin.');
    })();
    await getPool().execute(
      `INSERT INTO entrepreneur_qr (user_id, provider, qr_path) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE provider = VALUES(provider), qr_path = VALUES(qr_path), updated_at = NOW(3)`,
      [userId, p, qrRelativePath]
    );
    return { provider: p, updatedAt: new Date().toISOString() };
  }

  /** El motorizado avisa (desde su propio teléfono, el cliente final le indica que ya pagó). */
  static async announcePayment(rideId: string, driverId: string): Promise<void> {
    await withTransaction(async (conn: PoolConnection) => {
      const [rows] = await conn.query<RowDataPacket[]>(
        'SELECT driver_id, is_entrepreneur_delivery, entrepreneur_payment_status, status FROM rides WHERE id = ? FOR UPDATE',
        [rideId]
      );
      const ride = rows[0];
      if (!ride) throw new HttpError(404, 'Pedido no encontrado.');
      if (!ride.is_entrepreneur_delivery) throw new HttpError(400, 'Este pedido no es de modalidad Envío Emprendedor.');
      if (ride.driver_id !== driverId) throw new HttpError(403, 'Este pedido no es tuyo.');
      if (ride.status !== 'IN_PROGRESS') throw new HttpError(400, 'El viaje debe estar en curso para avisar el pago.');
      if (ride.entrepreneur_payment_status === 'confirmed') throw new HttpError(400, 'El pago ya fue confirmado.');
      await conn.execute(
        `UPDATE rides SET entrepreneur_payment_status = 'announced', entrepreneur_announced_at = NOW(3) WHERE id = ?`,
        [rideId]
      );
    });
  }

  /** Solo el emprendedor (pasajero que pidió el envío) confirma, tras ver que le llegó a su Yape/Plin. */
  static async confirmPayment(rideId: string, passengerId: string): Promise<void> {
    await withTransaction(async (conn: PoolConnection) => {
      const [rows] = await conn.query<RowDataPacket[]>(
        'SELECT passenger_id, is_entrepreneur_delivery, entrepreneur_payment_status FROM rides WHERE id = ? FOR UPDATE',
        [rideId]
      );
      const ride = rows[0];
      if (!ride) throw new HttpError(404, 'Pedido no encontrado.');
      if (!ride.is_entrepreneur_delivery) throw new HttpError(400, 'Este pedido no es de modalidad Envío Emprendedor.');
      if (ride.passenger_id !== passengerId) throw new HttpError(403, 'Solo el emprendedor que pidió el envío puede confirmar el pago.');
      if (ride.entrepreneur_payment_status !== 'announced') {
        throw new HttpError(400, 'Todavía no hay un aviso de pago que confirmar.');
      }
      await conn.execute(
        `UPDATE rides SET entrepreneur_payment_status = 'confirmed', entrepreneur_confirmed_at = NOW(3) WHERE id = ?`,
        [rideId]
      );
    });
  }
}
