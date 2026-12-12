import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// In development, serve /login and /invite the way FastAPI does in production.
const pages: Plugin = {
  name: 'tichete-pages',
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      const path = req.url?.split('?')[0]
      if (path === '/login' || path === '/invite') req.url = req.url!.replace(path, `${path}.html`)
      next()
    })
  },
}

// The pages are served by FastAPI from app/static; in development Vite proxies the API to it.
export default defineConfig({
  plugins: [react(), pages],
  build: {
    outDir: '../app/static',
    emptyOutDir: true,
    rollupOptions: { input: { index: 'index.html', login: 'login.html', invite: 'invite.html' } },
  },
  server: { port: 5174, strictPort: true, proxy: { '/api': 'http://127.0.0.1:6767' } },
})
