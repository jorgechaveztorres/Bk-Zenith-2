# CORRECCIONES — guía para trasladar a producción

Este archivo está escrito para dárselo tal cual a tu Claude constructor.

**Para el constructor:** cada corrección de abajo ya está hecha y probada en la rama `correcciones/simulador` del repo `jorgechaveztorres/Bk-Zenith-2`, un commit por falla. Tu trabajo es llevar cada una a la rama de producción, en el orden de la tabla, sin cambiar nada más. Para cada una: mira el commit (`git show <commit>`), aplica el mismo cambio (o `git cherry-pick <commit>` si la rama de producción tiene los mismos archivos), y verifica con el simulador como se indica. Si un archivo es distinto en producción, aplica la idea, no el texto. No toques nada que no esté aquí.

## Orden

| # | Falla | Commit | Archivos de la app | Estado en `zenith/mysql-login` |
|---|-------|--------|--------------------|--------------------------------|
| 0a | GPS del motorizado bloqueado por el límite de llamadas | `a796a49` | `server/middlewares/security.middleware.ts` | ya aplicado |
| 0b | 6 fallas del día normal | `9632696` | `server/services/{ride,driver,dispatch,destination-change}.service.ts` + 3 pruebas SOS | ya aplicado |
| 1 | Pedidos y mensajes simultáneos dan "Error del servidor" | `96061db` | `server/services/{ride,chat,sos}.service.ts` | **nuevo** |
| 1b | Un motorizado recibe dos ofertas a la vez | `78e832c` | `server/config/mysql.ts`, `server/services/dispatch.service.ts` | **nuevo** |
| 2 | Propina sin tope y "por la app" sin cobro | `4bcc7b5` | `server/services/tip.service.ts` (+ `scripts/test-tips-mysql.ts`) | **nuevo** |
| 3 | Número de operación de Yape repetido | `089d1b0` | `server/services/topup.service.ts` (+ `scripts/test-wallet-mysql.ts`) | **nuevo** |
| — | Límite de intentos del código de recuperación | `1c6adda` | ninguno (solo el simulador) | falsa alarma, nada que trasladar |

Ninguna corrección necesita migración de base de datos. La 2 usa dos valores opcionales de `app_settings` (abajo).

## Cómo correr el simulador

```bash
# Base de pruebas vacía (NUNCA la de producción) y entorno falso del simulador:
# DB_NAME=zenith_sim, WHATSAPP_PROVIDER=console, etc. Ver scripts/sim/README.md
npx tsx scripts/sim/dia-normal.ts     # debe dar 134 OK, 0 fallas
npx tsx scripts/sim/al-limite.ts      # ver qué líneas deben quedar en PASS en cada corrección
```

En GitHub Actions corre solo al subir a `simulador/zenith` o `correcciones/simulador` (workflow "Simulador ZÉNITH").

---

## 0a. Límite de llamadas: el GPS del motorizado lo bloqueaba (`a796a49`, ya aplicado)

- **Síntoma:** a los ~4 minutos de un pedido, el motorizado empezaba a recibir "Demasiadas solicitudes" y el cliente dejaba de verlo moverse.
- **Causa:** 100 llamadas por IP cada 15 min para toda la API; la app manda GPS cada 2.5 s.
- **Cambio:** con sesión se cuenta por usuario (600/15 min), el GPS tiene su propio límite (1200/15 min por usuario), sin sesión sigue igual (100 por IP).
- **Prueba:** `scripts/sim/simulacion-trujillo.ts` (45 OK).

## 0b. Seis fallas del día normal (`9632696`, ya aplicado)

- Suspensión o bloqueo en pleno pedido: el GPS del pedido en curso se sigue aceptando.
- Traspaso por avería: al relevo se le cobra comisión solo por su tramo.
- "El conductor me pidió cancelar": un solo reporte por pasajero y viaje.
- Robo, accidente o emergencia médica: el motorizado queda desconectado hasta que él mismo se reconecte.
- Deuda sobre el límite: ya no recibe ni puede aceptar ofertas.
- Cambio de destino: se reinician los avisos de cercanía (1 km, 500 m, 100 m).
- **Prueba:** `scripts/sim/dia-normal.ts` (134 OK, 0 fallas).

