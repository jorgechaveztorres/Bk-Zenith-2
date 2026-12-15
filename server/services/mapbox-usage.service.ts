/**
 * ZÉNITH — Freno de gasto para Mapbox.
 *
 * Antes de CADA llamada real a Mapbox (nunca de las que salen de caché),
 * se reserva un cupo del día en la tabla api_usage_counters. Si el día ya
 * llegó a su límite (configurable en app_settings, panel de Ajustes, sin
 * tocar código), se corta ahí: ese servicio deja de llamar a Mapbox hasta
 * el día siguiente. El resto de la app sigue funcionando normal.
 */
import type { RowDataPacket } from 'mysql2/promise';
import { getPool } from '../config/mysql';
import { getNumberSetting } from './settings.service';
import { HttpError } from './http-error';

type Gate = (provider: string, capSettingKey: string, defaultCap: number) => Promise<void>;

const realGate: Gate = async (provider, capSettingKey, defaultCap) => {
  const cap = await getNumberSetting(capSettingKey, defaultCap);
  // OJO: LAST_INSERT_ID() es por-conexión. Con pool.execute/pool.query sueltos,
  // cada sentencia puede salir por una conexión distinta del pool y dar un
  // contador incorrecto (se vio al probarlo). Por eso aquí se toma UNA sola
  // conexión para las dos sentencias.
  const conn = await getPool().getConnection();
  try {
    await conn.execute(
      `INSERT INTO api_usage_counters (provider, usage_day, call_count) VALUES (?, CURDATE(), 1)
       ON DUPLICATE KEY UPDATE call_count = call_count + 1`,
      [provider],
    );
    const [rows] = await conn.query<RowDataPacket[]>(
      'SELECT call_count FROM api_usage_counters WHERE provider = ? AND usage_day = CURDATE()',
      [provider],
    );
    const count = Number(rows[0]?.call_count || 0);

    if (count > cap) {
      // No se llegó a gastar: se revierte para que el contador refleje llamadas reales a Mapbox.
      await conn.execute(
        `UPDATE api_usage_counters SET call_count = GREATEST(call_count - 1, 0) WHERE provider = ? AND usage_day = CURDATE()`,
        [provider],
      );
      throw new HttpError(503, 'Este servicio de mapas alcanzó su límite diario de uso. Intenta más tarde.');
    }
  } finally {
    conn.release();
  }
};

let gate: Gate = realGate;

/** Solo para pruebas con fetch mockeado (sin base de datos real): reemplaza o restaura el freno real. */
export const setMapboxUsageGate = (fn: Gate | null): void => {
  gate = fn ?? realGate;
};

export const reserveMapboxCall: Gate = (provider, capSettingKey, defaultCap) =>
  gate(provider, capSettingKey, defaultCap);

// ---------------------------------------------------------------- Consulta sin gastar cupo
type Peek = (provider: string, capSettingKey: string, defaultCap: number) => Promise<boolean>;

/** true si el servicio ya usó todo su cupo de hoy. No suma nada al contador. */
const realPeek: Peek = async (provider, capSettingKey, defaultCap) => {
  const cap = await getNumberSetting(capSettingKey, defaultCap);
  const [rows] = await getPool().query<RowDataPacket[]>(
    'SELECT call_count FROM api_usage_counters WHERE provider = ? AND usage_day = CURDATE()',
    [provider],
  );
  return Number(rows[0]?.call_count || 0) >= cap;
};

let peek: Peek = realPeek;

/** Solo para pruebas sin base de datos: reemplaza o restaura la consulta real. */
export const setUsageCapPeek = (fn: Peek | null): void => {
  peek = fn ?? realPeek;
};

export const isDailyCapReached: Peek = (provider, capSettingKey, defaultCap) =>
  peek(provider, capSettingKey, defaultCap);
