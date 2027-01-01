# Contracts of the MCP tools

The MCP server lets an agent check, draw and scan ZPL. This page tells what its tools accept and return, and how they use `core/`. [The server](../mcp-server/README.md) has the limits and how to start it.

The tools for virtual printers are on [a page of their own](mcp-printers.md), because the server only has them when they are turned on.

This is version 1. Each result has it as `contract: 1`. New optional parameters, keys and error codes do not change it. Everything else does, such as another meaning or default.

## Decision

**Each call gets a printer of its own, which opens no port.** The server uses `offline` of [`core/index.js`](../core/index.js), which has these functions:

| Function | What it does | Used by |
|---|---|---|
| `inspect(zpl, paper)` | `VirtualPrinter.inspect` on a new printer: the findings with their IDs, and what was skipped | `validate_label` |
| `check(zpl, paper)` | `VirtualPrinter.check` on a new printer: the list of `/api/check` | the fixtures |
| `listLabels(zpl, paper, { time })` | Finds the labels, with stored formats and graphics filled in. Prints none | `render_label`, `scan_barcodes` |
| `printLabel(label, paper, { copy, time })` | Prints one copy of one of them on another new printer | `render_label`, `scan_barcodes` |

```mermaid
flowchart TD
    Call["ZPL and paper of one call"] --> Check["inspect: new printer"]
    Call --> List["listLabels: new printer without paper"]
    Check --> Findings["Findings"]
    List -->|"labels that wait"| Print["printLabel: new printer with one copy"]
    Print --> Image["PNG, and the fields of its ZPL"]
    Image --> Read["readLabel: what is in the pixels"]
```

- **Why not `render()` alone:** it draws one label as it is. It does not know stored formats, graphics, serial numbers, changed prefixes, or what an earlier label has set. The printer fills all of this in first, so the tools use the printer.
- **Why not one printer for all calls:** `inspect` works on copies of the media, prefixes and storage, but of those that the printer has at that moment. An earlier print would change the next answer.
- **Why `listLabels` has no paper:** nothing in ZPL can load it, so every label waits and can be counted before one is drawn. A pause would not do, because `~PS` ends it.
- **What calls share:** only the two WebAssembly modules, the renderer and the barcode reader. They keep nothing about a label.
- **What is not reachable:** `offline` refuses each setting but the paper. So there is no host, port, folder, fault or Labelary server to set, and `LABELARY_URL` does not count.

## What all three tools accept

| Parameter | Type | Default | Meaning |
|---|---|---|---|
| `zpl` | text | required | The ZPL, as it is sent to a printer |
| `paper.width`, `paper.height` | number | `4`, `6` | The size in `paper.unit`, at most 15 x 39 inches |
| `paper.unit` | `in`, `cm`, `mm` | `in` | |
| `paper.density` | `6`, `8`, `12`, `24` | `8` | Dots per mm. 8 is 203 dpi, so the usual label has 812 x 1218 dots |

