import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// In development the twin and models are reached on the same paths as in production, where the
// frontend's nginx serves them (nginx.conf): /twin/ -> twin :8000, /models/ -> models :8001.
const strip = (prefix: string) => (path: string) => path.replace(new RegExp(`^${prefix}`), '')

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/twin/': { target: 'http://127.0.0.1:8000', rewrite: strip('/twin'), ws: true },
      '/models/': { target: 'http://127.0.0.1:8001', rewrite: strip('/models') },
    },
  },
})
