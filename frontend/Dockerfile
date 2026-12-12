# Aplicația Octa (frontend): build cu Node, servită de nginx pe portul 6767.
#   docker build -t octa-frontend frontend && docker run -d -p 6767:6767 octa-frontend
# Pagina de start (creierul) și twin-ul la /octa; nginx trimite /twin/ și /models/ la containerele lor.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 6767
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:6767/ >/dev/null || exit 1
