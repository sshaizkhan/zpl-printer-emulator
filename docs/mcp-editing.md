# Contracts of the MCP tools for templates and fields

With `ZPL_MCP_EDITING=true`, [the MCP server](../mcp-server/README.md#templates-and-fields) also has four tools that return changed ZPL. [The other contracts](mcp-contracts.md) tell about the version, `zpl`, `paper`, errors and offsets, and count here too. No tool saves a file or prints.

## Templates

`template` is ZPL with values that change. There are two kinds, and one template can have both:

| | Placeholders | Stored format |
|---|---|---|
| In the ZPL | `^FD{{name}}^FS`, anywhere | `^FN1"Name"^FS` in a label with `^DF` |
| Name of the value | `name` | `^FN1` |
| Filled in by | The sender, before it is sent | The printer, when `^XF` recalls the format |
| `populate_template` returns | The template with the values in it | The format, and a label that recalls it with the values |

They are filled in by the same code as in the [designer](../README.md) of the web app. A format that the same ZPL recalls already gets no values. Other marks than `{{` and `}}` are not supported.

**Values are text**, as in `{ "name": "Box", "code": "00042" }`. A number is refused, because its zeros at the start would be gone. A value is printed as it is: `^`, `~` and other characters that mean something in this field are written as codes (`^FH`).

| `problem` | Meaning | Filled in |
|---|---|---|
| `missing` | The template needs a value that is not there | no |
| `unsafe` | The value would change commands. It has a `^`, `~`, comma or line break outside of field data, the control characters STX or ETX, or it completes a command, as in `^F{{x}}` (`name` is then `null`) | no |
| `empty` | The value is an empty text. Nothing is printed there | yes |
| `extra` | The template does not use this value | yes |

`problems` lists at most 20, and `problemCount` has the number of all.

### `inspect_template`

```json
{
  "contract": 1,
  "kind": "placeholders",
  "variables": [
    {
      "name": "code",
      "source": "placeholder",
      "prompt": null,
      "isParameter": false,
      "places": [{ "command": "^FD", "start": 78, "end": 86 }],
      "placeCount": 1
    }
  ],
  "variableCount": 1,
  "formats": [],
  "unfilled": []
}
```

- `kind` is `placeholders`, `stored_format`, `mixed` or `none`. `source` is `placeholder` or `numbered_field`.
- `places` has each place where it is used, at most 20, also in comments. At most 100 variables are listed.
- `isParameter` tells that it is also used outside of field data, such as `^FO{{x}},50`.
- `unfilled` has the numbers of `^FN` without data that are in no stored format. They stay empty.

### `populate_template`

It accepts `template` and `values`. `status` is `populated`, or `invalid` with `zpl: null`. It does not check the label: use `validate_label`, or the next tool.

### `validate_template_batch`

It accepts `template`, `paper` and `rows`: 1 to 100 of `{ "id": "order-7", "values": { ... } }`. The `id` can be left out.

Each row is checked as by [`validate_label`](mcp-contracts.md#validate_label), with a printer of its own. So no row sees what another one has stored, and it has the same result alone. A stored format is checked as a label with the values in it.

```json
{
  "contract": 1,
  "rowCount": 2,
  "notChecked": 0,
  "verdicts": { "clean": 1, "warnings": 1, "errors": 0, "incomplete": 0, "invalid": 0, "failed": 0 },
  "rows": [
    {
      "row": 2,
      "id": "order-8",
      "verdict": "warnings",
      "message": null,
      "problems": [],
      "problemCount": 0,
      "counts": { "error": 0, "warning": 1, "info": 0 },
      "findings": [
        {
          "id": "cut_off",
          "severity": "warning",
          "message": "It does not fit on the label. Cut off: more than 150 dots at the right",
          "command": "^FD",
          "line": 3,
          "column": 1,
          "start": 24,
          "end": 50
        }
      ],
      "skipped": [],
      "skippedCount": 0
    }
  ]
}
```

(The first row is left out here.)

- `verdict` is one of `validate_label`, or `invalid` if the values cannot be filled in, see `problems`, or `failed` if the row is above a limit, see `message`.
- `findings` and `skipped` have at most 5 each, errors first. `counts` and `skippedCount` have all. **Their offsets, lines and columns are those of the template**, not of the filled in label.
- `skipped` tells what was not checked, for example a barcode that the reader does not know. `findings` has formats and graphics that are not stored.
- `notChecked` is the number of rows at the end for which there was no time. After half of the time of a call, no other row is started. Send them again in another call.

## `patch_label_field`

It changes one field that [`inspect_label`](mcp-contracts.md#inspect_label) has listed.

| Parameter | Type | Meaning |
|---|---|---|
| `zpl`, `paper` | | As for `inspect_label` |
| `ref`, `revision` | text | Of the answer of `inspect_label` for exactly this `zpl` |
| `x`, `y` | 0 to 32000 | The new position in dots, as `position` of `inspect_label`. What is left out stays |
| `data` | text | The new data. It is printed as it is, and cannot start commands. Only in a Data Matrix, its escape character keeps its meaning, such as `_1` for the FNC1 of GS1 |

```json
{
  "contract": 1,
  "status": "patched",
  "reason": null,
  "message": null,
  "ref": "2.2",
  "revision": "f41a402e89a15109",
  "edit": { "start": 80, "end": 88, "oldText": "^FO50,90", "newText": "^FO50,140" },
  "zpl": "...",
  "check": {
    "verdict": "clean",
    "counts": { "error": 0, "warning": 0, "info": 0 },
    "findings": [],
    "barcodes": { "lost": [], "added": [], "read": 1 }
  }
}
```

- `edit` is the only part that changes, with offsets in the `zpl` that was sent. Everything before and after it stays as it is, also line breaks and comments. With a new position and data, it reaches from one to the other.
- `zpl` is the whole new ZPL, and `revision` belongs to it. `ref` still counts there.
- `check` is about the new ZPL. `findings` has at most 10, of all labels. `barcodes` compares what can be read from the image of this label before and after, and is `null` if one of the two has no image.

With `status: "refused"`, nothing is changed, and `reason` tells why:

| `reason` | Meaning |
|---|---|
| `stale_revision` | The ZPL is not the one of this `revision`. Call `inspect_label` again |
| `field_not_found` | The label has no such field |
| `not_located` | `source` of the field is `null`, for example because it comes from a stored format |
| `unsupported` | The field has no `^FO` or `^FT` with coordinates, or no data, or more than one of them. Its data is a counter, a clock or a numbered field. Or the ZPL changes its prefixes |
| `not_exact` | The field could not have exactly this position or data, for example `é` without `^CI28` |
| `changes_others` | Another field would change too, such as a `^FT` without coordinates after it |
