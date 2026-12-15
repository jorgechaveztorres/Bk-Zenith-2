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
| 4 | Un motorizado recibe su propio pedido | `8ae1c4e` | `server/services/dispatch.service.ts` | **nuevo** |
| 5a | Ruta agrupada ofrecida a quien la pidió o a un motorizado con deuda | `b2df477` | `server/services/zenith-route.service.ts` | **nuevo** |
| 5b | Paradas de ruta marcadas lejos, parada inexistente, ruta "completada" en 0 s | `b749354` | `server/services/zenith-route.service.ts` (+ `scripts/test-zenith-route-mysql.ts`) | **nuevo** |
| 6 | Espera de ruta cobrada dos veces o sin haber llegado | `d86e5d8` | `server/services/zenith-route.service.ts` | **nuevo** |
| 7 | Propinas mínimas o sin confirmar regalan puntos y viajes gratis | `8867c5b` | `server/services/tip.service.ts` (+ `scripts/sim/al-limite.ts`) | **nuevo** |
| 8 | Pedido de comida con una cotización que no sale del restaurante | `f009a73` | `server/routes/restaurants.routes.ts` | **nuevo** |
| 9 | Una cotización sirve para otro pedido tras cancelar | `7ee6441` | `server/services/ride.service.ts` + **migración 032** | **nuevo** |
| 10 | Viajes fuera de la ciudad (Trujillo–Lima) | `7ce3c14` | `server/services/{geo,ride,scheduled-taxi}.service.ts`, `server/routes/{pricing,taxi}.routes.ts` | **nuevo** |
| 11 | Reserva de taxi con latitud 999 da "Error del servidor" | `1fa62fc` | `server/services/scheduled-taxi.service.ts` | **nuevo** |
| 12 | JSON roto da "Error del servidor" | `f119928` | `server/middlewares/error.middleware.ts` | **nuevo** |
| 13 | GPS falso: salto de 10 km en un segundo | `f2ff5de` | `server/services/driver.service.ts` (+ simulador y 5 pruebas por módulo) | **nuevo** |
| 14 | Claves equivocadas desde muchas IPs | `0df6ea5` | `server/services/auth.service.ts` + **migración 033** (+ `scripts/sim/al-limite.ts`) | **nuevo** |
| 10b | Cobertura recortada: Virú y Chocope quedan fuera | `5216c06` | `server/services/geo.service.ts` (+ `scripts/sim/al-limite.ts`) | **nuevo** (aplícala junto con la 10) |
| 15 | Solo Trujillo atiende pedidos; servicios por ciudad | `34b52e6` | `server/config/cities.config.ts`, `server/services/geo.service.ts` | **nuevo** (después de la 10b) |
| 16 | Moto dentro de la ciudad, taxi hacia todo el Perú | `631c294` | `server/config/countries.config.ts` (nuevo), `server/services/{geo,ride,scheduled-taxi}.service.ts`, `server/routes/{pricing,taxi}.routes.ts` (+ simulador) | **nuevo** |
| 17 | Tarifa del taxi fuera de la ciudad y tope de km | `925e71a` | `server/services/{pricing,scheduled-taxi}.service.ts`, `server/routes/taxi.routes.ts` (+ simulador) | **nuevo** |
| 18 | Aviso al conductor de viaje fuera de la ciudad | `bf03211` + `f2c30c7` | `server/services/driver.service.ts`, `src/api/types.ts`, `src/components/app/DriverHome.tsx` | **nuevo** |
| 19 | Buscador de direcciones para todo el Perú (taxi) | `e91a74d` | `server/services/geocode.service.ts`, `server/routes/geo.routes.ts`, `src/api/endpoints.ts` | **nuevo** |

Las correcciones 9 y 14 traen migración: `database/migrations/032_quote_once.sql` y `database/migrations/033_login_lock.sql`. Las dos se pueden correr más de una vez sin daño. **Córrelas en producción antes de subir el código de la 9 y la 14**: el código de la 14 lee columnas nuevas y sin la migración el login daría error. Las demás no tocan la base. La 2, la 7, la 13, la 14 y la 17 usan valores opcionales de `app_settings` (abajo); si no existen, se usan los valores por defecto. **La 17 tiene valores que debe fijar Kike** antes de abrir los viajes fuera de la ciudad (sección 17).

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

## Fallas altas

### 4. Un motorizado recibe su propio pedido (`8ae1c4e`)

