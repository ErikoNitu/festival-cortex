import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The board is served by FastAPI from app/static; in development Vite proxies the API to it.
export default defineConfig({
  plugins: [react()],
  build: { outDir: '../app/static', emptyOutDir: true },
  server: { port: 5174, strictPort: true, proxy: { '/api': 'http://127.0.0.1:8000' } },
})
