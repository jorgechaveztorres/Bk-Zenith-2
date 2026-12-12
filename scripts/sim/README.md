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

## No cubre
GPS real del teléfono, notificaciones en un Android real, cobros reales, WhatsApp real,
rutas reales de Mapbox ni cómo se ven las pantallas.

## Correrlo a mano (con MariaDB local)
```
set -a; . scripts/sim/sim.env; set +a
npx tsx scripts/sim/simulacion-trujillo.ts
bash scripts/sim/run-suite.sh   # simulación + pruebas por módulo
```