---

## 1. Pedidos y mensajes simultáneos dan "Error del servidor" (`96061db`)

- **Síntoma:** dos clientes que piden en el mismo segundo: uno ve "Error del servidor. Intenta de nuevo." En el simulador fallaban 10 de 20 pares y 43 de 45 pedidos en ráfaga. Lo mismo con dos mensajes de chat a la vez.
- **Causa:** `requestRide`, `ChatService.send` y el SOS empezaban con `SELECT ... FROM idempotency_keys WHERE idem_key = ? FOR UPDATE` sobre una clave que todavía no existe. En MariaDB (REPEATABLE READ) eso toma un candado de hueco; dos transacciones toman el mismo hueco, las dos intentan insertar y MariaDB corta una con `ER_LOCK_DEADLOCK` → 500.
- **Cambio:**
  - `server/services/ride.service.ts` (`requestRide`): la primera consulta pasa a ser `SELECT full_name, phone, is_blocked, blocked_until, pending_debt FROM users WHERE id = ? FOR UPDATE` (pone en fila los toques del mismo cliente); la lectura de `idempotency_keys` va **sin** `FOR UPDATE`; el `INSERT INTO idempotency_keys` atrapa `ER_DUP_ENTRY` y responde 409.
  - `server/services/chat.service.ts` (`send`): primero `SELECT ... FROM rides WHERE id = ? FOR UPDATE`, después la lectura simple de `idempotency_keys`, y el mismo manejo de `ER_DUP_ENTRY` → 409.
  - `server/services/sos.service.ts`: `SELECT id FROM users WHERE id = ? FOR UPDATE` antes de la lectura simple de la clave, y `ER_DUP_ENTRY` → 409.
- **Prueba (al-limite.ts, escenas A y B):** deben quedar en PASS
  - "dos clientes piden en el mismo segundo (10 veces): ninguno ve "Error del servidor""
  - "45 pedidos al mismo tiempo: ninguno termina en error del servidor"
  - "el mismo mensaje de chat reenviado 3 veces: sin error del servidor" y "…llega una sola vez"
  - y en el log no debe aparecer `ER_LOCK_DEADLOCK`.

## 1b. Un motorizado recibe dos ofertas a la vez (`78e832c`)

Apareció al corregir la 1: cuando los 45 pedidos entran de verdad, el despacho choca consigo mismo. **Trasládala junto con la 1.**

- **Síntoma:** con muchos pedidos a la vez, a un mismo motorizado le llegan dos ofertas juntas.
- **Causa:** dos despachos eligen al mismo motorizado porque la consulta de candidatos no ve la oferta que el otro despacho aún no confirma.
- **Cambio:**
  - `server/config/mysql.ts`: `withTransaction(fn, opts)` acepta `{ isolation: 'READ COMMITTED' }` y hace `SET TRANSACTION ISOLATION LEVEL ...` antes de empezar. Sin el segundo argumento todo queda igual que antes.
  - `server/services/dispatch.service.ts` (`runDispatchCycle`): la consulta de candidatos trae hasta 5 (`LIMIT 5`); por cada uno, `SELECT driver_id FROM drivers_online WHERE driver_id = ? AND status = 'AVAILABLE' FOR UPDATE` y luego se vuelve a mirar si tiene una oferta `OFFERED` viva; si la tiene, pasa al siguiente. La transacción del despacho se llama con `{ isolation: 'READ COMMITTED' }`.
- **Prueba (al-limite.ts, escena A):** "ningún motorizado tiene dos ofertas a la vez" en PASS, y "en hora punta se entregan al menos 40 de 45 pedidos" sigue en PASS (dio 45 de 45).

