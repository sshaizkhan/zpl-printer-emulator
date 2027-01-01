# Short layout of a label

The tool `write_labels` of the [MCP server](mcp.md) writes ZPL from a layout. It tells what is where, and the tool chooses all sizes and positions. Each line is a row of the label, from top to bottom:

```
# Blue Widget | > ## Lot 42
---
| Width | Height | Weight |
| 40 mm | 25 mm | 120 g |
Keep this side up. Store it in a dry place.
^ [code128 WID-42]
```

![Three labels: one with a title, a table, a text and a barcode, and two of a table with different names, barcodes and prices](images/layout.png)

## Texts

| Layout | Meaning |
|---|---|
| `# Text` | The largest text of the label. `##` and `###` are smaller, but larger than a text without a mark |
| `> Text`, `^ Text` | At the right, or centred. This comes first: `> ## Text` |
| `Lot \| 604182` | Cells beside each other, with a space on both sides of the `\|`. Rows below each other with the same number of cells share their columns |
| `Lot<br>## 604182` | Several lines in one cell |
| `---` | A line from side to side |

A text that is too wide is divided into several lines. A title becomes smaller before that.

## Tables

A row that starts and ends with `|` is part of a table with lines around its cells. A row such as `|---|-----:|` is not printed. Its dashes set how wide the columns are compared with each other, and a `:` at the end puts the column at the right:

```
| Work | Price |
|--------|---:|
| New chain | $64.00 |
```

## Barcodes

`[code128 WID-42]` is a barcode with its data as a text below it. `[code128 bare WID-42]` leaves out the text. QR codes, Data Matrix, Aztec and PDF417 have none. A barcode can be in a cell.

| Kind | Data |
|---|---|
| `code128`, `code39`, `code93` | Any text that the kind can have |
| `gs1-128` | With its identifiers in brackets: `(01)09501234567891(10)A1` |
| `ean13`, `ean8`, `upca`, `itf14` | The digits, with or without the check digit. A wrong one is refused |
| `itf` | An even number of digits |
| `qr`, `datamatrix`, `aztec`, `pdf417` | Any text |

## Columns

Rows between `{` and `}` stand side by side, with `|` between the columns. Each of these is on a line of its own. `||` draws a line between two columns:

```
{
From
18 Tannery Lane
||
To
402 Harbor Street
}
```

## Several labels

`===` on a line of its own starts the next label. For labels that only differ in their data, write one layout with the names of columns, and give the table as `data`:

```
# {name}
[ean13 {ean}] | > ## {price}
```

```csv
name,ean,price
Apple juice,4006381333931,$3.20
Pear juice,5901234123457,$3.40
```

The normal texts of these labels have the same size. Titles and barcodes use the room that each label has left. A value is printed as it is, also if it has a `#` or a `|`.

## Limits

- All labels of a call have the same paper.
- There are no images, no rotated texts, no white texts on black, and no fonts to choose. Write the ZPL for those.
- The check uses the emulator. It is no proof about a real printer.
