import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Development: `npm run dev` serves the screens on http://localhost:5173 and forwards /api and the
 * live socket (/ws) to the NestJS API on port 3000.
 *
 * Production: `npm run build` writes web/dist, which the API serves from the same origin (no CORS).
 */
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:3000', changeOrigin: false },
      '/ws': { target: 'http://localhost:3000', ws: true },
    },
  },
  build: { outDir: 'dist', emptyOutDir: true, sourcemap: false },
  test: { environment: 'node' },
} as never);