- **Síntoma:** un motorizado conectado que hace un pedido se lo ofrecen a él mismo; al "entregárselo" gana +15 puntos de premio.
- **Causa:** la consulta de candidatos de `DispatchService.runDispatchCycle` no excluía al cliente del pedido.
- **Cambio (`server/services/dispatch.service.ts`):** se agrega `AND d.driver_id <> ?` con `ride.passenger_id` en la consulta de candidatos (el parámetro va antes de `rideId`).
- **Prueba (al-limite.ts, escena G):** "un motorizado que hace un pedido no recibe su propio pedido" en PASS.

### 5a. Ruta agrupada ofrecida a quien la pidió o a un motorizado con deuda (`b2df477`)

- **Síntoma:** la ruta agrupada se le ofrecía al mismo motorizado que la pidió y a uno bloqueado por deuda.
- **Causa:** `ZenithRouteService.offerNext` tiene su propia consulta de candidatos y no repetía los filtros del despacho normal.
- **Cambio (`server/services/zenith-route.service.ts`, `offerNext`):** se lee `requester_id` de la ruta y la consulta agrega `AND d.driver_id <> ?` (solicitante) y `AND NOT EXISTS (SELECT 1 FROM wallets w WHERE w.driver_id = d.driver_id AND w.cash_debt > ?)` con `wallet_debt_limit` (S/ 2 por defecto, igual que el despacho).
- **Prueba (escena E):** "un motorizado bloqueado por deuda NO recibe rutas agrupadas" y "un motorizado que pide una ruta no se la ofrece a sí mismo" en PASS.

### 5b. Paradas marcadas lejos, parada inexistente, ruta completada en 0 s (`b749354`)

- **Síntoma:** el motorizado marcaba "entregado" en una parada estando a 3 km; una ruta de 4 paradas quedaba "completada" en 0 segundos (+30 puntos); la parada 99 respondía 200; un segundo "llegué" reiniciaba el reloj de espera.
- **Causa:** `arrive`, `delivered` y `notDelivered` de la ruta no miraban el GPS ni si la parada existía.
- **Cambio (`server/services/zenith-route.service.ts`):**
  - `lockStop(conn, routeId, seq)`: bloquea la parada y responde 404 si no existe.
  - `assertAtStop(conn, driverId, stop)`: la última ubicación del motorizado en `drivers_online` debe estar a menos de 150 m de la parada (el mismo candado que un pedido normal).
  - `arrive`: no aplica al recojo, rechaza una parada ya cerrada y solo pone el reloj de espera la primera vez.
- **Ojo para la app:** el motorizado ahora tiene que estar en cada parada para marcarla; la app ya manda el GPS, no hay que cambiar pantallas.
- **Prueba:** escena E, "marcar "entregado" en la parada 2 estando a … m de ella se rechaza", "llegar a una parada que no existe (99) responde 404" y "una ruta de 4 paradas no se puede "completar" en segundos…" en PASS. `scripts/test-zenith-route-mysql.ts` (ahora mueve al motorizado a cada parada): 25 OK, 0 fallas.

### 6. Espera de ruta cobrada dos veces o sin haber llegado (`d86e5d8`)

- **Síntoma:** un segundo "entregado" en la misma parada volvía a sumar la espera (S/ 1 → S/ 2); "cliente no salió" sin haber marcado la llegada cobraba al cliente la espera máxima de 5 min.
- **Causa:** `delivered` no revisaba si la parada ya estaba cerrada; `notDelivered` usaba 5 min de espera cuando no había `wait_started_at`.
- **Cambio (`server/services/zenith-route.service.ts`):** cerrar una parada ya cerrada responde 409; "cliente no salió" exige haber marcado la llegada (400 si no) y cobra solo la espera real, con el mismo tope de 5 min.
- **Prueba (escena E):** "marcar dos veces "entregado" la misma parada no cobra la espera dos veces" y ""cliente no salió" en la parada 3 sin haber llegado ni esperado no le cobra espera al cliente" en PASS.

### 7. Propinas mínimas o sin confirmar regalan puntos (`8867c5b`)

