import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Development: `npm run dev` serves the screens on http://localhost:5173 and forwards /api to
 * the Spring Boot backend on port 8080 (5173 is also the backend's default public URL, so the
 * table QR codes open this dev server).
 *
 * Production: `npm run build` writes the screens into the backend's static resources, so the
 * single Spring Boot jar serves both the API and the screens from one origin (no CORS).
 */
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': { target: 'http://localhost:8080', changeOrigin: false } },
  },
  build: {
    outDir: '../src/main/resources/static',
    emptyOutDir: true,
    sourcemap: false,
  },
  test: { environment: 'node' },
} as never);
