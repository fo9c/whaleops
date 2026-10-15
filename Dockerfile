FROM node:22-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM dependencies AS builder
COPY index.html vite.config.mjs ./
COPY public ./public
COPY src ./src
COPY server ./server
COPY shared ./shared
COPY scripts ./scripts
COPY worker ./worker
COPY .openai ./.openai
RUN npm run build

FROM node:22-bookworm-slim AS api
ENV NODE_ENV=production \
    YINGYAN_API_HOST=0.0.0.0 \
    YINGYAN_API_PORT=8234 \
    YINGYAN_ALLOWED_ORIGINS=http://localhost:8234,http://127.0.0.1:8234,http://[::1]:8234 \
    YINGYAN_DATA_DIR=/data \
    YINGYAN_BROWSER_EXECUTABLE=/usr/bin/chromium \
    YINGYAN_BROWSER_NO_SANDBOX=1
RUN apt-get update \
  && apt-get install -y --no-install-recommends chromium ca-certificates fonts-noto-cjk \
  && apt-get install -y --no-install-recommends nginx \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json ./
COPY server ./server
COPY shared ./shared
COPY --from=builder /app/dist/client /usr/share/nginx/html
COPY docker/nginx-single.conf /etc/nginx/conf.d/default.conf
COPY docker/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh
RUN mkdir -p /data
EXPOSE 8234
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=12 \
  CMD node -e "fetch('http://127.0.0.1:8235/api/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["/entrypoint.sh"]
