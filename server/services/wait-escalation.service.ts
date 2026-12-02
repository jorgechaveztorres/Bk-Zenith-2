/**
 * ZÉNITH — Espera del cliente en el punto de recojo (audit #1): cuando el motorizado
 * llega (WAITING_FOR_OTP) y el cliente no aparece, hay una espera de 10 min con el
 * tiempo restante visible y, al vencer, un escalamiento automático a soporte.
 *
 * No agrega temporizador propio: usa `rides.pickup_arrived_at`, que ride.service.ts
 * ya graba al llegar al recojo (no se toca ride.service.ts). El "reloj" siempre se
 * calcula en el servidor con TIMESTAMPDIFF contra NOW(3) de MySQL — nunca con la hora
 * del dispositivo — así que recargas/reconexiones no lo reinician (#9).
 *
 * No cancela el pedido ni sanciona a nadie (eso lo decide soporte aparte, con las
 * herramientas que ya existen: cancelRide pre-recojo, Módulo 2 si ya es post-recojo).
 * Este servicio solo registra la llegada -> espera -> escalamiento -> resolución.
 */
import crypto from 'crypto';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { withTransaction, getPool } from '../config/mysql';
import { HttpError } from './http-error';
import { getNumberSetting } from './settings.service';
import { notify } from '../realtime/bus';
import { AdminService } from './admin.service';

export interface WaitStatusView {
  waiting: boolean;            // true solo mientras status === WAITING_FOR_OTP
  arrivedAt: string | null;    // pickup_arrived_at
  waitMinutes: number;         // umbral configurado (para que la UI calcule si hace falta)
  remainingSeconds: number | null; // null si no aplica (aún no llega o ya no está esperando)
  escalated: boolean;
}

export interface WaitEscalationView {
  id: string;
  rideId: string;
  status: 'PENDING' | 'RESOLVED';
  resolutionNote: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
}

const toIso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : v ? String(v) : null);

const toView = (r: RowDataPacket): WaitEscalationView => ({
  id: String(r.id),
  rideId: String(r.ride_id),
  status: r.status as 'PENDING' | 'RESOLVED',
  resolutionNote: r.resolution_note ?? null,
  resolvedBy: r.resolved_by ?? null,
  resolvedAt: toIso(r.resolved_at),
  createdAt: toIso(r.created_at) || '',
});

const cleanText = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;

/** Auditoría de ride (misma tabla que usan ride.service.ts / cancellation.service.ts / sos.service.ts). */
const rideEvent = async (
  conn: PoolConnection, rideId: string, actorRole: 'SOLICITANTE' | 'MOTORIZADO' | 'SYSTEM' | 'ADMIN',
  actorId: string, action: string, result = 'OK'
) => {
  await conn.execute(
    'INSERT INTO operational_events (ride_id, actor_role, actor_id, action, result) VALUES (?, ?, ?, ?, ?)',
    [rideId, actorRole, actorId, action, result]
  );
};

const adminAudit = async (
  conn: PoolConnection, adminId: string, action: string, targetId: string, details: Record<string, unknown>
) => {
  await conn.execute(
    'INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)',
    [adminId, 'ADMIN', action, 'wait_escalation', targetId, JSON.stringify(details)]
  );
};

/**
 * Si el pedido sigue WAITING_FOR_OTP y ya se cumplieron los minutos de espera, crea
 * el escalamiento (una sola vez por pedido, protegido contra concurrencia con el
 * lock de la fila del pedido + UNIQUE(ride_id)).
 */
const escalateIfDue = async (rideId: string): Promise<void> => {
  const waitMinutes = await getNumberSetting('customer_wait_escalation_minutes', 10);
  let isNewEscalation = false;
  await withTransaction(async (conn) => {
    const [rideRows] = await conn.query<RowDataPacket[]>(
      `SELECT status, pickup_arrived_at, TIMESTAMPDIFF(SECOND, pickup_arrived_at, NOW(3)) AS elapsed
       FROM rides WHERE id = ? FOR UPDATE`, [rideId]
    );
    const ride = rideRows[0];
    if (!ride || ride.status !== 'WAITING_FOR_OTP' || ride.pickup_arrived_at === null) return;
    if (Number(ride.elapsed) < waitMinutes * 60) return;

    const [existing] = await conn.query<RowDataPacket[]>(
      'SELECT id FROM wait_escalations WHERE ride_id = ?', [rideId]
    );
    if (existing[0]) return; // ya escalado antes: no duplicar

    const id = crypto.randomUUID();
    try {
      await conn.execute('INSERT INTO wait_escalations (id, ride_id) VALUES (?, ?)', [id, rideId]);
    } catch (err) {
      // Carrera con otra llamada concurrente que insertó primero: UNIQUE(ride_id) lo protege, se ignora.
      if ((err as { code?: string }).code === 'ER_DUP_ENTRY') return;
      throw err;
    }
    await rideEvent(conn, rideId, 'SYSTEM', 'system', 'WAIT_ESCALATED_TO_SUPPORT');
    isNewEscalation = true;
  });

  // Avisar a soporte DESPUÉS de confirmar en la base, y solo si es un escalamiento nuevo
  // (protegido además por UNIQUE(ride_id): nunca se vuelve a avisar por el mismo pedido).
  if (isNewEscalation) {
    const adminIds = await AdminService.listAdminIds();
    notify(adminIds.map((adminId) => ({ userId: adminId, event: { type: 'wait_escalation' as const, rideId } })));
  }
};

