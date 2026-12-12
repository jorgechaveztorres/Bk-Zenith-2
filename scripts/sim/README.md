# Simulador ZÉNITH

Entorno de pruebas aislado: base MariaDB vacía, bots y GPS falso. Nunca toca producción
(`shocos_zenith`), no envía WhatsApp ni correos y no cobra con Culqi.

- **Dónde corre:** GitHub Actions, workflow "Simulador ZÉNITH". Se lanza solo al subir cambios a
  la rama `simulador/zenith`; para repetirlo, abre la última corrida y toca **Re-run all jobs**.
- **Qué mirar:** la página de la corrida muestra la bitácora (cada paso con PASS/FAIL).
  Los logs completos quedan como artefacto `simulador-zenith` por 14 días.

## Escenas de `simulacion-trujillo.ts`
1. Registro con WhatsApp simulado; el admin aprueba motorizados (aviso en vivo).
2. Motorizados se conectan en Mall Plaza y La Esperanza; uno sin aprobar es rechazado.
3. Envío Plaza de Armas → Av. España: oferta al más cercano, candado de 150 m al recojo y al
   entregar, avisos de cercanía 1 km/500 m/100 m, códigos de recojo y entrega, comisión 10 %
   (mínimo S/ 0.50), calificación y propina.
4. Pedido de comida desde un restaurante con un motorizado nuevo (0 % en sus 14 días).
5. Cancelación del cliente mientras se busca motorizado.
6. Ritmo real de la app del motorizado (GPS cada 2.5 s con pedido) contra el límite de
   100 llamadas cada 15 min por IP.

## Escenas de `dia-normal.ts` (un día normal en la calle)
Usa la base común `kit.ts`. Para no esperar minutos reales, "adelanta el reloj" del pedido en la base.
- **A.** Hora punta: 5 motorizados, cada pedido al libre más cercano, nadie a 10 km, 4 entregas a la vez.
- **B.** Oferta rechazada, ignorada 15 s y vencida a los 5 min sin aceptación.
- **C.** El cliente no sale: cuenta de 10 min, aviso a soporte, foto y S/ 5 para el motorizado.
- **D.** Cancelaciones: gratis, S/ 3, S/ 5, del motorizado, con paquete recogido y bloqueo por 3 al día.
- **E.** Chat y cambio de destino (rechazado y aceptado), avisos de cercanía y comisión sobre el nuevo precio.
- **F.** Taxi al momento (solo autos) y taxi programado.
- **G.** Deuda de más de S/ 2: bloqueo, recarga por Yape y desbloqueo.
- **H.** Se cae la señal y se reabre la app en pleno pedido.
- **I.** Dos motorizados aceptan a la vez.
- **J.** Código equivocado 3 veces y GPS que salta 2 km.
- **K.** Taxi: objeto olvidado, conductor que pide cancelar y reclamo.
- **L.** Los 5 SOS: emergencia, avería con traspaso, cliente no paga, robo, emergencia médica.
- **M.** El admin suspende al motorizado en pleno pedido.
- **N.** Un día completo: 20 pedidos mezclados con 5 motorizados y cuadre de billeteras.

## Escenas de `al-limite.ts` (la app llevada al límite)
Lo que les pasa a apps como InDrive, DoorDash o Rappi con mucha gente y gente tramposa.
Es informativo en GitHub Actions: sus fallas no ponen la corrida en rojo, salen como aviso.
- **A.** Hora punta extrema: 2 pedidos en el mismo segundo, 45 pedidos y 30 motorizados a la vez.
- **B.** Doble clic y reintentos: pedir, aceptar, entregar, propina, calificación, chat; cancelar justo al aceptar.
- **C.** Cotización manipulada, reusada, fuera de cobertura (Trujillo a Lima) y coordenadas basura.
- **D.** Restaurante cerrado, plato agotado o de otro local, cambio de precio, cotización que no sale del local.
- **E.** Ruta ZÉNITH de 4 entregas: deuda, autoasignación, doble toque, paradas marcadas desde lejos.
- **F.** Propinas enormes, de S/ 0.01 y "en mano" sin confirmar; calificaciones inválidas.
- **G.** Fraude del motorizado: se pide a sí mismo, GPS falso, oferta ajena, voucher de Yape repetido.
- **H.** Privacidad: ver, cancelar o escribir en pedidos ajenos.
- **I.** Datos basura: textos gigantes, JSON roto, inyección SQL, GPS imposible, reservas raras.
- **J.** Pasos fuera de orden y ofertas vencidas.
- **K.** El servidor se cae a mitad de pedido y vuelve.
- **L.** Fuerza bruta: código de recuperación, claves, DNI y celular duplicados.

Cada `[FAIL]` describe lo que la app debería hacer. Las líneas `[OJO]` son reglas de negocio para revisar, no fallas.

## No cubre
GPS real del teléfono, notificaciones en un Android real, cobros reales, WhatsApp real,
rutas reales de Mapbox ni cómo se ven las pantallas.

## Correrlo a mano (con MariaDB local)
```
set -a; . scripts/sim/sim.env; set +a
npx tsx scripts/sim/simulacion-trujillo.ts
npx tsx scripts/sim/dia-normal.ts
npx tsx scripts/sim/al-limite.ts
bash scripts/sim/run-suite.sh   # simulación + pruebas por módulo
```
