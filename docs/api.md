# HTTP API

The web application serves its API on the same port as its UI (4000 by default).

**There is no authentication**, and requests from any website are accepted. Anyone who can reach the port can change settings, including the folder labels are saved to. Keep it on a trusted network.

## Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/printers` | List all printers and get state |
| POST | `/api/printers` | Add a new printer |
| DELETE | `/api/printers/:printerId` | Remove a printer (requires at least one remaining) |
| GET | `/api/printers/:printerId/config` | Get printer config |
| POST | `/api/printers/:printerId/config` | Update printer config |
| POST | `/api/printers/:printerId/tcp/start` | Start TCP server for printer |
| POST | `/api/printers/:printerId/tcp/stop` | Stop TCP server for printer |
| POST | `/api/printers/:printerId/print` | Print ZPL sent as `text/plain` |
| GET | `/api/printers/:printerId/status` | See whether faults hold labels |
| GET | `/api/printers/:printerId/labels` | Get labels for a printer |
| DELETE | `/api/printers/:printerId/labels` | Clear all labels for a printer |
| DELETE | `/api/printers/:printerId/labels/:labelId` | Remove one label |

The same actions are available for the first printer without its ID: `/api/config`, `/api/tcp/start`, `/api/tcp/stop`, `/api/print`, `/api/status` and `/api/labels`.

`tcp/start` returns 409 when the port cannot be opened. `config` returns 400 for an invalid port.

## Labels

Each label has an `id`, `zpl` (the source), `image` (a PNG data URL), `timestamp`, `width`, `height` and `printerId`. Labels are listed newest first. Each printer keeps its latest 50 in memory, so they are lost on restart unless saving is turned on.

## Printer replies

`print` returns what the printer answers in `response`, which is empty if nothing was asked:

```bash
curl -X POST localhost:4000/api/print -H 'Content-Type: text/plain' -d '~HQSN'
```

```json
{ "success": true, "response": "\u0002SERIAL NUMBER\r\nEMU00009100\u0003", "waiting": 0, "heldBy": [], "reason": "" }
```

## Faults and waiting labels

While a fault is set, the printer accepts labels but does not print them. `/api/status` returns:

```json
{ "waiting": 2, "heldBy": ["zplPaperOut"], "reason": "paper out" }
```

`heldBy` lists the settings that stop the printer. Set each to `false` to print the waiting labels, or send `~JA` to discard them. `print` returns the same fields, and does not wait for a held label.

Labels wait in memory, so they are lost on restart. Switching the TCP server off and on keeps them.

## Settings

Send only the settings to change:

```bash
curl -X POST localhost:4000/api/config -H 'Content-Type: application/json' -d '{"width":"2","height":"1","density":"12"}'
```

| Setting | Meaning |
|---|---|
| `name`, `host`, `port` | Printer name and TCP address |
| `density` | Dots per mm: 6, 8, 12 or 24 |
| `width`, `height`, `unit` | Label size. Units: 1 = inches, 2 = cm, 3 = mm, 4 = pixels |
| `keepTcpSocket` | Keep the connection open after a label |
| `model`, `firmware`, `serialNumber` | What the printer says it is. Without a serial number, one is made from the port |
| `saveLabels`, `path`, `filetype` | Save labels to disk. File types: 1 = PNG, 2 = PDF, 3 = raw ZPL |

Simulated faults are `true` or `false`:

- **Reported by `~HS`:** `zplPaperOut`, `zplPrinterPaused`, `zplHeadOpen`, `zplRibbonOut`, `zplHeadTooHot`
- **Not reported by any command:** `zplPaperJam`, `zplCutterFault`, `zplMotorOverheat`, `zplRewindFault`
- **Errors reported by `~HQES`:** `hqesMediaOut`, `hqesRibbonOut`, `hqesHeadOpen`, `hqesCutterFault`, `hqesPrintheadOverTemp`, `hqesMotorOverTemp`, `hqesBadPrintheadElement`, `hqesPrintheadDetectionError`
- **Warnings reported by `~HQES`:** `hqesMediaNearEnd`, `hqesRibbonNearEnd`, `hqesReplacePrinthead`, `hqesCleanPrinthead`

All of them stop printing, except `hqesBadPrintheadElement`, `hqesPrintheadDetectionError` and the warnings. `~HQES` also reports `zplPrinterPaused`. Apart from that, `~HS` and `~HQES` report only their own settings: to simulate paper out for both, set `zplPaperOut` and `hqesMediaOut`.

## Set-Get-Do settings

A command must end with a space or a new line, or a printer does not answer it:

```bash
printf '! U1 getvar "device.languages"\r\n' | nc -w 1 localhost 9100
```

- **Can be changed:** `device.friendly_name`, `device.languages` (ZPL only), `device.location`, `ezpl.media_type`, `ezpl.print_method`, `media.printmode`, `media.speed`, `print.tone`. They change replies, not how labels look.
- **Read only:** `appl.name`, `device.host_identification`, `device.host_status`, `device.unique_id`, `ezpl.print_width`, `head.latch`, `head.resolution.in_dpi`, `memory.flash_free`, `memory.ram_free`, `memory.ram_size`, `odometer.total_label_count`, `odometer.total_print_length`
- **Actions:** `device.pause`, `device.unpause`, `file.dir`

Changed settings and the odometer start again when the emulator is restarted.

## Socket.IO events

- `printers-state` — Full state (printers, activePrinterId, tcpStatuses, labelHistories)
- `printers-updated` — Printer list changed (add/remove)
- `config-updated` — Printer config changed
- `tcp-status` — TCP server started/stopped for a printer
- `print-status` — A fault stopped printing, a label was held, or printing resumed
- `label` — New label rendered for a printer
- `labels-cleared` — Labels cleared for a printer