- **Síntoma:** una propina de S/ 0.01 le daba al motorizado +10 puntos de premio; una propina "en mano" de S/ 30 que nadie pagó le daba al cliente 300 puntos y un viaje gratis al instante.
- **Causa:** `TipService.giveTip` no tenía mínimo y sumaba los puntos del cliente sin que nadie confirmara la propina en mano.
- **Cambio (`server/services/tip.service.ts`):**
  - mínimo por propina: `app_settings.tip_min_amount` (S/ 1 por defecto).
  - propina en mano (`DIRECT`): el cliente suma sus puntos cuando el motorizado toca "Agradecer" (`thankTip`), que pasa a ser su confirmación de que la recibió. La propina por la app (`CUSTODY`, apagada por la corrección 2) suma al instante, como antes.
  - la suma de puntos y del viaje gratis al cruzar 300 quedó en una función (`addPassengerPoints`) usada por los dos casos.
- **Decisión de negocio, a revisar por Kike:** el botón "Agradecer" de `src/components/app/DriverTips.tsx` ahora también confirma la propina; se puede renombrar (por ejemplo "Recibida, gracias"), no está hecho en esta rama.
- **Prueba (escena F):** "una propina de S/ 0.01 no le regala 10 puntos…", "una propina "en mano" de S/ 30 que nadie confirma no le regala un viaje gratis…" y el nuevo "cuando el motorizado confirma ("Agradecer") la propina en mano, el cliente sí recibe sus puntos" en PASS.

### 8. Pedido de comida con una cotización que no sale del restaurante (`f009a73`)

- **Síntoma:** se podía pedir comida con una cotización que salía de Huanchaco (10 km); el pedido se creaba y el motorizado iba a recoger allá.
- **Causa:** `POST /api/restaurants/:id/orders` no comparaba el origen de la cotización con la ubicación del restaurante.
- **Cambio (`server/routes/restaurants.routes.ts`):** el origen de la cotización debe estar a menos de 300 m del restaurante (margen por el pin del mapa); si no, 400 "La cotización no sale del restaurante. Vuelve a cotizar desde el restaurante." La firma de la cotización la sigue revisando `requestRide`, así que el origen no se puede inventar.
- **Prueba (escena D):** "una cotización que no sale del restaurante (sale de Huanchaco, a 10 km) no sirve para pedir comida" en PASS.

---

## Fallas medias y bajas

### 9. Una cotización sirve para otro pedido tras cancelar (`7ee6441`)

- **Síntoma:** el cliente pedía, cancelaba y volvía a pedir con la misma cotización (otra clave de reintento). El precio quedaba congelado aunque la demanda hubiera subido.
- **Causa:** `requestRide` solo miraba la clave de reintento (`idempotency_keys`), no si la cotización ya tenía un pedido.
- **Cambio (`server/services/ride.service.ts`):** antes de crear el pedido se busca `rides.quote_id`; si ya existe → 409 "Esta cotización ya se usó. Vuelve a cotizar." Los reintentos con la misma clave siguen devolviendo el mismo pedido, como antes.
- **Migración 032:** índice `idx_rides_quote_id` para que esa búsqueda sea instantánea.
- **Para la app:** si la app vuelve a pedir tras cancelar, tiene que cotizar de nuevo (si hoy reusa la cotización, mostrará el mensaje).
- **Prueba (escena C):** "una cotización ya usada no sirve para un segundo pedido (precio congelado)" en PASS.

### 10. Viajes fuera de la ciudad (`7ce3c14`)

- **Síntoma:** se cotizaba un envío en moto de Trujillo a Lima (560 km, S/ 986) y un taxi al mismo destino.
- **Causa:** la cotización no revisaba la cobertura.
- **Cambio:** nueva función `coverageProblem()` en `server/services/geo.service.ts`. Se aplica en `POST /api/pricing/quote`, `POST /api/taxi/quote`, `requestRide` y la reserva de taxi → 400 "Por ahora solo hacemos viajes dentro de Trujillo…". Se decide solo por coordenadas (el texto de la dirección lo escribe el cliente).
- **10b, recorte pedido por Kike (12-12, `5216c06`):** la primera versión contaba como Trujillo todo lo que estaba a 50 km del centro, y eso metía a Virú y Chocope. Ahora el recojo y el destino tienen que estar dentro del recuadro de la **misma** ciudad del catálogo (`boundingBox` en `server/config/cities.config.ts`). Para Trujillo es latitud −8.35 a −7.95 y longitud −79.20 a −78.85.
  - Entran: Huanchaco (también la playa norte y El Milagro, con su zona industrial), Víctor Larco, La Esperanza, El Porvenir, Florencia de Mora, Alto Trujillo, Laredo, Moche y Salaverry. El Milagro ya caía dentro del recuadro, así que no se cambió (12-12).
  - Quedan fuera: Virú, Chocope, Paiján, Puerto Chicama y otras ciudades.
  - Para ampliar o achicar la zona, cambia el recuadro de Trujillo en `cities.config.ts`. `resolveCityFromCoordinates` (zonas de precio) no cambia.
