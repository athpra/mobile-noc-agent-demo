import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// app.py serves the built files (dist/) and the /api routes on one port.
// For front-end work, run `python launch_app.py` (port 8090) and `npm run dev`:
// Vite proxies /api to the Python server.
export default defineConfig({
  plugins: [react()],
  // Relative asset URLs, so the app also works behind a path prefix.
  base: './',
  server: {
    proxy: { '/api': 'http://127.0.0.1:8090' },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
})
