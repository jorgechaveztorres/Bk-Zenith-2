/**
 * Qué mapa está mostrando la app ahora. Lo marca ZenithMap y lo lee el buscador
 * de direcciones: con el mapa gratis (OpenStreetMap) no se pueden mostrar
 * resultados de Google (regla de Google), así que el buscador pide solo el gratis.
 */
let freeMapActive = false;

export const setFreeMapActive = (value: boolean): void => {
  freeMapActive = value;
};

export const isFreeMapActive = (): boolean => freeMapActive;