- **Desde la 16 (12-12):** esta regla queda solo para la **moto**. El taxi puede salir de la ciudad (ver 16).
- **Prueba (escena C):** "Trujillo a Lima … fuera de cobertura" (moto), "un envío de la Plaza a Huanchaco, Víctor Larco, …, El Milagro se acepta", "un taxi de Huanchaco a Salaverry se acepta", "un taxi de El Milagro a Salaverry se acepta" y "un envío de la Plaza a Virú / Chocope se rechaza" en PASS.

### 11. Reserva de taxi con latitud 999 (`1fa62fc`)

- **Síntoma:** `POST /api/taxi/schedule` con latitud 999 daba "Error del servidor" (500).
- **Cambio (`server/services/scheduled-taxi.service.ts`):** las coordenadas se convierten a número y se revisa el rango (latitud ±90, longitud ±180) → 400 "Ubicaciones inválidas."
- **Prueba (escena I):** "reservar un taxi con latitud 999 se rechaza" en PASS.

### 12. JSON roto (`f119928`)

- **Síntoma:** un cuerpo JSON mal escrito daba "Error del servidor" (500) en cualquier ruta, por ejemplo el login.
- **Cambio (`server/middlewares/error.middleware.ts`):** los errores del lector de JSON de Express se responden 400 "Los datos enviados no tienen un formato válido." (413 si es demasiado grande).
- **Prueba (escena I):** "un cuerpo JSON roto: 400" y el resumen "ninguna llamada terminó en error del servidor (500)" en PASS.

### 13. GPS falso (`f2ff5de`)

- **Síntoma:** un motorizado en Huanchaco mandaba la Plaza de Armas al segundo siguiente y el servidor lo aceptaba, así que recibía pedidos de la Plaza.
- **Cambio (`server/services/driver.service.ts`, `updatePresence`):** se compara con la última posición guardada y el tiempo que pasó. Si el salto es de 1 km o más **y** la velocidad sería mayor a 180 km/h → 400 "Tu ubicación saltó X km en Y segundos…" y la posición no se guarda. Saltos cortos (ruido normal del GPS) no cuentan, y tras un rato sin GPS el salto se permite (10 km después de 4 minutos, por ejemplo).
- **Ajustes en `app_settings`:** `gps_max_speed_kmh` (180) y `gps_min_jump_km` (1).
- **Pruebas:** el simulador y 5 pruebas por módulo movían al motorizado de un punto a otro al instante. Ahora el simulador "simula el viaje" (corre hacia atrás su último GPS lo que tardaría una moto), y `test-cancellation`, `test-sos-delivery-driver`, `test-sos-taxi-driver` y `test-sos-taxi-passenger` apagan el freno solo mientras corren (`gps_max_speed_kmh = 1000000000`) y lo borran al terminar. Estos cambios son solo de pruebas; no los lleves a producción.
- **Prueba (escena G):** "un salto de GPS de 10 km en un segundo (GPS falso) se rechaza" en PASS.

### 14. Claves equivocadas desde muchas IPs (`0df6ea5`)

- **Síntoma:** el límite de 30 intentos es por IP; con datos móviles un atacante cambia de IP y prueba claves sin freno.
- **Cambio (`server/services/auth.service.ts`, `login`):** se cuentan las claves equivocadas seguidas de cada cuenta, vengan de donde vengan. A las 10 se bloquea el ingreso con clave por 15 minutos (423 "Por seguridad bloqueamos el ingreso…"); mientras dura, ni la clave correcta entra. El conteo vuelve a cero al entrar bien o si pasan 15 minutos sin errores. Recuperar la clave por WhatsApp o correo quita el bloqueo al momento.
- **Migración 033:** columnas `users.failed_logins`, `users.last_failed_login_at`, `users.login_locked_until`.
- **Ajustes en `app_settings`:** `login_max_failures` (10) y `login_lock_minutes` (15).
- **Decisión de negocio, a revisar por Kike:** alguien que conozca un celular puede bloquear 15 minutos el ingreso de esa persona a propósito. La salida es recuperar la clave por WhatsApp. Si molesta, sube `login_max_failures`.
- **Prueba (escena L):** "40 claves equivocadas desde 40 IPs distintas: la cuenta se protege", "ni la clave correcta entra" y "el dueño recupera su clave por WhatsApp y vuelve a entrar" en PASS.

