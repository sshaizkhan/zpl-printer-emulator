# Docker

The images run on Intel and ARM machines, need no internet access, and are published with every release:

| Image | What it runs |
|---|---|
| `ghcr.io/sshaizkhan/zpl-printer-emulator` | Web UI, HTTP API and any number of printers |
| `ghcr.io/sshaizkhan/zpl-printer-emulator:headless` | One printer without a UI or API, which can save labels to disk |

Without a tag you get the latest version. Use a tag such as `6` or `6.14.0`, or `6-headless` and `6.14.0-headless`, to stay with one. An update can change how labels are rendered, so use a complete version if your tests compare images. See [Choose when to update](versions.md), also for digests.

## Web UI and API

```bash
docker run -d -p 4000:4000 -p 9100:9100 -v zpl-config:/app/config ghcr.io/sshaizkhan/zpl-printer-emulator
```

The UI and the [API](api.md) are at `http://localhost:4000`, and the first printer is on port 9100. Publish one more port for each printer you add. The volume keeps the settings, and the formats and graphics on drive `E:`.

[Variables](#environment-variables) set up the first printer, for example for 50 x 30 mm labels at 300 dpi:

```bash
docker run -d -p 4000:4000 -p 9100:9100 -e WIDTH=50 -e HEIGHT=30 -e UNIT=3 -e DENSITY=12 ghcr.io/sshaizkhan/zpl-printer-emulator
```

They only count at the first start. Later, the settings in the volume do. If `config.json` there cannot be read, it is kept beside it as `config.json.damaged-` with a number, and the server starts with the first printer again.

## Headless

This saves every label as a PNG file into `./labels`:

```bash
docker run -d -p 9100:9100 -e SAVE_LABELS=true -e FILETYPE=1 -v "$PWD/labels:/app/labels" ghcr.io/sshaizkhan/zpl-printer-emulator:headless
```

Formats and graphics that your application stores on drive `E:` survive a restart of the container. To keep them when you replace it, for example after an update, add a volume: `-v zpl-config:/app/config`.

## In a Compose file

Your application prints to `zpl-printer`, port 9100:

```yaml
services:
  zpl-printer:
    image: ghcr.io/sshaizkhan/zpl-printer-emulator:6
    ports:
      - 4000:4000
```

A service with `depends_on` can wait for it with `condition: service_healthy`.

## In Testcontainers

The [Java client](../java-client/README.md#testcontainers) starts the image for a test, on free ports. In other languages, map the ports 4000 and 9100, and wait until `/api/health` answers and port 9100 is open. Only the first printer can be used then, because the ports of others are not mapped.

## In GitLab CI

```yaml
test:
  image: node:24
  services:
    - name: ghcr.io/sshaizkhan/zpl-printer-emulator:6
      alias: zpl-printer
  script:
    - npm test # prints to zpl-printer:9100, and reads labels from http://zpl-printer:4000
```

The [templates for GitLab CI](gitlab-ci.md) also wait for the printer and check ZPL files. On GitHub, use the [action](github-action.md).

## Build the images yourself

```bash
docker build -t zpl-printer-web .
```

```bash
docker build --build-arg APP_MODE=desktop -t zpl-printer-headless .
```

Compose builds and starts them too:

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

The emulator does not start when a value is not valid, such as `TCP_DELAY=2s`, and tells what it can be. An empty one counts as not set.

**Both images**, for the first printer in the web UI:
- `IS_ON` - Accept connections (default: true)
- `KEEP_TCP_SOCKET` - Keep connections alive (default: true)
- `SAVE_LABELS` - Save labels to disk (default: false)
- `LABELS_PATH` - Path to save labels (default: /app/labels)
- `FILETYPE` - Saved file type: 1 = PNG, 2 = PDF, 3 = raw ZPL (default: 3)
- `DENSITY` - Dots per mm: 6, 8, 12 or 24 (default: 8)
- `WIDTH` - Label width, at most 15 inches (default: 4)
- `HEIGHT` - Label height, at most 39 inches (default: 6)
- `UNIT` - Unit of the width and height: 1 or `in`, 2 or `cm`, 3 or `mm`, 4 = pixels, 96 to the inch (default: 1)
- `SIZE_FROM_ZPL` - Use the size in `^PW` and `^LL` instead, if the ZPL has one (default: false)
- `PROFILE` - How a kind of printer behaves, see [Printer profiles](api.md#printer-profiles) (default: `generic`)
- `ROLL_SIZE` - Labels on the roll, see [Paper on a roll](api.md#paper-on-a-roll) (default: endless). A restart does not add paper
- `SIMULATE_SPEED` - Set to `true` to print as slowly as a real printer, see [Print speed](api.md#print-speed)
- `LABEL_SENSOR` - Set to `true` to wait until labels are taken, see [Peel off and apply labels](api.md#peel-off-and-apply-labels)
- `MODEL`, `FIRMWARE`, `SERIAL_NUMBER` - What the printer says it is
- `ZPL_PAPER_OUT`, `ZPL_HEAD_OPEN`, `ZPL_RIBBON_OUT`, `ZPL_PRINTER_PAUSED`, `ZPL_HEAD_TOO_HOT` - Set to `true` to report that fault in `~HS` and hold every label
- `TCP_DELAY`, `TCP_NO_REPLY`, `TCP_DROP_AFTER` - Simulate a bad connection, see [Connection faults](api.md#connection-faults)
- `MAX_WAITING_LABELS`, `MAX_PENDING_BYTES` - What the printer keeps at most, see [A full printer](api.md#a-full-printer)
- `CONFIG_DIR` - Where the settings, stored files and waiting labels are kept (default: `/app/config`)
- `LABELARY_URL` - Render with a Labelary server, such as `https://api.labelary.com`, instead of offline. A label that gets no answer within 10 seconds is not printed, and the reason is in `renderErrors`

**Web:**
- `PORT` - Web UI and API port (default: 4000)
- `PASSWORD` - Password for the web UI and API, see [Password](api.md#password) (default: none)

**Headless:**
- `PORT` - TCP port of the printer (default: 9100)
- `HOST` - Bind address (default: 0.0.0.0)

A headless printer keeps a fault until the container is restarted without it. It then prints the labels that waited. Only a pause ends earlier, with `~PS`. It also keeps how many labels are left on the roll. For a new one, start it with another `ROLL_SIZE`, or once without it.

## Volumes

- `/app/config` - What printers have stored on drive `E:`, the labels that wait because of a fault, how many are left on the roll, and the settings of the printers in the web UI
- `/app/labels` - Saved labels
