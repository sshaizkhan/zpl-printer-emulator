#!/bin/bash
# Downloads the tool that checks and publishes mcp-server/server.json to the MCP Registry into a folder:
#   bash scripts/install-mcp-publisher.sh <folder>
# To update it, set the version, and the checksum from registry_<version>_checksums.txt of that release.
set -euo pipefail

version=1.8.59
checksum=e0ba114f5b674f9284de511a88103fbd9a3ec0020c036638ac755adca86e9808
file="$1/mcp-publisher.tar.gz"

curl --fail --silent --show-error --location --retry 3 --output "$file" \
  "https://github.com/modelcontextprotocol/registry/releases/download/v$version/mcp-publisher_linux_amd64.tar.gz"
echo "$checksum  $file" | sha256sum --check
tar -xzf "$file" -C "$1" mcp-publisher
rm "$file"
