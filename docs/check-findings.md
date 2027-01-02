# Findings of the check

`VirtualPrinter.inspect(zpl)` of `core/` finds the same mistakes as [`/api/check`](api.md#check-zpl). It also gives each one a stable ID, and tells what it did not check. `/api/check` has neither. [`validate_label`](mcp-contracts.md#validate_label) is built on this, and [`fix_label`](mcp-contracts.md#fix_label) corrects some of them.

```json
{
  "findings": [
    {
      "id": "cut_off",
      "severity": "warning",
      "message": "It does not fit on the label. Cut off: 112 dots at the right",
      "command": "^BC",
      "line": 1,
      "column": 4,
      "start": 3,
      "end": 35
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
      "line": 1,
      "column": 4,
      "start": 3,
      "end": 35
    }
  ],
  "skippedCount": 1
}
```

- `counts` has all findings. At most 100 are listed, errors first, and `omitted` has the number of the others.
- `skipped` lists at most 100 parts of the check that did not run, and `skippedCount` has the number of all.
- **Nothing was found** only means that the label is fine if `skippedCount` is 0 too.
- Use `id`, `check` and `reason` in programs. A `message` can change.

## IDs

An ID keeps its meaning. A new kind of mistake gets a new one.

| ID | Meaning |
|---|---|
| `empty_command` | Nothing comes after a `^` or `~` |
| `unknown_command` | There is no such command |
| `stray_text` | Text that belongs to no command |
| `tilde_in_data` | A `~` ends the data of a field |
| `missing_xa` | Fields or a `^XZ` without a `^XA` before them |
| `missing_xz` | A label has no `^XZ` |
| `missing_fs` | A field has no `^FS` |
| `invalid_parameter` | A parameter has a value that the command does not accept |
| `extra_parameters` | A command has more parameters than it uses |
| `duplicate_data` | A field has data twice |
| `duplicate_barcode` | A field has two barcodes |
| `field_without_data` | A font or barcode without data |
| `data_empty` | The data of a barcode is empty |
| `invalid_hex` | After `^FH`, no two hexadecimal digits follow the mark |
| `hex_replaces_text` | After `^FH`, a part of the text is read as the code of a letter or digit, such as `_4D` in `HX_4D20` |
| `utf8_misread` | UTF-8 without `^CI28`, which prints as other characters |
| `unknown_font` | A font that printers do not have |
| `font_missing` | The file of a font is not stored |
| `character_not_in_font` | The font of the emulator does not have a character |
| `serial_increment` | The increment of `^SF` does not suit its mask |
| `text_block_without_width` | A `^FB` without a width |
| `text_too_long` | A text needs more lines than its `^FB` allows |
| `text_block_too_low` | The height of a `^TB` cuts off a part of its text |
| `image_foreign_data` | The data of an image has characters that are no part of it |
| `image_size_missing` | An image without its number of bytes |
| `image_rows_uneven` | The bytes of an image do not fill its rows |
| `image_size_mismatch` | An image has more or fewer bytes than it says |
| `format_missing` | A recalled format is not stored |
| `formats_too_large` | A label recalls more than 1000 formats, or too much of them. The rest is left out |
| `graphic_missing` | A recalled graphic is not stored |
| `file_damaged` | A download is not stored, because its data is damaged |
| `storage_full` | There is no room to store a file |
| `label_length_unused` | The `^LL` does not count on this paper |
| `label_length_late` | The `^LL` only counts from the next label |
| `barcode_data_length` | The data is too long or too short for the barcode, or for an identifier of GS1 with a fixed length in mode `D` of `^BC` |
| `barcode_invalid_character` | The barcode cannot have a character of its data. In `^BC`, also a code that does not exist, such as the `>y` of `x->y`, and what is no pair of digits in subset C |
| `barcode_check_digit` | The check digit is wrong |
| `barcode_digit_added` | The printer adds a 0 to the data |
| `upce_product` | The UPC-E is that of another product |
| `unknown_symbol` | There is no such symbol for `^GS` |
| `qr_header_missing` | The data of a QR code has no error correction and mode |
| `datamatrix_quality` | An old kind of Data Matrix |
| `datamatrix_fnc1` | `_1` in a Data Matrix without an escape character |
| `pdf417_too_much_data` | The data does not fit in the PDF417 |
| `text_hidden` | A text cannot be seen on what is printed there, such as black on a black box |
| `text_overlaps` | A text is printed over another text, a line, an image or a barcode. Only `fix_label`, and `validate_label` with `overlaps: true`, look for this, because it takes time and can be meant |
| `outside_label` | A field starts outside the label |
| `cut_off` | A field reaches over the edge of the label |
| `print_width_narrow` | The `^PW` is narrower than the paper and cuts off two or more fields at the right. Those have their own `cut_off` or `outside_label` too. Either the `^PW` is wrong, or the fields are |
| `not_printable` | The renderer cannot print the field |
| `barcode_inverted` | A barcode is white on black |
| `barcode_covered` | Something is printed over a barcode |
| `barcode_too_close` | Something is too close to a barcode |
| `barcode_near_edge` | The edge of the label is too close to a barcode |
| `barcode_too_thin` | Bars or squares of less than 0.15 mm |

## What can be skipped

`check` is `layout` for the place and size of fields, or `scan` for reading barcodes back from the image. The position is that of the field, or of the whole label with `command` `null`.

| Reason | `check` | When |
|---|---|---|
| `file_missing` | both | A format, graphic or other file of the label is not stored |
| `format_only` | both | The label is only stored with `^DF`, and nothing after it in the same ZPL recalls it |
| `missing_xz` | both | The label has no end |
| `too_large` | both | The label has more than 16 million dots. The layout is still checked for where fields start, and for what cannot be printed |
| `placeholder` | both | The data has a placeholder such as `{{name}}`, `{name}` or `<name>`. JSON and XML are none. The layout is only skipped for a text in a `^FB` or `^TB`, and for a barcode that cannot have these characters |
| `too_many_images` | `layout` | More than 40 images would be needed to find out which fields have a problem |
| `unsupported` | `scan` | ZXing does not know this kind of barcode. An old Data Matrix, without quality 200, counts as one |
| `has_problem` | `scan` | The barcode is cut off or has another problem of the layout |
| `too_many_barcodes` | `scan` | Not all barcodes can be read at once, and this is not one of the first 40 |
| `not_drawn` | `scan` | The barcode could not be drawn |
| `reader_failed` | `scan` | The reader cannot read the barcode, also with nothing around it |

`scan` is only listed for a label or field with a barcode, or for a label that recalls a format.

Some things are never checked, and not listed: the parameters of commands that set up the printer, and whether the data suits a barcode when it comes from a stored format, a placeholder, `^FC` or `^FE`. A text with a placeholder is measured as it is written.
