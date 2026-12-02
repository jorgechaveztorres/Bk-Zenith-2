/**
 * ZÉNITH — Registro de presencia WebSocket (en memoria).
 *
 * Objetivo único: permitir que PushService.sendToUser() evite enviar una notificación
 * push cuando el usuario ya tiene una conexión WebSocket activa (RealtimeHub ya le
 * entregará el mismo evento al instante por ese canal). Así se cumple "no duplicar
 * notificaciones" sin tocar la lógica de cada evento individual.
 *
 * No reemplaza a RealtimeHub.byUser (eso sigue siendo la fuente de verdad para el
 * envío real); este módulo es solo un contador de conexiones por usuario, independiente,
 * para que push.service.ts no necesite importar ni acoplarse a la clase RealtimeHub.
 */
const onlineCounts = new Map<string, number>();

/** Llamar cuando una conexión WebSocket autentica como `userId`. */
export const markOnline = (userId: string): void => {
  onlineCounts.set(userId, (onlineCounts.get(userId) || 0) + 1);
};

/** Llamar cuando esa conexión se cierra. */
export const markOffline = (userId: string): void => {
  const current = onlineCounts.get(userId) || 0;
  if (current <= 1) onlineCounts.delete(userId);
  else onlineCounts.set(userId, current - 1);
};

/** true si el usuario tiene al menos una conexión WebSocket activa en este proceso. */
export const isOnline = (userId: string): boolean => (onlineCounts.get(userId) || 0) > 0;
