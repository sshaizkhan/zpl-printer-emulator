# Two images, selected with a build argument:
#   docker build --build-arg APP_MODE=web .      web UI and API (default)
#   docker build --build-arg APP_MODE=desktop .  one headless printer
ARG APP_MODE=web

FROM node:20-alpine AS frontend
WORKDIR /app/web/client
COPY web/client/package.json web/client/package-lock.json ./
RUN npm ci
COPY web/client/ ./
# The label designer and the list of faults
COPY core/ /app/core/
RUN npm run build

FROM node:20-alpine AS core
WORKDIR /app/core
COPY core/package.json core/package-lock.json ./
RUN npm ci --omit=dev
COPY core/ ./

FROM node:20-alpine AS web-app
LABEL description="ZPL Printer Emulator - Web Application"
WORKDIR /app/web/server
COPY web/server/package.json web/server/package-lock.json ./
RUN npm ci --omit=dev
COPY web/server/ ./
COPY --from=core /app/core /app/core
COPY --from=frontend /app/web/client/dist /app/web/client/dist
COPY LICENSE /app/
COPY licenses/ /app/licenses/
RUN mkdir -p /app/labels /app/config
# CONFIG_DIR is outside the source folder, so a config volume never hides newer server code
ENV NODE_ENV=production PORT=4000 CONFIG_DIR=/app/config
EXPOSE 4000 9100
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://localhost:${PORT}/api/config || exit 1
CMD ["node", "index.js"]

FROM node:20-alpine AS desktop-app
LABEL description="ZPL Printer Emulator - Headless"
WORKDIR /app
COPY --from=core /app/core ./core
COPY LICENSE ./
COPY licenses/ ./licenses/
COPY desktop-server.js ./server.js
RUN mkdir -p /app/labels
ENV NODE_ENV=production PORT=9100
EXPOSE 9100
CMD ["node", "server.js"]

FROM ${APP_MODE}-app
