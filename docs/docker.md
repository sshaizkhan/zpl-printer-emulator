# Docker

There are two modes. No image is published yet, so build them from this repository.

| Mode | What it runs |
|---|---|
| `web` (default) | Web UI, HTTP API and any number of printers |
| `desktop` | One headless printer that can save labels to disk |

```bash
docker build --build-arg APP_MODE=web -t zpl-printer-web .
```

```bash
docker build --build-arg APP_MODE=desktop -t zpl-printer-headless .
```

## Run without Compose

```bash
docker run -d -p 4000:4000 -p 9100:9100 -v zpl-config:/app/config zpl-printer-web
```

Publish one more port for each extra printer. To save every label from a headless printer into `./labels`:

```bash
docker run -d -p 9100:9100 -e SAVE_LABELS=true -v "$PWD/labels:/app/labels" zpl-printer-headless
```

## Run with Compose

```bash
docker compose --profile web up -d
```

```bash
docker compose --profile desktop up -d
```

Compose uses host networking, so new printers need no extra port mapping. On Docker Desktop for Mac and Windows, host networking has to be turned on in its settings. If it is off, use `docker run` as above.

Change the ports with `WEB_PORT` (web UI) and `TCP_PORT` (headless printer). In web mode, a printer's port is set in the UI or through the API.

```bash
WEB_PORT=5000 docker compose --profile web up -d
```

## Environment variables

**Web:**
- `PORT` - Web UI and API port (default: 4000)
- `CONFIG_DIR` - Where printer settings are stored (default: `/app/config` in Docker, the server folder otherwise)
- `LABELARY_URL` - Render with a Labelary server, such as `https://api.labelary.com`, instead of offline

**Headless:**
- `HOST` - Bind address (default: 0.0.0.0)
- `PORT` - TCP port (default: 9100)
- `IS_ON` - Enable server (default: true)
- `KEEP_TCP_SOCKET` - Keep connections alive (default: true)
- `SAVE_LABELS` - Save labels to disk (default: false)
- `LABELS_PATH` - Path to save labels (default: /app/labels)
- `FILETYPE` - Saved file type: 1 = PNG, 2 = PDF, 3 = raw ZPL (default: 3)
- `DENSITY` - Print density (default: 8)
- `WIDTH` - Label width (default: 4)
- `HEIGHT` - Label height (default: 6)
- `UNIT` - Unit type (default: 1)
- `SIZE_FROM_ZPL` - Use the size in `^PW` and `^LL` instead, if the ZPL has one (default: false)
- `MODEL`, `FIRMWARE`, `SERIAL_NUMBER` - What the printer says it is
- `ZPL_PAPER_OUT`, `ZPL_HEAD_OPEN`, `ZPL_RIBBON_OUT`, `ZPL_PRINTER_PAUSED`, `ZPL_HEAD_TOO_HOT` - Set to `true` to report that fault in `~HS` and hold every label. `~PS` ends a pause; the other faults last until the container is restarted without them
- `LABELARY_URL` - Render PNG and PDF files with a Labelary server, such as `https://api.labelary.com`, instead of offline

## Volumes

- `zpl-config` - Web printer settings
- `zpl-labels` - Saved labels. In web mode, also set the save folder to `/app/labels`.
