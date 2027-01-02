# Contracts of the MCP tools

The MCP server lets an agent check, draw, scan and compare ZPL. This page tells what its tools accept and return, and how they use `core/`. [The server](../mcp-server/README.md) has the limits and how to start it.

**The server only has [`fix_label`](#fix_label) and [`write_labels`](#write_labels), unless `ZPL_MCP_ALL_TOOLS=true` adds the other tools of this page.** An agent gets the definition of each tool in every request, and pays for it with tokens and time.

The tools for [virtual printers](mcp-printers.md), and those that [fill in templates and change fields](mcp-editing.md), are on pages of their own, because the server only has them when they are turned on.

This is version 1. Each result has it as `contract: 1`. New optional parameters, keys and error codes do not change it. Everything else does, such as another meaning or default.

## Decision

**Each call gets a printer of its own, which opens no port.** The server uses `offline` of [`core/index.js`](../core/index.js), which has these functions:

| Function | What it does | Used by |
|---|---|---|
| `inspect(zpl, paper)` | `VirtualPrinter.inspect` on a new printer: the findings with their IDs, and what was skipped | `validate_label` |
| `fix(zpl, paper)` | Corrects what has one obvious correction, and inspects the result | `fix_label` |
| `check(zpl, paper)` | `VirtualPrinter.check` on a new printer: the list of `/api/check` | the fixtures |
| `listLabels(zpl, paper, { time })` | Finds the labels, with stored formats and graphics filled in. Prints none | all but `validate_label` and `get_command_reference` |
| `printLabel(label, paper, { copy, time })` | Prints one copy of one of them on another new printer | `render_label`, `scan_barcodes`, `compare_labels` |
| `completeLabel(label, paper)` | The ZPL of one of them with what earlier labels have set for it, and with all coordinates of `^FT`. Draws nothing | `inspect_label` |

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

## What the tools accept

`get_command_reference` is not about a label, so it has [parameters of its own](#get_command_reference), and so do [`fix_label`](#fix_label) and [`write_labels`](#write_labels), to be small. All others accept:

| Parameter | Type | Default | Meaning |
|---|---|---|---|
| `zpl` | text | required | The ZPL, as it is sent to a printer |
| `paper.width`, `paper.height` | number | `4`, `6` | The size in `paper.unit`, at most 15 x 39 inches |
| `paper.unit` | `in`, `cm`, `mm` | `in` | |
| `paper.density` | `6`, `8`, `12`, `24` | `8` | Dots per mm. 8 is 203 dpi, so the usual label has 812 x 1218 dots |

`offline` has the units as `1`, `2` and `3`, see [the settings](api.md#settings). Its unit `4` is left out, because its pixels are 1/96 inch and not dots.

Unknown parameters are refused. [The limits](../mcp-server/README.md#limits) bound the size of a request and its image.

`render_label`, `scan_barcodes` and `compare_labels` also accept these. `inspect_label` only has `label`:

| Parameter | Type | Default | Meaning |
|---|---|---|---|
| `label` | whole number | `1` | Which label of the ZPL, counted from 1 |
| `copy` | whole number | `1` | Which of its copies, counted from 1. Only serial numbers differ |
| `time` | `2026-01-31T14:30:00` | now | What `^FC` prints, without a time zone |

`validate_label` also accepts `formatsElsewhere` (default `false`). With `true`, a recalled format that is missing is a warning and no error, for a label whose format is already in the printer. With `overlaps: true` (default `false`), it also looks for [`text_overlaps`](check-findings.md#ids), which takes longer.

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

### `fix_label`

Checks a label, corrects what it can, and checks it again, in one call. It needs `file`, `zpl` or both:

| Parameter | Type | Default | Meaning |
|---|---|---|---|
| `file` | text | | A label file in the folder in which the client has started the server |
| `zpl` | text | | The ZPL itself. With `file`, the corrected label is saved there, in place of what the file had. Without it, it is in the result |
| `edits` | list of `{ old, new }` | | What the agent itself wants to change, before the check. Each `old` must fit at one place of the label only: `AA` fits twice in `AAA`. They are saved also if mistakes are left |
| `paper` | text | `4x6in 203dpi` | Width x height in `in`, `cm` or `mm`, and 152, 203, 300 or 600 dpi. If it is left out, the `^PW` and `^LL` of the ZPL count, after the edits. For a `file`, they only make the default larger, because a small `^PW` can be a mistake |
| `save` | `true`, `false` | `true` | Whether to save the corrected file. With `false`, the new ZPL is in the result |
| `image` | `true`, `false` | `false` | Whether to add the image of the first label, after the corrections. It has at most 250,000 dots, so a large label is drawn in a half or a third of its size. `render_label` has all dots. Only a server with `ZPL_MCP_ALL_TOOLS=true` has this parameter, because agents look at each label otherwise, which costs more than it helps |

```json
{
  "contract": 1,
  "verdict": "clean",
  "saved": true,
  "changes": [
    {
      "id": "cut_off",
      "message": "It does not fit on the label. Cut off: more than 150 dots at the right",
      "line": 6,
      "before": "^FO560,280",
      "after": "^FO337,280"
    }
  ],
  "left": [],
  "leftCount": 0,
  "paper": "4x6in 203dpi",
  "zpl": "^XA^CI28..."
}
```

- `verdict` is about the label after the changes, with the values of [`validate_label`](#validate_label).
- `changes` has what was corrected, with its [ID](check-findings.md#ids), and the commands before and after.
- `left` has what is not corrected or was not checked, at most 10, and `leftCount` counts all. The agent or the user has to look at it.
- `zpl` is the label as it is now, so that the agent can look for mistakes that no check knows. It is left out if the agent has sent it or its edits, unless there is a change to save, and for files of more than 8000 characters.
- `paper` is the paper that was guessed, such as `4x8in 203dpi`. It is left out if the call has one. A label for 300 dpi gets one with as many dots at 203 dpi, and a label that would be too large then gets 300 or 600 dpi.
- An empty file is not `clean`: `left` has a `no_label`.
- **`clean` is no proof that the label is right.** It only means that the check knows no mistake in it.

**What it corrects:**

| Mistake | Correction |
|---|---|
| A command with a mixed-up letter, such as `^F0` | The command that exists |
| A recalled format or graphic that is not stored | The name of the only one that is stored and not used |
| A QR code without its error correction and mode, or a Data Matrix without quality 200 | Adds it |
| A name such as `HX_4D20` in a text after `^FH`, which prints as `HXM20` | Writes its `_` as `_5F` |
| A text that cannot be seen on black | Adds `^FR`, so that it is white |
| No `^XZ` or `^FS`, or UTF-8 without `^CI28` | Adds it |
| A barcode or text that is cut off | Moves it if there is room. Otherwise it gets smaller, a text to 60% at most |
| A text over a barcode, or too close to it | Moves the text to the nearest free place |
| A QR code that is printed lower by the height of an earlier `^BY`, onto something else | Sets that height to 10 before it |
| A word that is too wide for the one line of its `^FB` | Makes it smaller, to 60% at most |
| A text over another text, a line or a barcode | Moves it down a little if it is below the other one. Otherwise one of them gets smaller, to 60% at most |
| A text with more lines than its `^FB`, or that the height of its `^TB` cuts off | Allows more lines, or more height |
| A barcode too close to the edge of the label | Moves it away from the edge |

- **Texts and data are printed as they were written.** What has no mistake stays as it is.
- **Each change is checked.** It only counts if there are fewer mistakes than before and no new kind, and if the field covers no other one that it did not cover before.
- **A `^PW` stays as it is.** If it is narrower than the paper, fields are only moved within it. If it cuts off several fields, `left` has a `print_width_narrow`, because either the `^PW` or the fields can be wrong.
- **Places and sizes are a guess**, so nothing is changed if the layout still has a mistake after all corrections.
- **It leaves alone what is not certain**, such as a wrong check digit, two formats that could be meant, or `_4D` after `^FH` in a barcode. That barcode can be right, so `left` only tells what to write if the `_` was meant. It moves nothing on labels that are turned or mirrored, or that use `^FT`, `^FR`, `^MU`, stored formats, serial numbers or the clock.

**What it can reach:** files that end with `.zpl`, `.zpl2`, `.zplii`, `.prn`, `.lbl` or `.txt`, are UTF-8, and are in that folder or below it. Links that lead out of it are refused. It saves the whole file at once, and only when the answer is within the limits. So an error means that the file is as it was. A server that was started in the root of a drive, as some clients do, reads no files.

**The same call again can change more.** An edit from `LOT` to `LOT-X` fits again afterwards. If a call had no answer, look at the file with `fix_label`, `save: false` and no `edits` before you send the edits again.

### `write_labels`

Writes one or many new labels from a layout, which tells what is where, but no sizes and positions. [The layout](layout.md) has its own page. The tool chooses the sizes of texts and barcodes that fit, and checks each label as `fix_label` does, except for texts that are printed over each other.

| Parameter | Type | Default | Meaning |
|---|---|---|---|
| `layout` | text | | The labels, with `===` between them. After `@data`, a label has CSV with the names of the columns in the first row. There is one label for each other row, with its values in place of `{column}`. See [what is refused](layout.md#several-labels) |
| `paper` | text | | As in `fix_label`. It is the same for all labels of a call |
| `file` | text | | Where the ZPL is saved, in place of what the file had. Without it, the ZPL is in the result |
| `font` | number | 2 mm | The smallest height of a text, in dots |

```json
{
  "contract": 1,
  "saved": true,
  "labels": 3,
  "unchecked": 0,
  "skipped": [],
  "skippedCount": 0,
  "left": [],
  "leftCount": 0
}
```

- **`left`** has at most 10 mistakes that the check found, each with the number of its `label`, an `id` and a `message`. `leftCount` has all. With `size_not_possible`, there was no room for a [size](layout.md#sizes) of the layout, and the message tells how large it is now.
- **`unchecked`** is how many labels at the end were not checked, because the check stops after 10 seconds. They are saved too, and the text of the answer tells which ones. Write them to another file to check them. This time includes the work on sizes. For labels of 4 x 2 inches with two barcodes each, it was enough to check all of 100, 112 of 200 and 19 of 500 on a cloud machine. Smaller batches are all checked.
- **`skipped`** has at most 10 parts of the check that did not run for another reason than the time, each with its `label`, its `check` (`layout` or `scan`), a [`reason`](check-findings.md#what-can-be-skipped) such as `too_large`, and a `message`. `skippedCount` has all. These labels are saved too. Only if `unchecked`, `skippedCount` and `leftCount` are all 0, everything fits and each barcode can be read.
- **At most 500 labels** are written in one call. This counts the labels, not the rows: two designs with 251 rows each are 502, which is a `limit_exceeded`.
- **A layout that cannot be printed** is an `invalid_arguments` that tells why, for example a wrong check digit or too little room. So is data that is ambiguous or damaged, or a label with nothing on it. Nothing is saved then, and a file stays as it was.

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
  "skippedCount": 1,
  "notAsked": ["overlaps"]
}
```

- `labels` is the number of labels in the ZPL. ZPL without one can be `clean` too, for example if it only has settings.
- `id` names the kind of mistake, and does not change. [All of them](check-findings.md#ids) are listed.
- `severity` is `error` when something is not printed or not a command, `warning` when it probably prints something else than meant, and `info` for what is good to know.
- `start` and `end` are offsets in `zpl` as it was sent: `zpl.slice(start, end)` in JavaScript is the part to change. They count UTF-16 code units from 0, so `é` is 1, an emoji is 2, and a CRLF is 2. `end` is not included. `line` and `column` start at 1, and `column` counts the same units. Only a line feed starts a line.
- `command` is `null` for text that belongs to no command. Do not search for words in `message`, they can change.
- `counts` has all findings. At most 100 are listed, errors first, and `omitted` has the number of the others.
- `skipped` has what was not checked, and where. `check` is `layout` or `scan`, and [the reasons](check-findings.md#what-can-be-skipped) are listed. At most 100 are listed, and `skippedCount` has the number of all.
- `notAsked` has the checks that the call has not turned on, which is only `overlaps`. They do not change the verdict, so without `overlaps: true`, `clean` says nothing about texts over each other.

`verdict` is the first of these that is true:

| Value | Meaning |
|---|---|
| `errors` | There is an error |
| `warnings` | There is a warning |
| `incomplete` | Nothing was found, but something was skipped |
| `clean` | All checks that were asked for ran and found at most information |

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

### `inspect_label`

It lists the texts, barcodes and graphics of one label in the order in which they are printed, without drawing them. At most 100 are listed. `first` (default `1`) is the field to start with, for the others.

```json
{
  "contract": 1,
  "status": "listed",
  "labels": 1,
  "label": 1,
  "density": 8,
  "revision": "138218ddeca9d715",
  "fields": [
    {
      "ref": "1.2",
      "type": "text",
      "data": "Same",
      "position": { "x": 50, "y": 190, "basis": "given", "command": "^FT" },
      "offset": { "x": 0, "y": 0 },
      "orientation": "R",
      "transforms": [],
      "source": { "start": 30, "end": 56, "line": 3, "column": 1 }
    }
  ],
  "fieldCount": 3,
  "unlocated": null
}
```

- `status` is `listed`, `nothing_to_print` or `label_not_found`, as for `render_label`. `fieldCount` is the number of all fields of the label.
- `revision` is a short name for exactly this `zpl`. [`patch_label_field`](mcp-editing.md#patch_label_field) needs it.
- `ref` has the number of the label and of the field in it, from 1. It stays the same for the same `zpl`. After a change, other fields can have it.
- `type` is `text`, one of [the barcodes of `fields`](api.md#labels), `box`, `circle`, `ellipse`, `diagonal`, `image`, `symbol` or `other`.
- `data` is what the ZPL asks for, as in [`fields`](api.md#labels). It is `null` for graphics, and empty for a field without data. It does not tell whether the field is visible, or whether a barcode can be read.

**Coordinates are where the ZPL places a field, and not the edges of what is drawn.** With `^FO`, this is the upper left corner of the field, and with `^FT` the lower left one. They are dots, also after `^MU`. The edges are not known without drawing the label: `render_label` shows them, and `scan_barcodes` has the place of each barcode that was read. `basis` tells how the position is known:

| `basis` | Meaning |
|---|---|
| `given` | `command` has it. A coordinate that `^FO` leaves out is 0 |
| `computed` | `^FT` leaves out a coordinate, so the field goes on after the one before it. The emulator has measured where, and a printer with other fonts can differ |
| `default` | There is no such command, so it is 0,0. `command` is `null` |
| `unknown` | As `computed`, but it cannot be told, for example because the label has a clock (`^FC`). `x` and `y` are `null` |

- `offset` is what `^LH`, `^LS` and `^LT` add to the position, also those of earlier labels.
- `orientation` is `N`, `R`, `I` or `B`, from the field or `^FW`. It is `null` for what cannot be turned.
- `transforms` has what else changes the place: `label_inverted` (`^POI`), `label_mirrored` (`^PMY`) and `label_doubled` (`^JMB`) for the whole label, and `right_justified` or `auto_justified` if the position is not the left side.

`source` is the part of `zpl` with the field, with offsets as those of a [finding](#validate_label). Settings before a field, such as `^CF`, are not in it. **It is `null` if it is not certain**, and `unlocated` tells why:

| `unlocated` | Meaning |
|---|---|
| `stored_format` | The label recalls a format (`^XF`), so its fields come from two places |
| `numbered_field` | The data of a field comes from another one, with `^FN` or `^FE` |
| `not_matched` | The fields that are printed are not those of the ZPL for another reason |

### `get_command_reference`

It accepts `names`, at most 10, or `search`, or both. `^FO`, `fo` and `^FO50,50` are the same name. Without a prefix, both `^PS` and `~PS` are looked up.

```json
{
  "contract": 1,
  "commands": [
    {
      "name": "^FO",
      "label": "Position of the top left corner",
      "format": "^FOx,y",
      "summary": "Sets where a field starts: its upper left corner.",
      "parameters": [{ "name": "x position", "expected": "a number from 0 to 32000" }],
      "example": "^XA\n^FO50,50\n^A0N,60^FDHere^FS\n^XZ",
      "emulated": true,
      "limit": null
    }
  ],
  "unknown": [],
  "matches": [],
  "matchCount": 0
}
```

- `parameters` are in their order, here without the others. It is empty for a command whose parameters the check does not know, which does not mean that it has none.
- `emulated` is `false` for a command that the emulator knows but ignores, so its effect cannot be seen or tested here. `limit` tells where it differs from a printer.
- `unknown` has the names that are no command of ZPL II.
- `matches` has the name and label of each command with all words of `search` in its name, label or summary. At most 20 are listed, and `matchCount` has the number of all.

It does not wait for calls that draw.

Nothing is written for this tool: names and parameters are those of `/api/commands`, `format`, `summary` and `example` are from [the examples](examples.md), and `core/check/emulation.js` has the rest.

### `compare_labels`

It draws a label as `render_label` does, and compares it with a reference, as [`/compare`](api.md#compare-with-a-reference-image) of the HTTP API does. It also accepts:

| Parameter | Type | Default | Meaning |
|---|---|---|---|
| `referenceZpl` | text | | Other ZPL, drawn with the same `paper`, `label`, `copy` and `time` |
| `referencePng` | text | | A PNG file as Base64, which can start with `data:image/png;base64,` |
| `tolerance` | 0 to 100 | `0` | The percentage of pixels that may differ |
| `includeDiff` | `true`, `false` | `false` | Whether the result has an image with the differences in red |

It needs exactly one reference. Nothing is read from a file or saved, so it cannot change an approved reference.

```json
{
  "contract": 1,
  "verdict": "different",
  "tolerance": 0,
  "differentPixels": 40,
  "differentPercent": 0.09706617486471401,
  "status": "rendered",
  "labels": 1,
  "label": 1,
  "copies": 1,
  "copy": 1,
  "width": 203,
  "height": 203,
  "density": 8,
  "blank": false,
  "problems": [],
  "reference": { "source": "zpl", "status": "rendered", "width": 203, "height": 203, "problems": [] }
}
```

| `verdict` | Meaning |
|---|---|
| `match` | At most `tolerance` percent of the pixels differ, also if it is exactly as much |
| `different` | More differ |
| `size_mismatch` | The images have different sizes, so their pixels are not compared. No tolerance allows this |
| `not_compared` | One of the two has no image, see `status` of the label and of `reference` |

- **A pixel differs** if its brightness does by more than 32 of 255. Transparent pixels are seen on white paper.
- **Look at `problems` of both.** If a graphic is missing on both labels, they still match.
- **A PNG is checked before it is unpacked:** it has to be as small as [the limits](../mcp-server/README.md#limits) allow for an image, and must not be interlaced. Otherwise, or if it is damaged, the call is an error.

## Resources

They only have fixed text of the server. Nothing of a label, a printer or the computer can be read.

| URI | Content |
|---|---|
| `zpl://commands` | `commands`: the name of each command, and what it is for |
| `zpl://commands/{code}` | `commands`: what `get_command_reference` returns for them. The code has no `^` or `~`, so `PS` has both `^PS` and `~PS` |
| `zpl://profiles` | `profiles`: the `id` and `name` of each |
| `zpl://profiles/{id}` | `profile`, as in [`core/profiles.json`](../core/profiles.json) |
| `zpl://examples/{id}` | The ZPL of a label, as plain text. All are in the list |

All but the examples are JSON, with `contract` and the `version` of the server. A URI has to be exactly one of these, with capital letters in the code. Any other is an error of the protocol with the code -32602.

## Prompts

| Prompt | Arguments | What it tells the agent to do |
|---|---|---|
| `correct_label` | `zpl`, and if you like `problem` and `barcode` | Correct the label with `fix_label`. With `ZPL_MCP_ALL_TOOLS=true`, prove it with the check, the barcodes and a comparison. Without it, no tool can prove the data of `barcode`, and the prompt says so |
| `test_paper_out` | `zpl`, and if you like `barcode` | Check that the label comes out once after paper out. Without `ZPL_MCP_PRINTERS=true`, it only tells how to turn on the tools that it needs |

Getting a prompt calls no tool. The ZPL is a message of its own, which the instructions call data. An argument that is missing or not known is an error of the protocol with the code -32602.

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

`source` of a finding is the part of the ZPL that its offsets select. [`fixtures/compare.json`](../fixtures/compare.json) has reference images for `compare_labels`, and the test of the HTTP API uses them too.

The image of a label is not compared in `tools.json`, because [other fixtures](../fixtures/README.md) do that.

## The package

`core/` is private, so the npm package cannot depend on it. The server is one bundle, like the VS Code extension. `mcp-server/build.mjs` makes it. It only needs `core/`, `mcp-server/`, `LICENSE` and `licenses/`, with the packages of the first two installed:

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
