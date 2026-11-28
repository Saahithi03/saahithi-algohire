import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Same paths as nginx in compose: /api/<service>/... -> that service, prefix stripped.
// Same-origin in both cases, so the APIs need no CORS.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api/issuance': { target: 'http://localhost:3001', rewrite: (p) => p.replace(/^\/api\/issuance/, '') },
      '/api/verification': { target: 'http://localhost:3002', rewrite: (p) => p.replace(/^\/api\/verification/, '') },
    },
  },
});
