import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      // Guarded requests compare Origin with Host. Preserve the browser authority
      // only for guarded APIs; keep the existing proxy behavior elsewhere.
      '^/api/job-mail(?:/|$)': {
        target: 'http://localhost:8080',
        changeOrigin: false,
      },
      '^/api/interview-voice(?:/|$)': {
        target: 'http://localhost:8080',
        changeOrigin: false,
      },
      '^/api/applications/[0-9]+/outcomes/[0-9]+/strategy(?:/|$)': {
        target: 'http://localhost:8080',
        changeOrigin: false,
      },
      '/api': {
        target: 'http://localhost:8080',
        changeOrigin: true,
      },
    },
  },
  worker: {
    format: 'es',
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replace(/\\/g, '/');
          if (!normalized.includes('/node_modules/')) {
            return undefined;
          }
          if (normalized.includes('/react/') || normalized.includes('/react-dom/')) {
            return 'react';
          }
          if (normalized.includes('/@tanstack/react-query/') || normalized.includes('/axios/')) {
            return 'query';
          }
          if (normalized.includes('/react-markdown/') || normalized.includes('/remark-gfm/')) {
            return 'markdown';
          }
          if (normalized.includes('/dayjs/')) {
            return 'date';
          }
          return undefined;
        },
      },
    },
  },
});
