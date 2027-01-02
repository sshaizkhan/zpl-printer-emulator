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
| `#12mm Text`, `#max Text` | A text with capitals of that height, or as large as it fits. See [sizes](#sizes) |
| `~ Text` | A small text, such as a note at the bottom |
| `> Text`, `^ Text` | At the right, or centred. `< Text` is at the left, where the others are not. With `##`, in any order: `> ## Text` |
| `Lot \| 604182` | Cells beside each other, with a space on both sides of the `\|`. Rows below each other with the same number of cells share their columns |
| `Lot<br>## 604182` | Several lines in one cell |
| `Lot > 604182` | The same as `Lot \| > 604182`, and the answer of the tool tells it. To print a `>`, also before a text, write `&gt;` |
| `! Text` | White on a black bar from side to side, large and centred if nothing else is said. Such rows below each other share the bar. In the first row of a label, it goes to the edges of the paper |
| `Total weight ## 804 kg` | A name with its larger value beside it. Only with `##` or `###`, because `#` can stand for a number |
| `Name ____` | A text with a line to write on, up to the right side. At least three `_`. `Date ____ Name ____` has two lines beside each other |
| `[ ] Text` | A square to tick before a text. `[ ] Yes [ ] No` has two beside each other |
| `- Text` | A small black square before a text, for a list. A number such as `- 18 °C` is printed with its `-`. To print it before another text, leave out the space after it |
| `---`, `***` | A line from side to side, and a thick one |
| `_` | Free space, for writing by hand. It becomes smaller if there is no room for it, or if three or more of them only separate the rows. Above or below a barcode, it is only a small gap |

A line after `<br>` without marks of its own is as large as the one above it. Titles with the same mark in a row have the same size.

A text that is too wide is divided into several lines. A title becomes smaller before that, but a long `#` has two lines if it can be larger that way. A short text stands close to a larger one or a barcode below it, as a name to its value. If the label is full, the gaps become smaller. If that is not enough, the layout is refused, with how many dots are missing and which other labels have the same problem.

A barcode with bars is in the middle if it needs most of the width. With `<`, it is at the left.

## Sizes

The tool chooses all sizes. A layout only needs one where a label has to have it:

| Layout | Meaning |
|---|---|
| `#20mm $4.95` | The capitals and digits of the text are 20 mm high. `##` and `###` can have a size too, and so can `cm` in place of `mm` |
| `#max B-07` | The text is as large as it fits, and the others stay as small as is easy to read until it is |
| `!25% # STOP` | The black bar has a quarter of the height of the label. At the top, it is counted from the edge. `!38mm` is its height in mm. After a `%`, there has to be a mark such as `#` or nothing, so `!50% OFF` is a text. To print a size in mm, write a space before it: `! 20mm pipe` |
| `!40x40mm #max XL` | A black square, or a bar with this width and height. Without a text, it is an empty black area. Beside a text: `!40x40mm #max XL \| ## 30 eggs` |
| `!max LOT` | In a column: the bar is as high as the column. So is one with several lines. If nothing is above and below the columns, it goes to the edges of the label |
| `[code128:20mm A1]` | The bars are 20 mm high, without the text below them |
| `[qr:20mm A1]` | The code is about 20 mm high. Its squares have whole dots, so it can be a bit more or less |

If there is no room for a size, it becomes smaller, and the answer tells how large it is. A bar that is too low for its text gets a smaller text, and only becomes higher if that is not enough.

![Six labels with sizes: a black square with XL, a place number over the width, a price of 20 mm, a tag with a black column from top to bottom, a notice with a black quarter, and a list with black squares](images/layout-sizes.png)

## Tables

A row that starts and ends with `|` is part of a table with lines around its cells. A row such as `|---|-----:|` is not printed. Its dashes set how wide the columns are compared with each other, and a `:` at the end puts the column at the right:

```
| Work | Price |
|--------|---:|
| New chain | $64.00 |
```

A cell with `!`, such as `| ! Work | ! > Price |`, is white on black. With a `!` before the row, `! | Work | Price |`, all of its cells are. A row without any text, such as `| | |`, is higher, for writing by hand. Rows with another number of cells start a new table.

## Boxes

Rows between `[` and `]` have a box around them, and those between `[[` and `]]` a thick one. Each of these is on a line of its own. A box around all rows is as large as the label, and a bar in its first row touches it:

```
[
Signature
_
]
```

These labels have bars, boxes, a frame, tables, columns and squares to tick. All data is invented:

![Nine labels: a type plate, a notice in a frame, a rescue guide with a black bar, care rules in a table, a return label with two boxes, a form with a line for a name, a note with a QR code at the right, prices in a table with black cells, and a list with squares to tick](images/layout-boxes.png)

## Barcodes

`[code128 WID-42]` is a barcode with its data as a text below it. `[code128 bare WID-42]` leaves out the text. QR codes, Data Matrix, Aztec and PDF417 have none. A barcode can be in a cell.

| Kind | Data |
|---|---|
| `code128`, `code39`, `code93` | Any text that the kind can have |
| `gs1-128` | With its identifiers in brackets: `(01)09501234567891(10)A1`. An identifier that GS1 does not have is refused, and so is a value with another length than GS1 sets, such as `(17)25010`, because a scanner would divide the data differently |
| `ean13`, `ean8`, `upca`, `itf14` | The digits, with or without the check digit. A wrong one is refused |
| `itf` | An even number of digits |
| `qr`, `datamatrix`, `aztec`, `pdf417` | Any text |

The data is not part of the layout, so `[qr A___ B]` and `[qr A | B]` are one barcode each. If it has a `]` before a space or a `|`, or a `[` without its `]`, use a table.

## Columns

Rows between `{` and `}` stand side by side, with `|` between the columns. Each of these is on a line of its own. `||` draws a line between two columns, and `{ ||` at the start one between all of them:

```
{
From
18 Tannery Lane
||
To
402 Harbor Street
}
```

The columns get the widths that their contents need. `{ 2:1` makes the first of two columns twice as wide as the second. Around a table alone, it sets the widths of the columns of that table. All columns start at the top. The largest text, the barcodes and the boxes in a column use the height of the highest column.

## Several labels

`===` on a line of its own starts the next label. A label whose first line is `@sideways` is printed turned by 90 degrees clockwise, so that its rows are as long as the paper is high. The first of these labels is one:

![Three labels: one that is printed sideways, with a table and two barcodes, a form with empty cells and two squares to tick, and a price label with a title of two lines](images/layout-sideways.png)

For labels that only differ in their data, write one layout with the names of columns, and put the table below it, after `@data`:

```
# {name}
[ean13 {ean}] | > ## {price}
@data
name,ean,price
Apple juice,4006381333931,$3.20
Pear juice,5901234123457,$3.40
```

All of these labels have the same sizes and places, with room for the longest value. Only if that is not possible, a label gets its own.

- **A value is only printed.** What a part is depends on the layout alone. So a value such as `[qr A]`, `# A` or `a | b` is a text, and `[qr {code}]` has all of the value, also if it starts with `bare`. A value cannot choose the kind of a barcode.
- A value with several lines has them in a text too. A barcode has the line breaks in its data, as they are in the table. A `===` in quotes is a part of the value.
- A `{column}` can be written with other capital letters than in the table. Two columns whose names only differ in that are refused.
- **A table that would lose a value is refused**, with the number of the row: a quote that is not closed, or more values than columns. Row 1 is the one after the names. Rows that are empty are left out.
- **A box or bar with nothing but empty values is left out** on that label, and the others keep their places.
- A value can be missing in a cell. A barcode without data is refused, and so is a label with nothing on it, because the labels after it would stand for the wrong rows.

## Limits

- All labels of a call have the same paper.
- There are at most 500 labels in a call, with all rows of the table for each layout that has a `{column}`.
- There are no images, no rotated texts, and no fonts to choose. Write the ZPL for those.
- The check uses the emulator. It is no proof about a real printer. Labels of more than 16 million dots are not checked, and the answer tells that.
