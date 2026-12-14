/**
 * ZÉNITH TAXI — VENCIMIENTOS DE VEHÍCULOS
 * Cada hora: documentos vencidos → EXPIRED; vehículo aprobado cuya vigencia pasó → EXPIRED
 * y su conductor queda suspendido para TAXI; aviso único N días antes de vencer.
 */
import type { RowDataPacket } from 'mysql2/promise';
import { getPool, withTransaction } from '../config/mysql';
import { getNumberSetting } from './settings.service';
import { PushService } from './push.service';
import { suspendLinkedDrivers } from './vehicle-admission.service';

const todayLima = (): string => new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);
const addDays = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const toDate = (v: unknown): string | null => {
  if (!v) return null;
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  return String(v).slice(0, 10);
};

export class VehicleExpiryService {
  private static timer: NodeJS.Timeout | null = null;

  /** Un barrido completo. Devuelve cuántos vehículos vencieron y cuántos avisos salieron. */
  static async sweep(): Promise<{ expiredVehicles: number; expiredDocuments: number; warned: number }> {
    const today = todayLima();
    const pool = getPool();
    const [docRes] = await pool.execute(
      `UPDATE vehicle_documents SET status = 'EXPIRED'
       WHERE superseded_by IS NULL AND expires_at IS NOT NULL AND expires_at < ? AND status IN ('PENDING','VALID','OBSERVED')`, [today]
    );
    const expiredDocuments = Number((docRes as { affectedRows?: number }).affectedRows || 0);

    const [due] = await pool.query<RowDataPacket[]>(
      `SELECT id, plate FROM vehicles WHERE admission_status = 'APPROVED' AND approval_valid_until < ?`, [today]
    );
    let expiredVehicles = 0;
    for (const v of due) {
      const drivers = await withTransaction(async (conn) => {
        const [lock] = await conn.query<RowDataPacket[]>(
          `SELECT admission_status, approval_valid_until FROM vehicles WHERE id = ? FOR UPDATE`, [v.id]
        );
        if (!lock[0] || lock[0].admission_status !== 'APPROVED' || toDate(lock[0].approval_valid_until)! >= today) return null;
        const reason = 'Venció un documento o la inspección del vehículo.';
        await conn.execute(`UPDATE vehicles SET admission_status = 'EXPIRED', status_reason = ? WHERE id = ?`, [reason, v.id]);
        await conn.execute(
          `INSERT INTO vehicle_admission_events (vehicle_id, from_status, to_status, actor_id, actor_role, reason)
           VALUES (?, 'APPROVED', 'EXPIRED', 'SYSTEM', 'SYSTEM', ?)`, [v.id, reason]
        );
        await conn.execute(
          `INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES ('SYSTEM', 'SYSTEM', 'VEHICLE_EXPIRED', 'vehicle', ?, ?)`,
          [v.id, JSON.stringify({ validUntil: toDate(lock[0].approval_valid_until) })]
        );
        return suspendLinkedDrivers(conn, v.id, 'Unidad TAXI vencida: renueva el documento o la inspección.');
      });
      if (drivers) {
        expiredVehicles += 1;
        for (const d of drivers) {
          PushService.sendToUser(d, {
            title: 'Tu vehículo venció', body: 'Renueva el documento vencido en "Mis documentos" para volver a recibir viajes de taxi.',
            data: { type: 'VEHICLE_EXPIRED', vehicleId: v.id },
          }).catch(() => undefined);
        }
      }
    }

    const warnDays = await getNumberSetting('vehicle_expiry_warning_days', 15);
    const [soon] = await pool.query<RowDataPacket[]>(
      `SELECT v.id, v.approval_valid_until, vd.driver_id FROM vehicles v
       JOIN vehicle_drivers vd ON vd.vehicle_id = v.id AND vd.is_active = 1
       WHERE v.admission_status = 'APPROVED' AND v.approval_valid_until <= ?
         AND (v.expiry_warned_for IS NULL OR v.expiry_warned_for <> v.approval_valid_until)`,
      [addDays(today, warnDays)]
    );
    let warned = 0;
    for (const s of soon) {
      const until = toDate(s.approval_valid_until)!;
      const [res] = await pool.execute(
        `UPDATE vehicles SET expiry_warned_for = approval_valid_until WHERE id = ? AND (expiry_warned_for IS NULL OR expiry_warned_for <> approval_valid_until)`,
        [s.id]
      );
      if (!Number((res as { affectedRows?: number }).affectedRows)) continue;
      warned += 1;
      PushService.sendToUser(String(s.driver_id), {
        title: 'Tu vehículo vence pronto', body: `La habilitación de tu auto vence el ${until}. Renueva lo que falte antes de esa fecha.`,
        data: { type: 'VEHICLE_EXPIRING', vehicleId: s.id },
      }).catch(() => undefined);
    }
    return { expiredVehicles, expiredDocuments, warned };
  }

  static startSweeper(intervalMs = 60 * 60 * 1000) {
    if (VehicleExpiryService.timer) return;
    let running = false;
    VehicleExpiryService.timer = setInterval(async () => {
      if (running) return;
      running = true;
      try {
        await VehicleExpiryService.sweep();
      } catch (err) {
        console.error('[VEHICLE_EXPIRY] Barrido falló:', (err as Error).message);
      } finally {
        running = false;
      }
    }, intervalMs);
    VehicleExpiryService.timer.unref();
  }

  static stopSweeper() {
    if (VehicleExpiryService.timer) clearInterval(VehicleExpiryService.timer);
    VehicleExpiryService.timer = null;
  }
}