`offline` has the units as `1`, `2` and `3`, see [the settings](api.md#settings). Its unit `4` is left out, because its pixels are 1/96 inch and not dots.

Unknown parameters are refused. [The limits](../mcp-server/README.md#limits) bound the size of a request and its image.

`render_label` and `scan_barcodes` also accept:

| Parameter | Type | Default | Meaning |
|---|---|---|---|
| `label` | whole number | `1` | Which label of the ZPL, counted from 1 |
| `copy` | whole number | `1` | Which of its copies, counted from 1. Only serial numbers differ |
| `time` | `2026-01-31T14:30:00` | now | What `^FC` prints, without a time zone |

`validate_label` also accepts `formatsElsewhere` (default `false`). With `true`, a recalled format that is missing is a warning and no error, for a label whose format is already in the printer.

## How ZPL is read

- **Labels:** a format from `^XA` to `^XZ` with something to print is a label. One that only changes settings, or stores a format with `^DF`, is none and has no number.
- **Copies:** `^PQ` gives one label with `copies`, not several labels. At most 1000 count, as on the printer.
- **Settings:** what a label sets counts for those after it, as on a printer. This ends with the call.
- **Stored formats and graphics:** they count if the same `zpl` stores them before they are recalled. Nothing else is stored, so send them together.
- **Paper:** `^PW` and `^LL` change the size in the same cases as on a printer with its [usual settings](api.md#settings). The size of the image is always in the result.
- **`~JA` and `~JR`** cancel all labels before them in the same `zpl`, because those still wait.
- **Queries** such as `~HS` are not answered.

## Results

Each result has `structuredContent` as below, and a short text with the same facts. The text has at most 20 findings, and tells how many it leaves out.

### `validate_label`

```json
{
  "contract": 1,
  "verdict": "warnings",
  "labels": 1,
  "findings": [
    {
      "id": "cut_off",
      "severity": "warning",
      "message": "It does not fit on the label. Cut off: more than 150 dots at the right",
      "command": "^BC",
      "line": 6,
      "column": 1,
      "start": 161,
      "end": 202
    }
  ],
  "counts": { "error": 0, "warning": 1, "info": 0 },
  "omitted": { "error": 0, "warning": 0, "info": 0 },
  "skipped": [
    {
      "check": "scan",
      "reason": "has_problem",
      "message": "This barcode has another problem, so it was not read",
      "command": "^BC",
      "line": 6,
      "column": 1,
      "start": 161,
      "end": 202
    }
  ],
  "skippedCount": 1
}
```

- `labels` is the number of labels in the ZPL. ZPL without one can be `clean` too, for example if it only has settings.
- `id` names the kind of mistake, and does not change. [All of them](check-findings.md#ids) are listed.
- `severity` is `error` when something is not printed or not a command, `warning` when it probably prints something else than meant, and `info` for what is good to know.
- `start` and `end` are offsets in `zpl` as it was sent: `zpl.slice(start, end)` in JavaScript is the part to change. They count UTF-16 code units from 0, so `é` is 1, an emoji is 2, and a CRLF is 2. `end` is not included. `line` and `column` start at 1, and `column` counts the same units. Only a line feed starts a line.
- `command` is `null` for text that belongs to no command. Do not search for words in `message`, they can change.
- `counts` has all findings. At most 100 are listed, errors first, and `omitted` has the number of the others.
- `skipped` has what was not checked, and where. `check` is `layout` or `scan`, and [the reasons](check-findings.md#what-can-be-skipped) are listed. At most 100 are listed, and `skippedCount` has the number of all.

`verdict` is the first of these that is true:

| Value | Meaning |
|---|---|
| `errors` | There is an error |
| `warnings` | There is a warning |
| `incomplete` | Nothing was found, but something was skipped |
| `clean` | All checks ran and found at most information |

A label with warnings does not pass: a text that is cut off is only a warning.

### `render_label`

```json
{
  "contract": 1,
  "status": "rendered",
  "labels": 1,
  "label": 1,
  "copies": 1,
  "copy": 1,
  "width": 812,
  "height": 1218,
  "density": 8,
  "blank": false,
  "problems": []
}
```

The PNG is the image content of the result, and is not repeated as text. `labels` is the number of labels in the ZPL, so an agent sees when there are others. `width` and `height` are the dots of the image. `blank` tells that no dot is black. `problems` are messages about what is missing, such as a graphic that is not stored. Those about stored files can belong to another label of the same ZPL. At most 20 are listed. Without an image, `width`, `height` and `blank` are `null`, and `copies` is `null` if there is no such label.

| `status` | Meaning | Image |
|---|---|---|
| `rendered` | This is the label, maybe without what is in `problems` | yes |
| `nothing_to_print` | The ZPL has no label. `problems` tells why, if it is a mistake | no |
| `label_not_found` | `label` is above `labels`, or `copy` above `copies` | no |
| `not_rendered` | The label cannot be drawn, for the reason in `problems` | no |

### `scan_barcodes`

It draws the label in the same way, and reads the image. The image is not in the result. It also accepts `expected`: `[{ "type": "code128", "data": "0012345678" }]`. `type` is one of [those of `fields`](api.md#labels), and can be left out. For a barcode that must be there twice, list it twice.

```json
{
  "contract": 1,
  "status": "rendered",
  "labels": 1,
  "label": 1,
  "copies": 1,
  "copy": 1,
  "width": 812,
  "height": 1218,
  "density": 8,
  "blank": false,
  "verdict": "failed",
  "barcodes": [],
  "unread": [{ "type": "code128", "data": "0012345678", "reason": "unreadable" }],
  "expected": [{ "type": "code128", "data": "0012345678", "result": "unreadable" }],
  "problems": []
}
```

- `barcodes` is what was read from the pixels: `type`, `data`, and `x` and `y` in dots. `unread` is what the ZPL asks for and nobody has read. The `data` of both is [not always the same](api.md#read-the-barcodes), for example with a check digit. All data is text, so zeros at the start stay.
- **An expected barcode is only compared with `barcodes`.** That the ZPL contains it never counts. Each barcode that was read counts for one expected one.

| `result` | Meaning |
|---|---|
| `matched` | It was read, with this data and type |
| `mismatched` | Not this one, but another barcode that could stand for it was read and is not expected |
| `unreadable` | The ZPL has it, but it cannot be read from the image |
| `unsupported` | The ZPL has it, but the reader does not know this kind |
| `skipped` | There is no image to read, see `status` |
| `missing` | None of these |

`verdict` is `matched` if every result is `matched`, and `not_checked` without `expected`. It is `incomplete` if all others are `unsupported` or `skipped`, and else `failed`. Barcodes that were read but not expected are in `barcodes`, and do not change it.

A barcode that was read is proof about this image and this reader. It says nothing about a print.

## Errors

A label with mistakes is a successful call with findings. An error means that there is no answer. It has `isError: true`, so that the agent sees it and can correct the call:

```json
{ "contract": 1, "error": { "code": "invalid_arguments", "message": "density must be 6, 8, 12 or 24, not 10" } }
```

| `code` | Meaning |
|---|---|
| `invalid_arguments` | A parameter is missing, unknown or not valid |
| `limit_exceeded` | The call is larger than the server allows |
| `timeout` | It took too long and was stopped |
| `internal_error` | The renderer, the reader or the server has failed. The label is neither right nor wrong |

An unknown tool, or a message that is no valid request, is an error of the protocol instead. A call that the client cancels gets no answer. No message repeats the whole ZPL.

## Fixtures

[`fixtures/tools.json`](../fixtures/tools.json) has labels with what the core finds, prints and reads for them. `core/test/offline.test.js` runs them, and the tests of the server use the same ones. `shipping-broken` and `shipping-fixed` are for the demo: the barcode is cut off, and the corrected label differs only in its position.

`source` of a finding is the part of the ZPL that its offsets select. The image of a label is not compared there, because [other fixtures](../fixtures/README.md) do that.

## The package

`core/` is private, so the npm package cannot depend on it. The server is one bundle, like the VS Code extension. `mcp-server/build.mjs` makes it:

- **Code:** esbuild puts `core/` and its packages into the bundle. `core/labelize.js` and `core/zxing.js` look for their WebAssembly in `node_modules`, so files that read it from the folder of the bundle replace them.
- **WebAssembly:** `labelize_wasm_bg.wasm` of `@goodboy008/labelize-wasm` and `zxing_reader.wasm` of `zxing-wasm` are copied beside it.
- **Licences:** `LICENSE` and the folder `licenses/` are copied too. `licenses/THIRD_PARTY.txt` has the packages of the server too, such as the MCP SDK.

## Known limits

The core cannot do these yet. The server must not hide them:

- **Not everything that is left out is in `skipped`:** whether the data suits a barcode is not checked when it comes from a stored format, a placeholder, `^FC` or `^FE`, nor are the parameters of commands that set up the printer. The verdict `clean` does not cover them.
- **Messages about missing files and barcodes have no position** in `problems`. `validate_label` has it.
- **`time` does not reach the check.** It draws `^FC` with the time of the computer, so a date at the edge of a label can fit at one time and not at another. The position in `fields` of a `^FT` without coordinates after a `^FC` has the same problem. The image does not.
- **Drawing cannot be interrupted**, because the WebAssembly runs in one piece. So the server draws in a thread, and ends the thread to stop a call.
- **A failure while printing is written to the error output** by `core/copy-printer.js`. It is the message of an exception, which can have a part of the label. The server discards what its thread writes, and answers with `internal_error`.
