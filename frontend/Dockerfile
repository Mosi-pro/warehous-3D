# Build-Kontext: Repository-Wurzel (siehe docker-compose.yml)
# ---------- Build ----------
FROM node:22-alpine AS build
WORKDIR /src
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# ---------- Auslieferung über Nginx (inkl. Reverse Proxy für API/WebSocket) ----------
FROM nginx:1.27-alpine
RUN rm -f /etc/nginx/conf.d/default.conf && mkdir -p /var/www/certbot /etc/nginx/wareflow
COPY --from=build /src/dist /usr/share/nginx/html
COPY nginx/http.conf.template nginx/https.conf.template nginx/common.inc /etc/nginx/wareflow/
COPY nginx/15-wareflow-mode.sh /docker-entrypoint.d/15-wareflow-mode.sh
RUN chmod +x /docker-entrypoint.d/15-wareflow-mode.sh
EXPOSE 80 443
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=5 \
  CMD wget -q -O /dev/null http://127.0.0.1/healthz || exit 1