---

## Cobertura por ciudad (pedido de Kike, 12-12)

Kike: el límite de ciudad es para la **moto**; el **taxi** puede salir de la ciudad, y la idea es que la app se use en todo el Perú. El piloto arranca solo en Trujillo, pero el código queda listo para sumar ciudades **solo con configuración**.

### 15. Solo Trujillo atiende pedidos; servicios por ciudad (`34b52e6`)

- **Síntoma:** el catálogo traía 11 ciudades marcadas como activas (Lima, Arequipa, Chiclayo, Piura, Cusco, Huancayo, Iquitos, Tacna, Chimbote, Pucallpa), así que se aceptaba un envío dentro de Lima aunque Zénith no opera allí.
- **Cambio (`server/config/cities.config.ts`):** cada ciudad trae `services: { moto, taxi, taxiOutOfCity }`. Solo Trujillo los tiene encendidos. Las demás siguen en el catálogo (sirven para las zonas de precio) pero no aceptan pedidos. La cobertura usa `CityCatalog.findOperatingCity()`.
- **Para encender una ciudad nueva:** en su entrada del catálogo, revisa `center` y `boundingBox` (el recuadro decide qué barrios entran para la moto) y agrega `services: { ...ALL_SERVICES }` (o solo los que quieras, por ejemplo `{ moto: false, taxi: true, taxiOutOfCity: true }`). Agrega sus casos en la escena C del simulador. No hay que tocar la lógica.
- **Prueba (escena C):** "Lima ya no está en operación: un envío en moto dentro de Lima se rechaza" y "… un taxi dentro de Lima se rechaza" en PASS.

### 16. Moto dentro de la ciudad, taxi hacia todo el Perú (`631c294`)

- **Antes:** moto y taxi usaban la misma regla, así que el taxi tampoco podía salir de Trujillo.
- **Cambio:** `checkCoverage(servicio, …)` en `server/services/geo.service.ts` reemplaza a la regla única (`coverageProblem` queda como atajo con el servicio como primer argumento):
  - **MOTO** (envíos y comida): recojo y entrega dentro del recuadro de la misma ciudad en operación. Igual que la 10b.
  - **TAXI:** recojo dentro de una ciudad en operación; destino en la misma ciudad o en cualquier punto del Perú. Destinos en Ecuador, Colombia, Brasil, Bolivia o Chile → 400 "El destino está fuera del Perú…".
  - El contorno del Perú está en `server/config/countries.config.ts` (simplificado, con margen; probado con 39 ciudades peruanas adentro y 14 puntos de países vecinos afuera). Para otro país se agrega su contorno con su código ISO.
  - Se aplica en `/api/pricing/quote` (moto), `/api/taxi/quote`, `requestRide` (según el tipo de la cotización) y la reserva de taxi.
- **Decisión de negocio, a revisar por Kike:** el recojo siempre tiene que estar en una ciudad en operación. Un taxi de Virú a Trujillo (la vuelta) se rechaza.
- **Prueba (escena C):** "un taxi de Trujillo a Virú / Chiclayo / Lima se acepta (sale de la ciudad)", "un taxi de Trujillo a Guayaquil (Ecuador) se rechaza", "un taxi que recoge en Virú … se rechaza" y "un envío en moto de la Plaza a Virú / Chocope se rechaza" en PASS.

### 17. Tarifa del taxi fuera de la ciudad y tope de km (`925e71a`)

