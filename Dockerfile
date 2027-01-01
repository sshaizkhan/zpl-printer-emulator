# Two images, selected with a build argument:
#   docker build --build-arg APP_MODE=web .      web UI and API (default)
#   docker build --build-arg APP_MODE=desktop .  one headless printer
ARG APP_MODE=web

# Nothing depends on the processor, so everything is built on the machine that runs the build
FROM --platform=$BUILDPLATFORM node:24-alpine AS frontend
WORKDIR /app/web/client
COPY web/client/package.json web/client/package-lock.json ./
RUN npm ci
COPY web/client/ ./
# The label designer, the examples and the list of faults
COPY core/ /app/core/
RUN npm run build

FROM --platform=$BUILDPLATFORM node:24-alpine AS core
WORKDIR /app/core
COPY core/package.json core/package-lock.json ./
RUN npm ci --omit=dev
COPY core/ ./
COPY LICENSE /app/
COPY licenses/ /app/licenses/
RUN mkdir /app/labels /app/config

FROM --platform=$BUILDPLATFORM core AS web-files
WORKDIR /app/web/server
COPY web/server/package.json web/server/package-lock.json ./
RUN npm ci --omit=dev
COPY web/server/ ./
COPY --from=frontend /app/web/client/dist /app/web/client/dist
# The check for GitLab CI, see templates/
COPY action/ /app/action/

FROM node:24-alpine AS web-app
COPY --from=web-files /app /app
WORKDIR /app/web/server
# IS_ON is for the first printer. CONFIG_DIR is outside the source folder, so a config volume never
# hides newer server code.
ENV NODE_ENV=production PORT=4000 IS_ON=true CONFIG_DIR=/app/config LABELS_PATH=/app/labels
EXPOSE 4000 9100
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --start-interval=1s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT:-4000}/api/health || exit 1
CMD ["node", "index.js"]

FROM node:24-alpine AS desktop-app
COPY --from=core /app /app
WORKDIR /app
COPY desktop-server.js ./server.js
ENV NODE_ENV=production PORT=9100 CONFIG_DIR=/app/config
EXPOSE 9100
CMD ["node", "server.js"]

FROM ${APP_MODE}-app
LABEL org.opencontainers.image.title="ZPL Printer Emulator" \
  org.opencontainers.image.description="Virtual Zebra printer that shows ZPL labels, for automated tests" \
  org.opencontainers.image.source="https://github.com/sshaizkhan/zpl-printer-emulator" \
  org.opencontainers.image.licenses="ISC"
