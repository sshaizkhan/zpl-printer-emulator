# HTTP API

The web application serves its API on the same port as its UI (4000 by default).

**By default there is no login**, and requests from any website are accepted. Anyone who can reach the port can change settings, including the folder labels are saved to. Keep it on a trusted network, or set a password.

## Password

Start the web application with the environment variable `PASSWORD` to protect the web app, the API and the Socket.IO events. Programs send the password with every request:

```bash
curl -s localhost:4000/api/config -H 'Authorization: Bearer <password>'
```

HTTP Basic works too, with any user name, such as `curl -u :<password>`. Without the right password, the answer is 401.

- **Browsers** show a login page. They stay logged in for 24 hours, until they log out or the server is restarted.
- **Guessing** is limited: after 10 wrong passwords in a minute, passwords from that address are refused with 429 until the minute is over. Browsers that are logged in are not affected. Behind a reverse proxy, all clients have the same address.
- **Other websites** are refused with 403, also with the right password.
- **HTTPS** needs a reverse proxy, without which the password can be read on the network. The proxy must keep the header `Host`, including the port, or send it as `X-Forwarded-Host`. In nginx: `proxy_set_header Host $http_host;`
- **Not protected** are the files of the web app, the licences, `/api/health`, and the TCP ports of the printers. Anyone who can reach those can print, as on a real printer.

## Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/health` | `{ "status": "ok" }` while the server runs, without a password |
| GET | `/api/login` | See whether there is a password, and whether this browser is logged in: `{ "required": true, "loggedIn": false }` |
| POST | `/api/login` | Log a browser in with `{ "password": "..." }`. The answer sets a cookie |
| POST | `/api/logout` | Log the browser out |
| GET | `/api/commands` | List the commands of ZPL: `[{ "name": "^LH", "label": "Origin of the label", "parameters": [{ "name": "x position", "expected": "a number from 0 to 32000" }, ...] }]` |
| GET | `/api/printers` | List all printers and get state |
| POST | `/api/printers` | Add a new printer |
| DELETE | `/api/printers/:printerId` | Remove a printer (requires at least one remaining) |
| GET | `/api/printers/:printerId/config` | Get printer config |
| POST | `/api/printers/:printerId/config` | Update printer config |
| POST | `/api/printers/:printerId/tcp/start` | Start TCP server for printer |
| POST | `/api/printers/:printerId/tcp/stop` | Stop TCP server for printer |
| POST | `/api/printers/:printerId/print` | Print ZPL sent as `text/plain` |
| POST | `/api/printers/:printerId/check` | [Check](#check-zpl) ZPL sent as `text/plain` without printing it |
| GET | `/api/printers/:printerId/files` | List what the printer has [stored](#stored-formats-and-graphics): `[{ "name": "E:LOGO.GRF", "size": 1200 }]`, with the size in bytes |
| GET | `/api/printers/:printerId/status` | See whether faults hold labels |
| GET | `/api/printers/:printerId/labels` | Get labels for a printer, or only those that [match](#labels) |
| GET | `/api/printers/:printerId/labels/wait` | [Wait](#wait-for-labels) until labels are printed |
| GET | `/api/printers/:printerId/labels/:labelId/image.png` | Get a label as a PNG file |
| POST | `/api/printers/:printerId/labels/:labelId/compare` | [Compare](#compare-with-a-reference-image) a label with a reference image |
| DELETE | `/api/printers/:printerId/labels` | Clear all labels for a printer |
| DELETE | `/api/printers/:printerId/labels/:labelId` | Remove one label |

The same actions are available for the first printer without its ID: `/api/config`, `/api/tcp/start`, `/api/tcp/stop`, `/api/print`, `/api/check`, `/api/files`, `/api/status` and `/api/labels`, including everything below `labels`.

Errors are JSON with the reason in `error`, such as `{ "error": "Printer not found" }`. `tcp/start` returns 409 when the port cannot be opened, and so does `config` when the printer is on and cannot listen at its new `host` and `port`. It then stays on at the old ones, and no setting is changed. `config` returns 400 for an invalid port or [connection fault](#connection-faults).

## Send ZPL

`print` and `check` take the ZPL as it is, like the TCP port, so `^FDRack\north^FS` prints the backslash. For ZPL that is copied from source code, with line breaks as `\n`, add `?escapes=true`: `\n`, `\r`, `\t` and `\b` are then control characters, everywhere in the ZPL. Up to version 6.14 they always were.

Text that is pasted in the web app is only changed where `\n` or `\r` is before a command or at the end.

## Check ZPL

`check` finds mistakes that a printer would silently ignore, or print as something else. It prints nothing.

```bash
curl -s localhost:4000/api/check -H 'Content-Type: text/plain' --data-binary @label.zpl
```

```json
{
  "problems": [
    {
      "severity": "warning",
      "message": "It does not fit on the label. Cut off: 115 dots at the right",
      "command": "^FD",
      "line": 3,
      "column": 1,
      "start": 31,
      "end": 64
    }
  ]
}
```

`problems` follows the order of the ZPL, has at most 100 entries, and is empty when nothing was found.

- `severity` is `error` when something is not printed or not a command, `warning` when it probably prints something else than meant, and `info` for what is good to know.
- `command` is the command it is about, or `null` for text that belongs to none.
- `line` and `column` start at 1. `start` and `end` are offsets in the ZPL.

It checks:

- **Commands:** whether they exist, whether their parameters have values that [Zebra's guide](https://docs.zebra.com/us/en/printers/software/zpl-pg.html) allows, and text that belongs to no command.
- **Structure:** a missing `^XA`, `^XZ` or `^FS`, fields without data, and formats or graphics that are not stored.
- **Data:** whether it suits the barcode, whether it fits in a PDF417 with the given rows and columns, wrong check digits, the size of `^GF` and `~DG` images, and other characters than ASCII without `^CI28`.
- **Layout:** fields that start outside the label or are cut off, for the paper that is set for the printer, and texts that need more lines than their `^FB` allows. Texts with placeholders such as `{{name}}` are not checked for that. Labels of more than 16 million dots are only checked for where fields start.

- **Barcodes:** whether a scanner can read them on the finished label. The barcodes are read back from the image with [ZXing](https://github.com/zxing-cpp/zxing-cpp), so this finds texts, lines and images that are over a barcode or too close to it, and barcodes that are white on black. Bars or squares of less than 0.15 mm are mentioned, because not every scanner can read them, and Data Matrix without quality 200 too. Barcodes with placeholders are not read. Neither are Code 11, Code 49, Codablock, MSI, Plessey, 2 of 5 except Interleaved, TLC39, postal barcodes and UPC/EAN extensions, which ZXing does not know.

The image is perfect, unlike a print. A barcode without a problem can still be unreadable when the printer is dirty or set too dark.

The parameters of commands that set up the printer, such as `^MM` or `^PR`, are not checked.

## Links with a label

The address of the web app or of the [online demo](https://sshaizkhan.github.io/zpl-printer-emulator/) can contain a label, which then opens in the designer. **Share** makes such links, and your application can too. Everything is after the `#`, which browsers do not send to the server:

```js
const link = `http://localhost:4000/#zpl=${encodeURIComponent(btoa('^XA^FO50,50^A0N,50^FDHello^FS^XZ'))}&name=Hello`;
```

| Parameter | Meaning |
|---|---|
| `zpl` | The ZPL in UTF-8, as Base64 |
| `zplz` | Instead of `zpl`, for shorter links: the ZPL compressed with raw DEFLATE, as Base64 with `-` and `_` |
| `name` | The name of the label |
| `values` | The values of its variables as JSON, such as `{"name":"Alex"}`. Those of a stored format have names such as `^FN1` |
| `open`, `close` | What stands before and after the name of a variable, if not `{{` and `}}` |
| `dpmm` | The dots per mm that the label is made for |

## Labels

Each label has an `id`, `zpl` (its source, including the stored formats and graphics it recalls), `fields` (its texts and barcodes), `image` (a PNG data URL), `timestamp`, `width`, `height` and `printerId`. Labels are listed newest first. Each printer keeps its latest 50 in memory, so they are lost on restart unless saving is turned on.

`fields` follows the order of the ZPL:

```json
[
  { "type": "text", "data": "Order 42", "x": 50, "y": 50 },
  { "type": "code128", "data": "12345678", "x": 50, "y": 120 }
]
```

- `type` is `text` or the kind of barcode, such as `code128`, `ean13`, `qrcode` or `datamatrix`.
- `data` is decoded from the ZPL, not scanned from the image. A check digit that the printer adds is missing. Data that a label gives to a stored format (`^XF`) is listed.
- `x` and `y` are the values of `^FO` or `^FT`, in dots.

Two filters work for `labels` and `labels/wait`. A label must match both if both are given:

- `text` - part of a text on the label, case-sensitive
- `barcode` - the complete data of a barcode on the label

### Wait for labels

```bash
curl -s 'localhost:4000/api/labels/wait?count=2&text=Order&timeout=5000'
```

It answers with the matching labels as soon as there are `count` of them (default 1, at most 50). Labels that are already printed count, so clear them before each test.

After `timeout` milliseconds (default 10000, at most 60000) it returns 408 and what is known about the cause:

```json
{ "error": "0 of 2 matching labels after 5000 ms", "found": 0, "printed": 1, "renderErrors": [], "waiting": 1, "heldBy": ["zplPaperOut"], "reason": "paper out" }
```

`printed` counts all labels, so `printed` above `found` means that labels arrived but did not match. `renderErrors` lists since the labels were last cleared what could not be rendered, and labels that miss their `^XA` or `^XZ`.

### Compare with a reference image

Use a label's `id`, or `latest` for the newest label. Send the reference as `image/png`:

```bash
curl -s 'localhost:4000/api/labels/latest/compare?tolerance=0.5' -H 'Content-Type: image/png' --data-binary @reference.png
```

```json
{ "match": false, "size": "812x1218", "expectedSize": "812x1218", "differentPixels": 9891, "differentPercent": 1.0001, "diff": "data:image/png;base64,..." }
```

`tolerance` is the percentage of pixels that may differ (default 0). `diff` shows the differences in red. Images of different sizes never match. An update of the emulator can change the rendering, so create the references again after one.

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

Waiting labels survive a restart of the emulator, also in headless mode: they still wait if the fault is still set, and are printed otherwise. They are kept in the folder `waiting-labels` beside the settings file. If the emulator is killed while it prints them, the last label can be printed again.

## Connection faults

These settings simulate a bad connection. They are off by default, can be combined, and only affect the TCP port, not `print`:

| Setting | What happens |
|---|---|
| `tcpDelay` | The printer answers and prints this many milliseconds late (at most 60000). `0` is off |
| `tcpNoReply` | `true` accepts and prints everything, but never answers |
| `tcpDropAfter` | Each connection is reset once it has sent this many bytes (at most 100000000). `0` is off |

```bash
curl -X POST localhost:4000/api/config -H 'Content-Type: application/json' -d '{"tcpDelay":2000}'
```

- **Delay:** jobs keep their order, and are handled even if the client disconnects meanwhile. A change also counts for jobs that are already delayed, so `0` handles them at once. Switching the TCP server off discards them.
- **No reply:** the replies are lost. They are not sent later.
- **Drop:** what arrives after the cut is lost. Labels that are complete before it are printed, but replies that were not sent yet are lost. An incomplete label is not printed, and is listed in `renderErrors` if any of its fields had arrived. The next connection starts to count again, and one that is already open counts from when the setting is switched on.

To refuse connections, use `tcp/stop`.

## A full printer

A printer keeps a lot, but not everything, so that a test that goes wrong does not use up the memory. What does not fit is refused, and what it accepted before stays:

| Setting | Limit | Default |
|---|---|---|
| `maxWaitingLabels` | Labels that wait, with all their copies | 100000 |
| `maxPendingBytes` | Received ZPL that is not printed yet, in bytes: incomplete labels, delayed jobs and waiting labels | 100000000 |

`0` is no limit. Each printer has its own limits. Small ones test what your application does when a printer is full:

- **`print`** answers with 507 when labels were refused, and with their number in `refused`. The other labels of the request are accepted. A label with more copies than there is room for is refused as a whole.
- **Over TCP**, a refused label is not printed. A connection that sends more than `maxPendingBytes` is reset, after its complete labels were taken. A real printer stops reading instead.
- **Everywhere**, the reason is in `renderErrors`. `/api/status` has `"full": true` while no other label can wait, and `~HS` reports a full buffer. Commands such as `~HS`, `~JA` and `~PS` still work.

Lower limits do not remove labels that wait already, also after a restart.

## Stored formats and graphics

Formats stored with `^DF`, graphics stored with `~DG` or `~DY`, fonts stored with `~DU` or `~DY`, and labels saved as an image with `^IS` stay in the printer until they are deleted. Each printer has its own. Like on a real printer, a restart clears drive `R:`, which is used when the ZPL names none, and keeps what is on `E:`, `B:` and `A:`. Delete them all before a test that must not depend on an earlier one:

```bash
curl -X POST localhost:4000/api/print -H 'Content-Type: text/plain' -d '^XA^IDR:*.*^FS^IDE:*.*^FS^XZ'
```

What is kept is in the folder `stored-files` beside the settings file, with one file for each printer, and is deleted with the printer. Headless mode keeps it too, for its one printer. `^JBE` clears drive `E:`.

An image has the size of the label in dots, up to its `^PW`, and only black and white. `^PO`, `^PM`, `^LT` and `^LS` are left out of it, because the label that recalls it can have its own. It is also stored while a fault holds labels.

A label that recalls something that is not stored is printed without it, and the reason is in `renderErrors`.

## Prefixes

`^CC`, `^CT` and `^CD` change the characters `^`, `~` and `,` for everything that is sent later, also over other connections. As on a printer, `^JUS` saves them, `^JUR` and `~JR` go back to the saved ones, and `^JUF` to the usual ones. `^HH` tells which ones count. The change is lost when the emulator is restarted.

The `zpl` of a label always has the usual characters. A `^` or `~` that was only text is in it as a code, such as `^FH^FDa_5Eb^FS`. `check` also names commands in `command` and `message` with the usual ones, but its positions are those in the ZPL that was sent.

## Label size

By default, labels have the size in the settings, like the paper in a printer:

- `^PW` limits the width that is printed. The paper stays as wide as it is.
- `^LL` sets the length only on continuous paper, after `^MNN`, or as `^LL400,Y`. When another length than that of the paper does not count, a notification says so.

With `sizeFromZpl`, a label is as wide as its `^PW` and as long as its `^LL`. What is missing comes from the settings:

```bash
curl -X POST localhost:4000/api/config -H 'Content-Type: application/json' -d '{"sizeFromZpl":true}'
```

All three commands stay for later labels, until other ZPL changes them, the size or density in the settings changes, or the emulator is restarted. `^LL` must come before the first `^FS`, or it counts from the next label. A label is at most 15 inches wide and 39 inches long.

## Copies

`^PQ` prints up to 1000 copies, and each is a label of its own. When it asks for pauses, the printer pauses until `~PS` or until `zplPrinterPaused` is set to `false`. `waiting` counts the copies that are left.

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
| `sizeFromZpl` | `true` uses the size in the ZPL instead, see [Label size](#label-size) |
| `keepTcpSocket` | Keep the connection open after a label |
| `tcpDelay`, `tcpNoReply`, `tcpDropAfter` | Simulate a bad connection, see [Connection faults](#connection-faults) |
| `maxWaitingLabels`, `maxPendingBytes` | What the printer keeps at most, see [A full printer](#a-full-printer) |
| `model`, `firmware`, `serialNumber` | What the printer says it is. Without a serial number, one is made from the port |
| `saveLabels`, `path`, `filetype` | Save labels to disk, with the next free number. Several printers can use one folder. File types: 1 = PNG, 2 = PDF, 3 = raw ZPL |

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

- **Can be changed:** `device.friendly_name`, `device.languages` (ZPL only), `device.location`, `ezpl.media_type`, `ezpl.print_method`, `media.printmode`, `media.speed`, `print.tone`. `ezpl.media_type` decides whether `^LL` counts. The others change replies, not how labels look.
- **Read only:** `appl.name`, `device.host_identification`, `device.host_status`, `device.unique_id`, `ezpl.print_width`, `head.latch`, `head.resolution.in_dpi`, `memory.flash_free`, `memory.ram_free`, `memory.ram_size`, `odometer.total_label_count`, `odometer.total_print_length`, `zpl.label_length`
- **Actions:** `device.pause`, `device.unpause`, `file.dir`

Changed settings and the odometer start again when the emulator is restarted.

## Socket.IO events

- `printers-state` — Full state (printers, activePrinterId, tcpStatuses, labelHistories)
- `printers-updated` — Printer list changed (add/remove)
- `config-updated` — Printer config changed
- `tcp-status` — TCP server started/stopped for a printer
- `print-status` — A fault stopped printing, a label was held, or printing resumed
- `label` — New label rendered for a printer
- `label-removed` — One label removed from a printer
- `labels-cleared` — Labels cleared for a printer
