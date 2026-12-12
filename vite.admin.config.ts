import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig } from 'vite';

/**
 * Panel admin para PC como página web: https://shocos.nom.pe/zenith-admin/
 * Build aparte (dist-admin/) para no tocar la app del celular ni su APK.
 */
export default defineConfig({
  base: '/zenith-admin/',
  plugins: [react(), tailwindcss()],
  publicDir: false,
  define: {
    'process.env.GOOGLE_MAPS_PLATFORM_KEY': JSON.stringify(process.env.GOOGLE_MAPS_PLATFORM_KEY || ''),
  },
  resolve: {
    alias: { '@': path.resolve(__dirname, '.') },
  },
  build: {
    outDir: 'dist-admin',
    emptyOutDir: true,
    rollupOptions: { input: path.resolve(__dirname, 'admin.html') },
  },
});
