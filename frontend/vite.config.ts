import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// In development the twin and models are reached on the same paths as in production, where the
// frontend's nginx serves them (nginx.conf): /twin/ -> twin :8000, /models/ -> models :8001.
// OCTA_REMOTE=https://mountainthankyou.alexmicu.site npm run dev uses the deployed twin and models instead.
const strip = (prefix: string) => (path: string) => path.replace(new RegExp(`^${prefix}`), '')
const remote = process.env.OCTA_REMOTE
// OCTA_MODELS=http://127.0.0.1:8011 sends /models/ to a local models server (e.g. to try the assistant).
const localModels = process.env.OCTA_MODELS

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: localModels
      ? {
          '/twin/': remote ? { target: remote, changeOrigin: true, ws: true } : { target: 'http://127.0.0.1:8000', rewrite: strip('/twin'), ws: true },
          '/models/': { target: localModels, rewrite: strip('/models') },
        }
      : remote
      ? {
          '/twin/': { target: remote, changeOrigin: true, ws: true },
          '/models/': { target: remote, changeOrigin: true },
        }
      : {
          '/twin/': { target: 'http://127.0.0.1:8000', rewrite: strip('/twin'), ws: true },
          '/models/': { target: 'http://127.0.0.1:8001', rewrite: strip('/models') },
        },
  },
})
