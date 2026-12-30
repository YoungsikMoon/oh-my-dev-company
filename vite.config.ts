import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { noticeModules } from './scripts/notices/web.ts';

export default defineConfig({
  root: 'apps/web',
  plugins: [react(), noticeModules()],
  worker: { format: 'es' },
  build: {
    outDir: '../../dist',
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: {
      output: {
        // Keep shared React and query runtimes cacheable across workspace changes.
        manualChunks(id) {
          if (/\/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react-runtime';
          if (/\/node_modules\/@tanstack\/(react-query|query-core)\//.test(id))
            return 'query-runtime';
        },
      },
    },
  },
});