- **Antes:** el taxi tenía un techo de `taxi_max` (S/ 120), pensado para la ciudad. Un Trujillo–Chiclayo o Trujillo–Lima salía a S/ 120.
- **Cambio (`calculateTaxiFare(…, outOfCity)` en `server/services/pricing.service.ts`):** cuando el destino sale de la ciudad, la tarifa es banderazo + km + minutos **sin** el techo de la ciudad. La cotización trae `outOfCity: true`. Tope de distancia con `taxiDistanceProblem()` en `/api/taxi/quote` y en la reserva → 400 "Este viaje tiene N km y por ahora el máximo para salir de la ciudad es M km."
- **Valores que debe fijar Kike** (tabla `app_settings`; ninguno existe todavía):

  | Ajuste | Qué es | Si no existe |
  |---|---|---|
  | `taxi_out_price_km` | soles por km fuera de la ciudad | usa `taxi_price_km` (S/ 2.00 desde la migración 034) |
  | `taxi_out_price_min` | soles por minuto fuera de la ciudad | usa `taxi_price_min` (S/ 0.00 desde la migración 034) |
  | `taxi_out_fare_base` | banderazo fuera de la ciudad | usa `taxi_fare_base` (S/ 0.00 desde la migración 034) |
  | `taxi_out_max` | techo del precio fuera de la ciudad | sin techo (0) |
  | `taxi_out_max_km` | distancia máxima de un viaje fuera de la ciudad | sin tope (0) |

  Ejemplo: `INSERT INTO app_settings (setting_key, setting_value) VALUES ('taxi_out_max_km','<km>') ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value);`. Si quieres cobrar el regreso vacío del conductor, va dentro de `taxi_out_price_km`.
- **Prueba (escena C):** "el taxi de Trujillo a Lima sale marcado como fuera de la ciudad y no se corta en S/ 120", "un taxi de la Plaza a Huanchaco no sale de la ciudad", "el precio por km fuera de la ciudad (taxi_out_price_km) cambia la tarifa a Virú", "con un tope de 300 km fuera de la ciudad, el taxi a Lima se rechaza" y "con ese mismo tope, el taxi a Virú se acepta" en PASS (el 300 es un valor de prueba, no una recomendación).

### 18. Aviso al conductor de viaje fuera de la ciudad (`bf03211`, `f2c30c7`)

- **Cambio:** `GET /api/rides/driver/offer` trae `outOfCity` y `outOfCityNotice` ("Viaje fuera de Trujillo (N km): el destino es …. Revisa si puedes hacerlo antes de aceptar."). La tarjeta de oferta de `DriverHome.tsx` lo muestra arriba de Rechazar y Aceptar. Rechazar una oferta no tiene castigo.
- **Si la app de producción es otra (Flutter):** mostrar `outOfCityNotice` en la oferta, antes de los botones.
- **Prueba (escena C):** "la oferta de un taxi a Virú le avisa al conductor que sale de Trujillo, antes de aceptar" y "la oferta de un taxi dentro de Trujillo no trae ese aviso" en PASS.

### 19. Buscador de direcciones para todo el Perú (`e91a74d`)

- **Antes:** la búsqueda de Mapbox (`/api/geo/search`) solo encontraba direcciones dentro del recuadro de Trujillo.
- **Cambio:** `GET /api/geo/search?q=…&alcance=pais` busca en todo el Perú, ordenado por cercanía a Trujillo. Sin `alcance` sigue igual (moto). El autocompletado de Google (`/api/geo/autocomplete`) ya buscaba en todo el Perú con preferencia por Trujillo; no cambia.
- **En la app:** usar `GeoApi.search(q, 'pais')` (o `&alcance=pais`) solo para el destino del taxi.
- **Prueba (escena C):** "el buscador de direcciones busca solo en Trujillo por defecto y en todo el Perú con alcance=pais" en PASS.

---

## Resultado en esta rama

- Día normal: 134 OK, 0 fallas.
- Trujillo: 45 OK, 0 fallas.
- Al límite: 126 PASS, 0 FAIL (al empezar 75 / 28; se agregaron pruebas del bloqueo de cuenta, de la cobertura de Trujillo y de la cobertura por ciudad de la 15 a la 19).
- `scripts/test-zenith-route-mysql.ts`: 25 OK, 0 fallas sola. Dentro de la suite de módulos da 16 / 7 por lo que dejan las pruebas anteriores; con el código de antes de la 15 (`665dea8`) da exactamente lo mismo, así que no viene de estos cambios.
- `scripts/test-geo-multicity.ts`: 42 OK, 0 fallas. `scripts/test-taxi-fase2a-mysql.ts`: 13 OK, 0 fallas.
- Pruebas por módulo: mismo resultado que antes de estas correcciones. `test-tips`, `test-wallet`, `test-food`, `test-auth` y otras ya fallaban antes (usan el registro y el GPS viejos), así que la verificación real de esas partes es el simulador. En GitHub Actions, `test-sos-taxi-driver` puede marcar 1 falla ("el ciclo de despacho detecta que venció la búsqueda"): es una carrera de tiempos de la propia prueba, que también sale con el código de antes de estas correcciones (comprobado con `6d95d94`).
