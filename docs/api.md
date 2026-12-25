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
| GET | `/api/printers/:printerId/labels` | Get labels for a printer |
| DELETE | `/api/printers/:printerId/labels` | Clear all labels for a printer |
| DELETE | `/api/printers/:printerId/labels/:labelId` | Remove one label |

The same actions are available for the first printer without its ID: `/api/config`, `/api/tcp/start`, `/api/tcp/stop`, `/api/print` and `/api/labels`.

`tcp/start` returns 409 when the port cannot be opened. `config` returns 400 for an invalid port.

## Labels

Each label has an `id`, `zpl` (the source), `image` (a PNG data URL), `timestamp`, `width`, `height` and `printerId`. Labels are listed newest first. Each printer keeps its latest 50 in memory, so they are lost on restart unless saving is turned on.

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
| `saveLabels`, `path`, `filetype` | Save labels to disk. File types: 1 = PNG, 2 = PDF, 3 = raw ZPL |

Simulated faults are `true` or `false`:

- **Reported by `~HS`:** `zplPaperOut`, `zplPrinterPaused`, `zplHeadOpen`, `zplRibbonOut`, `zplHeadTooHot`
- **Errors reported by `~HQES`:** `hqesMediaOut`, `hqesRibbonOut`, `hqesHeadOpen`, `hqesCutterFault`, `hqesPrintheadOverTemp`, `hqesMotorOverTemp`, `hqesBadPrintheadElement`, `hqesPrintheadDetectionError`
- **Warnings reported by `~HQES`:** `hqesMediaNearEnd`, `hqesRibbonNearEnd`, `hqesReplacePrinthead`, `hqesCleanPrinthead`

Faults change the replies only. The printer still prints.

## Socket.IO events

- `printers-state` — Full state (printers, activePrinterId, tcpStatuses, labelHistories)
- `printers-updated` — Printer list changed (add/remove)
- `config-updated` — Printer config changed
- `tcp-status` — TCP server started/stopped for a printer
- `label` — New label rendered for a printer
- `labels-cleared` — Labels cleared for a printer
