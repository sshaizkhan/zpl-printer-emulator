# The MCP server, from the package that "npm pack" makes in this folder:
#   docker build --build-arg VERSION=6.17.3 -t zpl-printer-mcp mcp-server
FROM node:24-alpine

ARG VERSION
ARG REVISION=unknown
# Unpacked to /app/package. It has all that it needs, and nothing in it depends on the processor
ADD zpl-printer-mcp-${VERSION}.tgz /app/

USER node
ENTRYPOINT ["node", "/app/package/dist/index.js"]

LABEL org.opencontainers.image.title="ZPL Printer MCP server" \
  org.opencontainers.image.description="Lets an agent check, draw, scan and compare ZPL labels offline" \
  org.opencontainers.image.source="https://github.com/sshaizkhan/zpl-printer-emulator" \
  org.opencontainers.image.licenses="ISC" \
  org.opencontainers.image.version="${VERSION}" \
  org.opencontainers.image.revision="${REVISION}" \
  io.modelcontextprotocol.server.name="io.github.sshaizkhan/zpl-printer-emulator"
