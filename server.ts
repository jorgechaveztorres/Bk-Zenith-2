import express from "express";
import path from "path";
import { createApp } from "./server/app";
import { DispatchService } from "./server/services/dispatch.service";
import { WaitEscalationService } from "./server/services/wait-escalation.service";
import { ScheduledTaxiService } from "./server/services/scheduled-taxi.service";
import { DriverRewardsService } from "./server/services/driver-rewards.service";
import { VehicleExpiryService } from "./server/services/vehicle-expiry.service";
import { RealtimeHub, realtimePaths } from "./server/realtime/hub";
import { assertEnvOrExit } from "./server/config/env-check";
import { logger } from "./server/services/logger.service";
import { closePool } from "./server/config/mysql";

// Validación de entorno ANTES de tocar la base de datos o levantar el servidor:
// si falta algo obligatorio, el proceso termina aquí con un mensaje claro (solo
// nombres de variables, nunca valores) en vez de arrancar a medias.
assertEnvOrExit((level, message, meta) => logger[level](message, meta));

let httpServer: ReturnType<express.Express["listen"]> | undefined;
let shuttingDown = false;

/** Cierre controlado: deja de aceptar conexiones, cierra sweepers y el pool de MySQL, y recién entonces sale. */
const gracefulShutdown = async (exitCode: number) => {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    DispatchService.stopSweeper();
    WaitEscalationService.stopSweeper();
    ScheduledTaxiService.stopSweeper();
    DriverRewardsService.stopSweeper();
    VehicleExpiryService.stopSweeper();
    if (httpServer) await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
    await closePool();
  } catch (err) {
    logger.error('shutdown_error', { error: (err as Error).message });
  } finally {
    process.exit(exitCode);
  }
};

// Nunca ocultar un fallo ni seguir en un estado inconsistente: se registra completo
// (con pila) y se cierra el proceso de forma controlada. En cPanel/Passenger el
// proceso se reinicia automáticamente tras salir.
process.on('unhandledRejection', (reason) => {
  logger.error('unhandled_rejection', {
    error: reason instanceof Error ? reason.message : String(reason),
    stack: reason instanceof Error ? reason.stack : undefined,
  });
  void gracefulShutdown(1);
});

process.on('uncaughtException', (err) => {
  logger.error('uncaught_exception', { error: err.message, stack: err.stack });
  void gracefulShutdown(1);
});

process.on('SIGTERM', () => void gracefulShutdown(0));
process.on('SIGINT', () => void gracefulShutdown(0));

async function startServer() {
  const app = createApp();
  const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    // Import dinámico: en producción (cPanel) no hace falta instalar vite.
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    // Express 4: '*' (el patrón '*all' era de Express 5 y nunca coincidía).
    // Las rutas /api/ desconocidas responden 404 en JSON, no la página web.
    app.get('*', (req, res) => {
      if (req.path.includes('/api/')) {
        return res.status(404).json({ success: false, message: 'Ruta no encontrada.' });
      }
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // Barrido de despacho (ofertas vencidas -> siguiente motorizado). Solo si hay MySQL configurado.
  if (process.env.DB_NAME) DispatchService.startSweeper();
  // Barrido de espera en el recojo (10 min sin el cliente -> escalamiento a soporte).
  if (process.env.DB_NAME) WaitEscalationService.startSweeper();
  // Barrido de reservas TAXI programadas (T-45 asignación / T-30 aviso "sin conductor").
  if (process.env.DB_NAME) ScheduledTaxiService.startSweeper();
  // Barrido semanal de recompensas (racha sin cancelar -> +50 puntos).
  if (process.env.DB_NAME) DriverRewardsService.startSweeper();
  // Barrido de vencimientos de vehículos TAXI (documentos, inspección, aviso previo).
  if (process.env.DB_NAME) VehicleExpiryService.startSweeper();

  httpServer = app.listen(PORT, "0.0.0.0", () => {
    console.log(`Zénith Backend Server running on http://localhost:${PORT}`);
  });

  // Tiempo real: avisos al instante por WebSocket (la app sigue funcionando sin él).
  new RealtimeHub(realtimePaths()).attach(httpServer);
}

startServer();
