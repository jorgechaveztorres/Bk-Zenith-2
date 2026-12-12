/**
 * ZÉNITH — FRONTERAS DE PAÍS (para los viajes en taxi que salen de la ciudad).
 *
 * Contorno simplificado del Perú (longitud, latitud). Es aproximado a propósito: por el mar pasa unos km mar
 * adentro para no dejar fuera playas ni puertos, y por tierra sigue la frontera con un margen de pocos km.
 * Sirve para decir "el destino está en el Perú" (Trujillo → Virú, Chiclayo, Lima, Cusco, Iquitos, Tacna...),
 * y rechazar destinos en Ecuador, Colombia, Brasil, Bolivia o Chile (Guayaquil, Leticia, La Paz, Arica...).
 * Para sumar otro país se agrega su contorno aquí con su código ISO (el mismo campo `country` de la ciudad).
 */
export type LngLat = [number, number];

export const COUNTRY_BORDERS: Record<string, { name: string; border: LngLat[] }> = {
  PE: {
    name: 'Perú',
    border: [
      // Costa norte y frontera con Ecuador
      [-80.60, -3.30], [-80.25, -3.42], [-80.10, -3.90], [-79.95, -4.38], [-79.45, -4.52], [-79.05, -4.98],
      [-78.65, -4.35], [-78.35, -3.40], [-77.85, -3.00], [-76.65, -2.60], [-75.55, -1.55], [-75.25, -0.97],
      [-75.40, -0.15], [-75.20, -0.03],
      // Frontera con Colombia (río Putumayo y trapecio de Leticia)
      [-74.50, -0.30], [-73.60, -1.20], [-72.90, -2.40], [-71.80, -2.20], [-70.70, -2.30], [-70.05, -3.85],
      [-69.95, -4.25],
      // Frontera con Brasil (río Yavarí y Acre)
      [-70.60, -5.10], [-72.90, -6.70], [-73.70, -7.35], [-73.95, -7.60], [-73.60, -8.50], [-72.90, -9.40],
      [-72.20, -10.00], [-71.30, -9.98], [-70.50, -9.40], [-70.60, -11.00], [-69.57, -10.95],
      // Frontera con Bolivia (Madre de Dios, Titicaca)
      [-68.65, -12.50], [-68.95, -13.00], [-68.85, -14.20], [-69.40, -14.80], [-69.20, -15.30], [-69.25, -15.80],
      [-69.12, -16.12], [-69.06, -16.23], [-69.00, -16.60], [-69.50, -17.30], [-69.80, -17.65],
      // Frontera con Chile y costa sur
      [-70.37, -18.35], [-70.60, -18.45], [-71.60, -17.80], [-72.60, -17.10], [-74.60, -15.90], [-76.40, -14.20],
      [-76.80, -13.20], [-77.50, -12.00], [-78.40, -10.60], [-79.20, -8.90], [-80.00, -6.90],
      // Costa norte (Lambayeque, Piura, Tumbes)
      [-80.30, -6.80], [-81.30, -5.90], [-81.50, -5.00], [-81.50, -4.50], [-81.20, -3.90],
    ],
  },
};

/** ¿El punto está dentro del país? (lanza un rayo y cuenta cruces con el contorno). */
export function isInsideCountry(country: string, lat: number, lng: number): boolean {
  const c = COUNTRY_BORDERS[(country || '').toUpperCase()];
  if (!c) return false;
  const poly = c.border;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function countryName(country: string): string {
  return COUNTRY_BORDERS[(country || '').toUpperCase()]?.name || country;
}
