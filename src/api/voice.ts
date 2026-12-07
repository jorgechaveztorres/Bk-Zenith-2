/**
 * ZÉNITH — Voz de navegación.
 * Usa la síntesis de voz del propio navegador/WebView (gratis, de Android/Chrome,
 * no es de Mapbox ni de ningún servicio pago). Si el dispositivo no la tiene,
 * simplemente no suena nada; el texto de la instrucción igual se ve en pantalla.
 */
export const speak = (text: string): void => {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'es-ES';
    u.rate = 1;
    window.speechSynthesis.speak(u);
  } catch {
    // sin voz disponible: no es crítico
  }
};