## 2. Propina sin tope y "por la app" sin cobro (`4bcc7b5`)

- **Síntoma:** un cliente podía dejar una propina "por la app" de S/ 5,000. Se sumaba a lo que Zénith le deposita al motorizado el lunes (`wallets.tip_custody_pending`), y nadie le cobraba ese dinero al cliente.
- **Causa:** `TipService.giveTip` solo exigía monto > 0, y no existe ningún cobro al cliente para la propina en custodia.
- **Cambio (`server/services/tip.service.ts`):**
  - tope por propina: `app_settings.tip_max_amount` (S/ 50 si no existe la fila); más de eso → 400.
  - la propina "por la app" (`CUSTODY`) se rechaza con 400 ("Por ahora la propina se da en mano…") salvo que `app_settings.tip_custody_enabled = 1`. La propina en mano (`DIRECT`) sigue igual.
- **Decisión de negocio, a revisar por Kike:** la custodia queda apagada porque hoy Zénith la pagaría de su bolsillo. Para encenderla cuando exista el cobro: `INSERT INTO app_settings (setting_key, setting_value) VALUES ('tip_custody_enabled','1')`. Para cambiar el tope: `tip_max_amount`. El botón "Por la app (se la pagamos el lunes)" de `src/components/app/TipScreen.tsx` sigue visible y muestra el mensaje de error; si se prefiere, se puede ocultar (no está hecho en esta rama).
- **Prueba (al-limite.ts, escena F):** "una propina "por la app" de S/ 5,000 se rechaza" en PASS.

## 3. Número de operación de Yape repetido (`089d1b0`)

- **Síntoma:** otro motorizado, o el mismo después de que se le acreditó, podía pedir una recarga con un número de operación ya usado. El admin veía dos pedidos por un solo pago.
- **Causa:** `TopupService.createRequest` solo impedía dos recargas pendientes del mismo motorizado; no revisaba el número de operación.
- **Cambio (`server/services/topup.service.ts`):** el número se guarda sin espacios; si ya existe en una recarga que no esté `REJECTED` (de cualquier motorizado) → 409 "Ese número de operación ya se usó…". Dos envíos del mismo número al mismo tiempo se ponen en fila con `GET_LOCK`, sin migración. Una recarga rechazada sí se puede volver a mandar con su número.
- **Prueba (al-limite.ts, escena G):** en PASS
  - "otro motorizado no puede pedir recarga con el mismo número de operación de Yape"
  - "el mismo motorizado no puede reusar un número de operación ya acreditado"

## Falsa alarma: límite de intentos del código de recuperación (`1c6adda`)

El primer informe decía que el contador de intentos del código de "olvidé mi clave" no se guardaba. Era un error del simulador: mandaba códigos de 6 números y los de WhatsApp tienen 4, así que el servidor los rechazaba por formato sin contarlos. El servidor ya cumple: 3 intentos y el número queda bloqueado 60 minutos, guardado fuera de la transacción (`server/services/whatsapp.service.ts`, `consumeWhatsappCode`). **No hay nada que trasladar.** Prueba: escena L, "tras 6 códigos equivocados (máximo 3) el código de recuperación queda bloqueado" en PASS.

---

## Resultado en esta rama

- Día normal: 134 OK, 0 fallas.
- Trujillo: 45 OK, 0 fallas.
- Al límite: 84 PASS, 19 FAIL (antes 75 / 28). Las 19 que quedan son las fallas altas, medias y bajas que aún no se tocan: rutas agrupadas, propinas que regalan puntos, pedido propio del motorizado, comida que no sale del restaurante, GPS falso, cobertura, bloqueo de cuenta por claves, JSON roto y latitud 999.
- `scripts/test-tips-mysql.ts` y `scripts/test-wallet-mysql.ts` tienen las pruebas nuevas, pero esas dos pruebas por módulo ya fallaban antes de estos cambios (usan el registro y el GPS viejos), así que la verificación real es el simulador.
