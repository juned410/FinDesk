import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    // Same-origin API calls in development: the browser talks to Vite, Vite forwards to the API.
    proxy: {
      '/api': { target: 'http://127.0.0.1:4000' },
    },
  },
});