export class WaitEscalationService {
  /** Para cliente y motorizado: cuánto falta, usando SIEMPRE el reloj del servidor. */
  static async status(rideId: string, userId: string): Promise<WaitStatusView> {
    const pool = getPool();
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT passenger_id, driver_id, status, pickup_arrived_at,
              TIMESTAMPDIFF(SECOND, pickup_arrived_at, NOW(3)) AS elapsed
       FROM rides WHERE id = ?`, [rideId]
    );
    const ride = rows[0];
    if (!ride) throw new HttpError(404, 'Pedido no encontrado.');
    const isPassenger = ride.passenger_id === userId;
    const isDriver = ride.driver_id === userId;
    if (!isPassenger && !isDriver) throw new HttpError(403, 'No puedes ver este pedido.');

    const waitMinutes = await getNumberSetting('customer_wait_escalation_minutes', 10);
    const waiting = ride.status === 'WAITING_FOR_OTP' && ride.pickup_arrived_at !== null;

    if (waiting && Number(ride.elapsed) >= waitMinutes * 60) {
      await escalateIfDue(rideId); // por si nadie más lo barrió todavía (reconexión, primera consulta tras vencer, etc.)
    }

    const [escRows] = await pool.query<RowDataPacket[]>('SELECT id FROM wait_escalations WHERE ride_id = ?', [rideId]);

    return {
      waiting,
      arrivedAt: toIso(ride.pickup_arrived_at),
      waitMinutes,
      remainingSeconds: waiting ? Math.max(0, waitMinutes * 60 - Number(ride.elapsed)) : null,
      escalated: !!escRows[0],
    };
  }

  /** Barrido periódico (igual que DispatchService.sweep): revisa todos los pedidos en espera vencida. */
  static async sweep(): Promise<number> {
    const waitMinutes = await getNumberSetting('customer_wait_escalation_minutes', 10);
    const [rows] = await getPool().query<RowDataPacket[]>(
      `SELECT r.id FROM rides r
       LEFT JOIN wait_escalations w ON w.ride_id = r.id
       WHERE r.status = 'WAITING_FOR_OTP' AND r.pickup_arrived_at IS NOT NULL
         AND TIMESTAMPDIFF(SECOND, r.pickup_arrived_at, NOW(3)) >= ? AND w.id IS NULL
       LIMIT 100`, [waitMinutes * 60]
    );
    for (const r of rows) {
      try {
        await escalateIfDue(String(r.id));
      } catch (err) {
        console.error('[WAIT_ESCALATION] Error en barrido:', (err as Error).message);
      }
    }
    return rows.length;
  }

  private static timer: NodeJS.Timeout | null = null;

  /** Igual patrón que DispatchService.startSweeper: barrido automático en el servidor real. */
  static startSweeper(intervalMs = 15_000) {
    if (WaitEscalationService.timer) return;
    let running = false;
    WaitEscalationService.timer = setInterval(async () => {
      if (running) return;
      running = true;
      try {
        await WaitEscalationService.sweep();
      } catch (err) {
        console.error('[WAIT_ESCALATION] Barrido falló:', (err as Error).message);
      } finally {
        running = false;
      }
    }, intervalMs);
    WaitEscalationService.timer.unref();
  }

  static stopSweeper() {
    if (WaitEscalationService.timer) clearInterval(WaitEscalationService.timer);
    WaitEscalationService.timer = null;
  }

  // ------------------------------------------------------------ Soporte (panel admin existente)
  static async list(status?: 'PENDING' | 'RESOLVED'): Promise<WaitEscalationView[]> {
    const pool = getPool();
    const [rows] = status
      ? await pool.query<RowDataPacket[]>('SELECT * FROM wait_escalations WHERE status = ? ORDER BY created_at ASC', [status])
      : await pool.query<RowDataPacket[]>(`SELECT * FROM wait_escalations ORDER BY status ASC, created_at ASC`);
    return rows.map(toView);
  }

  static async resolve(escalationId: string, adminId: string, note: unknown): Promise<WaitEscalationView> {
    return withTransaction(async (conn) => {
      const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM wait_escalations WHERE id = ? FOR UPDATE', [escalationId]);
      const row = rows[0];
      if (!row) throw new HttpError(404, 'Escalamiento no encontrado.');
      if (row.status === 'RESOLVED') throw new HttpError(409, 'Este escalamiento ya fue atendido.');

      const cleanNote = cleanText(note, 500) ?? null;
      await conn.execute(
        `UPDATE wait_escalations SET status = 'RESOLVED', resolved_by = ?, resolved_at = NOW(3), resolution_note = ? WHERE id = ?`,
        [adminId, cleanNote, escalationId]
      );
      await adminAudit(conn, adminId, 'WAIT_ESCALATION_RESOLVED', escalationId, { rideId: row.ride_id, note: cleanNote });
      await rideEvent(conn, String(row.ride_id), 'ADMIN', adminId, 'WAIT_ESCALATION_RESOLVED_BY_SUPPORT');

      const [r2] = await conn.query<RowDataPacket[]>('SELECT * FROM wait_escalations WHERE id = ?', [escalationId]);
      return toView(r2[0]);
    });
  }
}
