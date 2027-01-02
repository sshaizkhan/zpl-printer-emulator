# HTTP API

The web application serves its API on the same port as its UI (4000 by default).

**By default there is no login**, and requests from any website are accepted. Anyone who can reach the port can change settings, including the folder labels are saved to. Keep it on a trusted network, or set a password.

## Password

Start the web application with the environment variable `PASSWORD` to protect the web app, the API and the Socket.IO events. Programs send the password with every request:

```bash
curl -s localhost:4000/api/config -H 'Authorization: Bearer <password>'
```

HTTP Basic works too, with any user name, such as `curl -u :<password>`. Without the right password, the answer is 401.

- **Browsers** show a login page. They stay logged in for 24 hours, until they log out, which counts for all tabs, or the server is restarted.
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
| POST | `/api/printers` | Add a new printer, with a `name` if you like. It gets the first port from 9100 that no printer or other program uses. The server holds it until the printer is started, for up to 10 seconds |
| DELETE | `/api/printers/:printerId` | Remove a printer (requires at least one remaining) |
| GET | `/api/printers/:printerId/config` | Get printer config |
| POST | `/api/printers/:printerId/config` | Update printer config |
| POST | `/api/printers/:printerId/tcp/start` | Start TCP server for printer |
| POST | `/api/printers/:printerId/tcp/stop` | Stop TCP server for printer |
| POST | `/api/printers/:printerId/print` | Print ZPL sent as `text/plain` |
| POST | `/api/printers/:printerId/check` | [Check](#check-zpl) ZPL sent as `text/plain` without printing it |
| GET | `/api/printers/:printerId/files` | List what the printer has [stored](#stored-formats-and-graphics): `[{ "name": "E:LOGO.GRF", "size": 1200 }]`, with the size in bytes |
| GET | `/api/printers/:printerId/status` | See whether faults hold labels |
| POST | `/api/printers/:printerId/roll` | Put in a new [roll of paper](#paper-on-a-roll) |
| POST | `/api/printers/:printerId/label-taken` | [Take the label](#peel-off-and-apply-labels) that peels off |
| POST | `/api/printers/:printerId/start-print` | Send the [start signal](#peel-off-and-apply-labels) of an applicator |
| GET, POST, DELETE | `/api/printers/:printerId/scenario` | See, start or cancel a [fault scenario](#fault-scenarios) |
| GET, POST, DELETE | `/api/printers/:printerId/diagnostics` | See [what happened](#diagnostics), keep the data too, or clear it |
| POST, GET, DELETE | `/api/printers/:printerId/recording` | Start, get or remove a [recording](#record-and-replay) |
| POST | `/api/replay` | [Replay](#record-and-replay) a recording with a new printer |
| GET | `/api/profiles` | List the [printer profiles](#printer-profiles) |
| GET | `/api/printers/:printerId/labels` | Get labels for a printer, or only those that [match](#labels) |
| GET | `/api/printers/:printerId/labels/wait` | [Wait](#wait-for-labels) until labels are printed |
| GET | `/api/printers/:printerId/labels/:labelId/image.png` | Get a label as a PNG file |
| GET | `/api/printers/:printerId/labels/:labelId/scan` | [Read](#read-the-barcodes) the barcodes in the image of a label |
| POST | `/api/printers/:printerId/labels/:labelId/compare` | [Compare](#compare-with-a-reference-image) a label with a reference image |
| DELETE | `/api/printers/:printerId/labels` | Clear all labels for a printer |
| DELETE | `/api/printers/:printerId/labels/:labelId` | Remove one label |

The same actions are available for the first printer without its ID: `/api/config`, `/api/tcp/start`, `/api/tcp/stop`, `/api/print`, `/api/check`, `/api/files`, `/api/status`, `/api/roll`, `/api/label-taken`, `/api/start-print`, `/api/scenario`, `/api/diagnostics`, `/api/recording` and `/api/labels`, including everything below `labels`.

Requests with JSON need the header `Content-Type: application/json`, or the answer is 400. Those that need no data, such as `roll`, work without a body.

Names that a request does not know are refused with 400, in its JSON and after the `?`. Otherwise, a test with `?txt=Order` would find any label.

Errors are JSON with the reason in `error`, such as `{ "error": "Printer not found" }`. `tcp/start` returns 409 when the port cannot be opened, and so does `config` when the printer is on and cannot listen at its new `host` and `port`. It then stays on at the old ones, and no setting is changed. Connections stay open too, and what they have sent is printed. A move to an address that works is like switching the printer off and on: it closes connections, and discards what it has received over TCP and not handled yet. `config` returns 400 when there is no such [setting](#settings), when one is not valid, such as `{"unit":"mm"}`, or when a label of this size cannot be printed. `error` tells what is possible, and no setting is changed.

## Send ZPL

`print` and `check` take the ZPL as it is, like the TCP port, so `^FDRack\north^FS` prints the backslash. For ZPL that is copied from source code, with line breaks as `\n`, add `?escapes=true`: `\n`, `\r`, `\t` and `\b` are then control characters, everywhere in the ZPL. Up to version 6.14 they always were. Other values than `true` and `false` are refused.

Text that is pasted in the web app is only changed where `\n` or `\r` is before a command or at the end.

### UTF-8

A printer only reads texts as UTF-8 after `^CI28`. Without it, each byte is a character of code page 850, so `Café` is printed as `Caf├®`. The emulator does the same, and [`fields`](#labels) has these characters too. A notification tells so, and so does the [check](#check-zpl). To print the text as it was meant, put `^CI28` after `^XA`.

The other character sets of `^CI` count as well. Barcodes are not concerned: they contain the bytes, which scanners read as UTF-8. This also counts for Code 128 (`^BC`), except in the modes `D` and `U`.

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
  ],
  "skipped": []
}
```

`problems` follows the order of the ZPL, and is empty when nothing was found. If there are more than 100, warnings are left out before errors. One more entry at the end then tells how many are missing, also as numbers in `omitted`: `{ "error": 0, "warning": 52, "info": 0 }`.

`skipped` has what was not checked, at most 100 parts, such as a barcode with a placeholder. Each has the same place as a problem, and instead of `severity` the `check` (`layout` or `scan`) and the [`reason`](check-findings.md#what-can-be-skipped). So a label without problems is only right as far as `skipped` is empty.

- `severity` is `error` when something is not printed or not a command, `warning` when it probably prints something else than meant, and `info` for what is good to know.
- `command` is the command it is about, or `null` for text that belongs to none.
- `line` and `column` start at 1. `start` and `end` are offsets in the ZPL.

It checks:

- **Commands:** whether they exist, whether their parameters have values that [Zebra's guide](https://docs.zebra.com/us/en/printers/software/zpl-pg.html) allows, and text that belongs to no command.
- **Structure:** a missing `^XA`, `^XZ` or `^FS`, fields without data, symbols (`^GS`) that do not exist, and formats or graphics that are not stored.
- **Data:** whether the font of a text has its characters in the emulator, whether it suits the barcode, is left out by the codes of `^BC`, or makes the barcode of another product, whether a `~` cuts it off, or `^FH` reads a part of it as the code of a letter, whether it fits in a PDF417 with the given rows and columns, wrong check digits, the size of `^GF` and `~DG` images and UTF-8 without `^CI28`, which a printer [prints as other characters](#utf-8).
- **Layout:** fields that start outside the label or are cut off, for the paper that is set for the printer, texts that need more lines than their `^FB` allows or are cut off by their `^TB`, and texts that cannot be seen on what is printed there. Texts with placeholders such as `{{name}}` or `<name>` are not checked for that, and what stands for the data of a barcode is not checked either. Labels of more than 16 million dots are only checked for where fields start.

- **Barcodes:** whether a scanner can read them on the finished label. The barcodes are read back from the image with [ZXing](https://github.com/zxing-cpp/zxing-cpp), so this finds texts, lines and images that are over a barcode or too close to it, barcodes that are too close to the edge of the label, and those that are white on black. Bars or squares of less than 0.15 mm are mentioned, because not every scanner can read them, and Data Matrix without quality 200 too. Barcodes with placeholders are not read. Neither are Code 11, Code 49, Codablock, MSI, Plessey, 2 of 5 except Interleaved, TLC39, postal barcodes and UPC/EAN extensions, which ZXing does not know.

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

Each label has an `id`, `zpl` (its source, including the stored formats and graphics it recalls, and [what earlier labels have set](#settings-for-later-labels) for it, so that it prints the same elsewhere), `fields` (its texts and barcodes), `image` (a PNG data URL), `timestamp` (when it was printed), `queuedAt`, `startedAt`, `width`, `height` and `printerId`. Labels are listed newest first. Each printer keeps its latest 50 in memory, so they are lost on restart unless saving is turned on.

`fields` follows the order of the ZPL:

```json
[
  { "type": "text", "data": "Order 42", "x": 50, "y": 50 },
  { "type": "code128", "data": "12345678", "x": 50, "y": 120 }
]
```

- `type` is `text` or the kind of barcode, such as `code128`, `ean13`, `qrcode` or `datamatrix`.
- `data` is decoded from the ZPL, not [read from the image](#read-the-barcodes). A check digit that the printer adds is missing. Data that a label gives to a stored format (`^XF`), or puts into another field (`^FE`), is listed. A `~` ends the data, as on a printer, unless it is written as `_7E` with `^FH`. A barcode that [could not be printed](#data-that-a-barcode-cannot-have) is missing.
- `x` and `y` are the values of `^FO` or `^FT`, in dots, also with `^MUM` and `^MUI`. For a `^FT` without a coordinate they tell where the field goes on after the last one, and for a PDF417 with `^FM` they are its first position.

Two filters work for `labels` and `labels/wait`. A label must match both if both are given:

- `text` - part of a text on the label, case-sensitive
- `barcode` - the complete data of a barcode on the label, as in `fields`. It also finds a label whose barcode is covered and cannot be read

### Wait for labels

```bash
curl -s 'localhost:4000/api/labels/wait?count=2&text=Order&timeout=5000'
```

It answers with the matching labels as soon as there are `count` of them (default 1, at most 50). Labels that are already printed count, so clear them before each test.

After `timeout` milliseconds (default 10000, at most 60000) it returns 408 and what is known about the cause:

```json
{ "error": "0 of 2 matching labels after 5000 ms", "found": 0, "printed": 1, "renderErrors": [], "waiting": 1, "heldBy": ["zplPaperOut"], "reason": "paper out" }
```

`printed` counts all labels, so `printed` above `found` means that labels arrived but did not match. `renderErrors` lists since the labels were last cleared what could not be rendered, also a single [barcode](#data-that-a-barcode-cannot-have), and labels that miss their `^XA` or `^XZ`.

### Data that a barcode cannot have

A barcode whose data does not suit it, such as an EAN-13 (`^BE`) with letters, is left out. The rest of the label is printed and counts, and `renderErrors` and a notification tell which barcode is missing and why. The [check](#check-zpl) reports it as an error. A label with nothing else, or with more than 50 of them, is not printed. A real printer can print such a barcode with other data instead.

### Read the barcodes

`fields` says what the ZPL asks for. `scan` says what a barcode reader finds in the finished image. Use a label's `id`, or `latest` for the newest label:

```bash
curl -s localhost:4000/api/labels/latest/scan
```

```json
{
  "barcodes": [{ "type": "code128", "data": "(00)340123450000010016", "x": 30, "y": 250 }],
  "unread": [{ "type": "qrcode", "data": "https://example.com", "reason": "unreadable" }]
}
```

`barcodes` has everything that was read, also from images on the label. A barcode that is there twice is listed twice.

- `type` has the names of `fields`.
- `data` is what a scanner returns, with check digits. Code 39 is read without its extension to all ASCII characters, so `/A` stays `/A`. In GS1 barcodes, the application identifiers are in parentheses, such as `(00)`. UPC-E has the 12 digits of the UPC-A number that it stands for. Codabar has its start and stop letters.
- `x` and `y` are about the left upper corner in the image, in dots.

`unread` has the barcodes of the ZPL for which nothing was read, with `type` and `data` as in `fields`. `reason` is one of:

- `unreadable` - something is over the barcode or too close to it, or it is white on black. [Check](#check-zpl) tells more.
- `unsupported` - ZXing does not know this kind of barcode. The list is in [Check ZPL](#check-zpl).

When the reader itself fails, the answer is 500, never an empty list.

**Compare the data with your own.** With mode `D` of `^BC`, the printer calculates the check digit of an SSCC and replaces the one in the ZPL. If your application saved `340123450000010017` and prints `^FD(00)340123450000010017`, `fields` has this number, but the barcode holds `(00)340123450000010016`. Only `scan` shows it. A placeholder for the check digit, such as a `0`, is fine.

**Look at the right label.** `labels/wait` also finds labels that were printed earlier, so clear the labels before each test, or give each test a printer of its own.

This reads a perfect image in software. Whether a scanner can read the print depends on the printer, the paper and the scanner too, so test that with the real ones.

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
{ "waiting": 2, "heldBy": ["zplPaperOut"], "reason": "paper out", "printing": false }
```

`heldBy` lists the settings that stop the printer. Set each to `false` to print the waiting labels, or send `~JA` to discard them. `print` returns the same fields except `printing`, and does not wait for a held label.

`printing` tells whether a copy is being printed. `~JA` does not stop that one, and it no longer counts in `waiting`. So nothing comes out any more once `waiting` is 0 and `printing` is `false`.

`saveErrors` is there when labels could not be saved to disk, for example because the folder is not writable. It lists the reasons since the labels were last cleared, the newest first. They are also in the log of the server, and as `not-saved` in the [diagnostics](#diagnostics). `print` does not fail then, because the label is printed.

It also has a reason that starts with `Settings not saved`, for every printer, for as long as the settings file cannot be written. The settings count, but are lost when the emulator is restarted. The same goes for `Waiting labels not saved` and `Stored files not saved`, which is about [stored formats and graphics](#stored-formats-and-graphics). These two are tried again every few seconds, and before the emulator stops. In headless mode, they are only in the log.

Waiting labels survive a restart of the emulator, also in headless mode: they still wait if the fault is still set, and are printed otherwise. They are kept in the folder `waiting-labels` beside the settings file. If the emulator is killed while it prints them, the labels of the last moment are printed again, which can be 25 or more at full speed: what is left is only saved a few times a second.

When the emulator is asked to stop, as with Ctrl + C or `docker stop`, it finishes the copy that is being printed, and keeps the others for the next start in the same way, with the complete labels that had just arrived. Only headless mode without [print speed](#print-speed) goes on for up to 5 seconds before that, because nobody may start it again.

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

- **Delay:** jobs keep their order, and are handled even if the client disconnects meanwhile. A change also counts for jobs that are already delayed, so `0` handles them at once. Switching the TCP server off discards them. Data is only read when it is its turn. So the [prefixes](#prefixes) count that the jobs before it have left, and a label fits into [a full printer](#a-full-printer) if a `~JA` before it has made room.
- **No reply:** the replies are lost. They are not sent later.
- **Drop:** what arrives after the cut is lost. Labels that are complete before it are printed, but replies that were not sent yet are lost. An incomplete label is not printed, and is listed in `renderErrors` if any of its fields had arrived. The next connection starts to count again, and one that is already open counts from when the setting is switched on, also if it was only off for a moment.

To refuse connections, use `tcp/stop`.

## Paper on a roll

The paper of a printer in Docker, in the GitHub Action or added through the API never ends, unless you put in a roll with a number of labels. The first printer of the desktop app and of the online demo, and one that is added in the web page, has 500 labels. The web page shows the roll beside the printer, as thick as its labels are with 0.15 mm of paper each, and "Infinite roll" in its settings makes it endless.

To put in a roll:

```bash
curl -X POST localhost:4000/api/roll -H 'Content-Type: application/json' -d '{"labels":7}'
```

Each printed copy takes one label. After the last one the printer is out of paper: the other labels wait, `heldBy` has `labelsLeft`, and `~HS` and `~HQES` report it. `/api/status` has the number in `labelsLeft`.

Send `/api/roll` again for a new roll. Without `labels`, it has as many as the one before, and `null` is endless again. `left` puts in one that was used, as in `{"labels":500,"left":20}`, but not an endless one. That does not clear other faults. A restart does not add paper: `labelsLeft` and the waiting labels are kept, and a batch goes on where it stopped. In headless mode, another `ROLL_SIZE` is a new roll. Settings that are sent to `/api/config` do not change the roll either.

## Print speed

Labels are printed as fast as they can be rendered. With the setting `simulateSpeed`, each copy takes as long as its length needs at the speed of the last `^PR` before the end of the label, or 4 inches per second:

- A label is in the list, and its `label` event is sent, once it is all the way out of the printer. Rendering is part of that time. If it takes longer, the label takes longer too.
- `queuedAt`, `startedAt` and `timestamp` of a label tell when it was received, started and finished. They are times of the same clock, so labels never seem to overlap. A label that waited over a restart counts as received then.
- A copy that has started is finished, also when a fault is set or `~JA` cancels the others. Only a printer that is removed stops at once.
- `print` does not wait for the labels, and commands such as `~HS` are answered meanwhile.

It takes no time to feed back paper, to cut, or to change the speed.

## Peel off and apply labels

With the setting `labelSensor`, the print mode matters. It is set with `^MM` or `media.printmode`, and starts as tear-off, where nothing waits.

- **Peel-off (`^MMP`):** after each copy, the next one waits until somebody takes the label. `heldBy` has `labelNotTaken`, and `presented` in `/api/status` is the ID of the label. `POST /api/label-taken` takes it. Send `{"labelId":"..."}` to take only this one: a late answer for another label gets 409.
- **Applicator (`^MMA`):** each copy waits for `POST /api/start-print`. `heldBy` has `noStartSignal`. A signal is for one copy, and one that comes while no label waits gets 409. A copy that is on its way out does not wait any more, so a signal during that time is for the next one, if there is one. `~JA` also cancels a signal that was sent for it.

Each label keeps the mode that was set at its end. Another `^MM` later, alone or in another label, only counts for the labels after it: a label for the applicator still waits for its signal, and a label that was peeled off must still be taken before the next one, whatever mode that has. A label that is refused because the printer is full [changes nothing](#a-full-printer).

`~HS` always reports the print mode, and whether a label waits to be taken. `~JA` cancels what waits, but the label that is presented must still be taken. After a restart, no label is presented and no print mode is set for new labels. Those that wait keep theirs.

This follows the description in Zebra's guide. The signals of a real applicator port have more states.

## Fault scenarios

A scenario sets and clears faults at an exact point of a job, so that a test does not depend on its timing. This one opens the printhead after the third label, and closes it two seconds later:

```bash
curl -X POST localhost:4000/api/scenario -H 'Content-Type: application/json' -d '{
  "version": 1,
  "steps": [
    { "printed": 3, "set": { "zplHeadOpen": true } },
    { "after": 2000, "set": { "zplHeadOpen": false } }
  ]
}'
```

- The steps run once, in their order. Each counts from the step before it, and the first one from the start.
- `printed` is a number of printed copies. The change is made before the next copy starts. `after` is a time in milliseconds, up to an hour.
- `set` has any of the [simulated faults](#settings), `tcpDelay`, `tcpNoReply` and `tcpDropAfter`.
- `GET /api/scenario` shows which steps are done. `DELETE` cancels the rest, and leaves the faults as they are. A [recording](#record-and-replay) has that too. Send it again to start from the first step.
- Faults can still be changed otherwise. That does not stop the scenario, and the last change counts.

Each printer has its own scenario. It does not survive a restart, but the faults do.

## Printer profiles

Printers differ in what they say and when they answer. The setting `profile` chooses one of the profiles that `GET /api/profiles` lists:

| Profile | Behaviour |
|---|---|
| `generic` | The default |
| `generic-300dpi` | 300 dpi |
| `silent-status` | Leaves `~HS` without an answer while paper or ribbon is out, the head is open or too hot, or the rewinder has a fault, as Zebra's guide says. All other commands are answered |

Choosing a profile changes the settings that it has: `model`, `firmware` and `density`. Those that are sent with it count more, and all of them can be changed later. Labels that already wait are printed with the new density. A serial number is never part of a profile.

`verified` tells whether a profile was compared with a real printer. None was so far. To add one, see [`core/profiles.js`](../core/profiles.js), add it to [`core/profiles.json`](../core/profiles.json) with its `source`, and increase `revision` when you change one. Only set `verified` if `source` links to the replies of the printer, with its model and firmware.

## Diagnostics

Each printer remembers its last 1000 events: connections, received data, commands, replies, labels, faults and errors. The web app shows them under **Diagnostics**.

```bash
curl -s localhost:4000/api/diagnostics
```

```json
{
  "printerId": "printer-1",
  "started": "2026-12-28T06:01:09.318Z",
  "data": false,
  "recording": null,
  "events": [
    { "seq": 7, "time": "2026-12-28T06:14:22.120Z", "type": "job", "job": 3, "connection": 2, "bytes": 5 },
    { "seq": 8, "time": "2026-12-28T06:14:22.121Z", "type": "reply", "job": 3, "connection": 2, "bytes": 82, "result": "sending" },
    { "seq": 9, "time": "2026-12-28T06:14:22.122Z", "type": "reply-sent", "job": 3, "connection": 2, "bytes": 82 }
  ]
}
```

- `connection`, `job` and `label` are numbers that show what belongs together. Everything of a job has its `connection`. Without one, it did not come over TCP, or already before a restart.
- `result` of a `reply` is `sending`, `suppressed` (`tcpNoReply`), `not connected` when the client had closed the connection, or `returned` to the HTTP API. `reply-sent` means that the operating system has taken it. The client can still miss it.
- `answered` is `false` for a command that this printer is set to ignore.
- `cancelled` has how many `copies` a `~JA` has stopped, and `active`: the label and copy that still comes out, if one was being printed.
- `printed` has how long the label `waited` and `took`, and `rendered` how long its image took, in milliseconds.
- `?after=8` returns only newer events. `seq` goes on when the events are cleared. After a restart of the server, it counts from 1 again, like `connection`, `job` and `label`. `started` then has another time, so ask once more without `after`.

[`core/trace.js`](../core/trace.js) lists all types. Label data, replies and values of `! U1 setvar` are left out, although error messages can quote a label. `POST /api/diagnostics` with `{"data":true}` also keeps the first 2000 characters of what is received and answered, from then on.

## Record and replay

A recording has everything that a printer received and did, with the times. A replay does the same with a new printer, and shows the first difference. This way, a problem from the field becomes a test:

```bash
curl -X POST localhost:4000/api/recording -H 'Content-Type: application/json' -d '{"data":true}'
```

```bash
curl -s localhost:4000/api/recording -o recording.json
```

```bash
curl -X POST 'localhost:4000/api/replay?ignore=image' -H 'Content-Type: application/json' --data-binary @recording.json
```

```json
{
  "match": false,
  "events": 12,
  "mismatch": {
    "event": 31,
    "type": "reply",
    "at": 2204.5,
    "expected": { "result": "sending", "reply": "..." },
    "actual": { "result": "suppressed", "reply": "..." }
  }
}
```

- **With `"data": true`, a recording contains all labels, replies, stored files and the serial number.** Only share it if they may be seen. Without it, they are left out. Such a recording shows what happened and when, but cannot be replayed.
- **What is compared:** replies for each connection, printed labels, errors, connections that the printer has reset, and what stopped it. `event` is the number `n` in the recording, or `null` for something that was not recorded. The IDs of labels may differ.
- **`ignore`** names what else may differ: `image`, `reply`, `error` or `status`. Images can change with an update of the emulator.
- **The new printer is on its own.** It has no port, saves no files and changes no other printer. Recorded replies are only compared, and never sent to it. It renders offline.
- **Times** are those of the recording, but nobody waits for them. What happens within a few milliseconds can come in another order than on the real clock.
- **At its start**, a recording has what waits, the copy that is being printed and a start signal that was sent for the next one. What came over TCP before and was not handled yet is missing: a label without its end, or what a `tcpDelay` holds. Start the recording before it is sent. The connections that were open are in `connections`, with what they had sent for `tcpDropAfter`.
- **At its end**, a recording can miss what was not finished: a label that was still in the printer, or data that had just arrived. A replay may print that. Any other label that was not recorded is a difference, also in the last moment. After `~JA`, only the copy that was being printed can still come out.
- A recording ends at 4 MB of data or 20000 events. `GET /api/recording` also works while it goes on, and `DELETE` stops and removes it. It is lost on restart, and cannot start while a [scenario](#fault-scenarios) runs.

## A full printer

A printer keeps a lot, but not everything, so that a test that goes wrong does not use up the memory. What does not fit is refused, and what it accepted before stays:

| Setting | Limit | Default |
|---|---|---|
| `maxWaitingLabels` | Labels that wait, with all their copies | 100000 |
| `maxPendingBytes` | Received ZPL that is not printed yet, in bytes of UTF-8: incomplete labels, delayed jobs and waiting labels | 100000000 |

`0` is no limit. Each printer has its own limits. Small ones test what your application does when a printer is full:

- **`print`** answers with 507 when labels were refused, and with their number in `refused`. The other labels of the request are accepted. A label with more copies than there is room for is refused as a whole.
- **A refused label changes nothing.** What it has between `^XA` and `^XZ` does not count: no settings, no [prefixes](#prefixes), and no files that it stores or deletes. What was sent before its `^XA`, such as a `~DG`, and the other formats of the request do count. A format that prints nothing is never refused, so files can be managed and settings changed while the printer is full.
- **Commands with a tilde are the exception.** A printer acts on them [when it receives them](https://docs.zebra.com/us/en/printers/software/zpl-pg/c-zpl-adv-techn-advanced-techniques/c-zpl-adv-techn-control-commands.html), before it knows whether the label around them fits. So `~JA`, `~PP` and `~PS` within a refused label still cancel, pause and resume, queries are answered, and `! U1` commands count too. They are done again when you send the same label again after a 507: a `~JA` then also cancels what others have sent meanwhile. Send them on their own if that matters.
- **HTTP on the printer port.** A complete `POST` gets 507, `"success": false` and the number of labels refused in `refused`. Headers and chunk sizes count toward the limit on data in transit, but only the labels in the decoded body need space in the queue. If a label exceeds `maxPendingBytes`, the printer skips the rest of that request, including a trailing `~JA`. The labels it skips count in `refused` too. A new request can follow on the same open connection.
- **Raw TCP.** A refused label is not printed. What happens next depends on the limit.
  - With `maxWaitingLabels`, the connection stays open, and what follows is handled. A `~JA` after the label cancels what waits.
  - With `maxPendingBytes`, the connection is reset, and what follows is lost. A `~JA` after the label does nothing. What was complete before it is still printed. The same goes for a label that only gets too large with the format that it recalls with `^XF`. A real printer stops reading instead.
- **When it is decided:** once the label is complete or has not gone on for 3 seconds, the client is silent for 100 ms or has been sending for half a second, and a [`tcpDelay`](#connection-faults) is over. Until then, all connections together can have `maxPendingBytes` and 1024 bytes more on the way, besides the labels that wait. A connection that sends more is reset at once.
- **Everywhere**, the reason is in `renderErrors`. `/api/status` has `"full": true` while one of the limits is reached, and `~HS` reports a full buffer. Received commands only count for that beyond 1024 bytes, because they take no room from labels before.
- **Commands** such as `~HS`, `~PS` and `~JA` still work, also over TCP, with up to 1024 bytes more than the limit. Data is handled in the order in which it was sent. After `~JA`, there is room for the labels that follow, and a `~HS` after those already counts them.

Lower limits do not remove labels that wait already, also after a restart.

## Stored formats and graphics

Formats stored with `^DF`, graphics stored with `~DG` or `~DY`, fonts stored with `~DU` or `~DY`, and labels saved as an image with `^IS` stay in the printer until they are deleted. Each printer has its own. Like on a real printer, a restart clears drive `R:`, which is used when the ZPL names none, and keeps what is on `E:`, `B:` and `A:`. Delete them all before a test that must not depend on an earlier one:

```bash
curl -X POST localhost:4000/api/print -H 'Content-Type: text/plain' -d '^XA^IDR:*.*^FS^IDE:*.*^FS^XZ'
```

What is kept is in the folder `stored-files` beside the settings file, with one file for each printer, and is deleted with the printer. Headless mode keeps it too, for its one printer. `^JBE` clears drive `E:`.

An image has the size of the label in dots, up to its `^PW`, and only black and white. `^PO`, `^PM`, `^LT`, `^LS` and `^JM` are left out of it, because the label that recalls it can have its own. It is also stored while a fault holds labels.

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

## Settings for later labels

`^LH`, `^LS`, `^LT`, `^JM`, `^PO`, `^PM`, `^LR`, `^CI`, `^FW`, `^CF`, `^BY`, `^CW` and `^PW` also count for the labels after them, as on a printer. What a label needs of them, and does not set itself, is written into its `zpl`: after `^XA^LH50,40^XZ`, the next one starts with `^XA^LH50,40`. A `^BY` that no barcode of the label uses is left out, for example.

`^JMB` prints with half the dots per mm: each dot of the label is two dots wide and high on the paper, so everything is twice as large and twice as far from the corner. It counts before the first `^FS` of a label, and until a `^JMA`. The width of `^PW` stays the same on the paper. Positions in `fields` and in the check are those of the label.

- `^JUS` saves these settings, the length, the speed and the print mode. `^JUR` goes back to what was saved, and `^JUF` to the start. Each counts at its place in the label, so what comes after `^JUS` is not saved.
- `~JR` resets the printer: it goes back to what was saved, or to the start, cancels the waiting labels and deletes the files on `R:`. Faults and a pause stay.
- All of it is lost when the emulator is restarted, also what was saved.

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
| `width`, `height`, `unit` | Label size, at most 15 x 39 inches. Units: 1 = inches, 2 = cm, 3 = mm, 4 = pixels, 96 to the inch |
| `sizeFromZpl` | `true` uses the size in the ZPL instead, see [Label size](#label-size) |
| `keepTcpSocket` | Keep the connection open after a label |
| `tcpDelay`, `tcpNoReply`, `tcpDropAfter` | Simulate a bad connection, see [Connection faults](#connection-faults) |
| `simulateSpeed` | `true` prints as slowly as a real printer, see [Print speed](#print-speed) |
| `labelSensor` | `true` waits for each label to be taken, or for a start signal, see [Peel off and apply labels](#peel-off-and-apply-labels) |
| `profile` | How a kind of printer behaves, see [Printer profiles](#printer-profiles) |
| `maxWaitingLabels`, `maxPendingBytes` | What the printer keeps at most, see [A full printer](#a-full-printer) |
| `model`, `firmware`, `serialNumber` | What the printer says it is. Without a serial number, one is made from the port |
| `saveLabels`, `path`, `filetype` | Save labels to disk, with the next free number. Several printers can use one folder. File types: 1 = PNG, 2 = PDF, 3 = raw ZPL |

Simulated faults are `true` or `false`:

- **Reported by `~HS`:** `zplPaperOut`, `zplPrinterPaused`, `zplHeadOpen`, `zplRibbonOut`, `zplHeadTooHot`
- **Not reported by any command:** `zplPaperJam`, `zplCutterFault`, `zplMotorOverheat`, `zplRewindFault`
- **Errors reported by `~HQES`:** `hqesMediaOut`, `hqesRibbonOut`, `hqesHeadOpen`, `hqesCutterFault`, `hqesPrintheadOverTemp`, `hqesMotorOverTemp`, `hqesBadPrintheadElement`, `hqesPrintheadDetectionError`
- **Warnings reported by `~HQES`:** `hqesMediaNearEnd`, `hqesNeedToCalibrateMedia` (`hqesRibbonNearEnd` up to version 6.17, which still works), `hqesReplacePrinthead`, `hqesCleanPrinthead`

All of them stop printing, except `hqesBadPrintheadElement`, `hqesPrintheadDetectionError` and the warnings. `~HQES` also reports `zplPrinterPaused`. Apart from that, `~HS` and `~HQES` report only their own settings: to simulate paper out for both, set `zplPaperOut` and `hqesMediaOut`.

## Set-Get-Do settings

A command must end with a space or a new line, or a printer does not answer it:

```bash
printf '! U1 getvar "device.languages"\r\n' | nc -w 1 localhost 9100
```

- **Can be changed:** `device.friendly_name`, `device.languages` (ZPL only), `device.location`, `ezpl.media_type`, `ezpl.print_method`, `media.printmode`, `media.speed`, `print.tone`. `media.speed` also takes `up` and `down`, and `print.tone` a step such as `+2.5` or `-1`. `ezpl.media_type` decides whether `^LL` counts. `media.speed` and `media.printmode` matter with [simulated speed](#print-speed) and the [label sensor](#peel-off-and-apply-labels). The others change replies, not how labels look.
- **Read only:** `appl.name`, `device.host_identification`, `device.host_status`, `device.unique_id`, `ezpl.print_width`, `head.latch`, `head.resolution.in_dpi`, `memory.flash_free`, `memory.ram_free`, `memory.ram_size`, `odometer.total_label_count`, `odometer.total_print_length`, `zpl.label_length`
- **Actions:** `device.pause`, `device.unpause`, `file.dir`

Changed settings and the odometer start again when the emulator is restarted.

## Socket.IO events

- `printers-state` — Full state (printers, activePrinterId, tcpStatuses, labelHistories)
- `printers-updated` — Printer list changed (add/remove)
- `config-updated` — Printer config changed
- `tcp-status` — TCP server started/stopped for a printer. `error` tells why it could not be started, as in `tcpStatuses` of `/api/printers`
- `print-status` — A fault stopped printing, a label was held, printing resumed, or a roll has fewer labels
- `label` — New label rendered for a printer
- `label-removed` — One label removed from a printer
- `labels-cleared` — Labels cleared for a printer

The web app sends two events while it plays an example. The server answers both with `{}`, or with an `error`:

- `example-settings` (printer ID, settings) — Change settings for as long as the example runs. They are not saved. The first one also starts the example: it switches off all faults, `labelSensor`, `simulateSpeed` and `disableHqes`, puts in an endless roll, and resets what ZPL has set for later labels
- `example-end` — Print what still waits, and put the settings and the roll back, except what somebody else has changed meanwhile, for example with `/api/config` or `/api/roll`. That is saved. What ZPL has set for later labels is as before the example, also what other clients have sent meanwhile. The server also does this when the connection ends. If several pages play an example on the same printer, it waits for the last one
