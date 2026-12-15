import {Component, StrictMode, type ErrorInfo, type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { installErrorReporter, reportError } from './api/errorReporter';

installErrorReporter();

/**
 * Red de seguridad: a veces una extensión del navegador (traductor, gestor de
 * contraseñas, etc.) toca el DOM justo cuando React está montando, y React
 * truena con "insertBefore"/"removeChild" dejando la pantalla en blanco.
 * Si eso pasa, recargamos una sola vez (evita loop infinito con sessionStorage).
 */
const RELOAD_FLAG = 'zenith_auto_reload_once';

interface RootErrorBoundaryProps {
  children: ReactNode;
}

interface RootErrorBoundaryState {
  failed: boolean;
}

class RootErrorBoundary extends Component<RootErrorBoundaryProps, RootErrorBoundaryState> {
  declare props: RootErrorBoundaryProps;
  declare state: RootErrorBoundaryState;

  constructor(props: RootErrorBoundaryProps) {
    super(props);
    this.state = {failed: false};
  }

  static getDerivedStateFromError() {
    return {failed: true};
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('[ZENITH] Error al montar la app, reintentando:', error, info.componentStack);
    void reportError('crash', error, info.componentStack ?? undefined);
    if (!sessionStorage.getItem(RELOAD_FLAG)) {
      sessionStorage.setItem(RELOAD_FLAG, '1');
      window.location.reload();
    }
  }

  componentDidMount() {
    // Si llegamos a montar bien, limpiamos la bandera para la próxima vez.
    sessionStorage.removeItem(RELOAD_FLAG);
  }

  render() {
    if (this.state.failed) {
      if (!sessionStorage.getItem(RELOAD_FLAG)) {
        // Ya pedimos el reload; mientras tanto no mostramos nada roto.
        return null;
      }
      // Ya recargamos una vez y volvió a fallar: mostramos un mensaje en vez de pantalla en blanco.
      return (
        <div className="min-h-screen bg-primary text-on-primary flex items-center justify-center px-6 text-center">
          <div>
            <p className="font-bold mb-2">No se pudo cargar ZÉNITH.</p>
            <p className="text-sm text-on-primary/70">
              Prueba cerrar y abrir de nuevo, o desactiva extensiones del navegador (traductor, bloqueador de anuncios) para este sitio.
            </p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RootErrorBoundary>
      <App />
    </RootErrorBoundary>
  </StrictMode>,
);
