<!-- Written by scripts/examples.mjs from web/client/src/examples. Do not edit it here. -->
# 2D and stacked barcodes

[All examples](../examples.md)

- [`^BQ` QR Code](#qr-code)
- [`^BX` Data Matrix](#data-matrix)
- [`^B7` PDF417](#pdf417)
- [`^BF` MicroPDF417](#micro-pdf417)
- [`^B0` Aztec](#aztec)
- [`^BD` MaxiCode](#maxicode)
- [`^BR` GS1 DataBar](#gs1-databar)
- [`^BB` CODABLOCK](#codablock)
- [`^B4` Code 49](#code-49)
- [`^BT` TLC39](#tlc39)

<a id="qr-code"></a>

## `^BQ` QR Code

The code that every phone can read.
Use it for web addresses, or for more data than fits into a barcode.

![Video: A QR Code with squares of 5 dots. QA, before the data is needed. It is not part of the code. Make the squares 9 dots large. H still scans when almost a third is dirty, but needs more squares.](../images/examples/qr-code.webp)

```zpl
^XA
^FO60,50
^BQN,2,5
^FDQA,https://example.com^FS
^XZ
```

Format: `^BQa,b,c`

| Part | Meaning |
|---|---|
| a | Orientation: always `N`. |
| b | Model: `2` is the usual one. |
| c | Size of one square in dots, from 1 to 10. |
| QA, | Before the data. The first letter is the error correction: `L` least, `M`, `Q`, `H` most. |
| A | The second letter: the printer chooses how to encode the data. |

<a id="data-matrix"></a>

## `^BX` Data Matrix

A very small code for a lot of data.
Use it on small parts, medicine and electronics.

![Video: Squares of 5 dots, and quality 200. Make the squares larger. Ask for 32 columns and rows. More data needs more squares.](../images/examples/data-matrix.webp)

```zpl
^XA
^FO60,50
^BXN,5,200
^FDZPL Printer Emulator^FS
^XZ
```

Format: `^BXo,h,s,c,r`

| Part | Meaning |
|---|---|
| o | Orientation: `N` normal, `R` turned 90°, `I` upside down, `B` 270°. |
| h | Size of one square in dots. |
| s | Quality: always use `200`. The others are outdated. |
| c, r | Columns and rows. Without them, the printer takes the smallest code. |

<a id="pdf417"></a>

## `^B7` PDF417

A stack of short barcodes that holds up to about 1,800 characters.
Used on ID cards, boarding passes and transport documents.

![Video: Rows of 8 dots, error correction 2, and 3 columns. Higher rows are easier to scan. With 6 columns, it gets wide and flat. Error correction 4 adds more rows.](../images/examples/pdf417.webp)

```zpl
^XA
^FO60,50
^B7N,8,2,3
^FDZPL Printer Emulator^FS
^XZ
```

Format: `^B7o,h,s,c,r,t`

| Part | Meaning |
|---|---|
| o | Orientation: `N` normal, `R` turned 90°, `I` upside down, `B` 270°. |
| h | Height of a row in dots. |
| s | Error correction, from 1 to 8. Higher is safer and larger. |
| c, r | Columns from 1 to 30, and rows from 3 to 90. |
| t | `Y` leaves out the right edge, to save space. |

<a id="micro-pdf417"></a>

## `^BF` MicroPDF417

A small PDF417.
Use it where a PDF417 does not fit.

![Video: Mode 7 has one column and many rows. Mode 13 has two columns. Higher rows are easier to scan.](../images/examples/micro-pdf417.webp)

```zpl
^XA
^FO60,50
^BFN,6,7
^FDABC123^FS
^XZ
```

Format: `^BFo,h,m`

| Part | Meaning |
|---|---|
| o | Orientation: `N` normal, `R` turned 90°, `I` upside down, `B` 270°. |
| h | Height of a row in dots. |
| m | Mode from 0 to 33: how many columns and rows it has, and how much fits in. |

<a id="aztec"></a>

## `^B0` Aztec

A square code with a target in its centre. `^BO` is the same command.
Used on train and plane tickets. It needs no empty edge around it.

![Video: Squares of 5 dots. Make them larger. More error correction needs more squares. ^BO, with the letter O, does the same.](../images/examples/aztec.webp)

```zpl
^XA
^FO60,50
^B0N,5
^FDZPL Printer Emulator^FS
^XZ
```

Format: `^B0a,b,c,d`

| Part | Meaning |
|---|---|
| a | Orientation: `N`, `R`, `I` or `B`. |
| b | Size of one square in dots, from 1 to 10. |
| c | `Y` if the data has codes for other character sets. |
| d | Error correction in percent, from `1` to `99`, or a fixed size from `101`. |

<a id="maxicode"></a>

## `^BD` MaxiCode

A code of small hexagons with a target in its centre. It always has the same size.
UPS uses it to sort parcels.

![Video: Mode 4 holds any text of up to 93 characters. Another text changes the hexagons, but not the size. Mode 2 is for parcels in the USA: service class, country and postcode, then the shipment.](../images/examples/maxicode.webp)

```zpl
^XA
^FO60,50
^BD4
^FDZPL Printer Emulator^FS
^XZ
```

Format: `^BDm,n,t`

| Part | Meaning |
|---|---|
| m | Mode: `2` and `3` hold a postcode and a shipment, `4` any text. |
| n, t | Number of this code, and how many there are, when the data is split over several. |
| Size | About 1 x 1 inch. It cannot be changed. |

<a id="gs1-databar"></a>

## `^BR` GS1 DataBar

A small barcode for an article number, and more in its larger kinds.
Used on fruit, coupons and fresh food.

![Video: The normal kind, with 13 digits. Make the bars wider. Kind 2 is lower. It saves space, but is harder to scan. Kind 5 is narrower, for small products. Kind 6 holds more than the number, such as a date or weight.](../images/examples/gs1-databar.webp)

```zpl
^XA
^FO60,50
^BRN,1,4,1,120
^FD0950110153000^FS
^XZ
```

Format: `^BRo,t,m,s,h`

| Part | Meaning |
|---|---|
| o | Orientation: `N` normal, `R` turned 90°, `I` upside down, `B` 270°. |
| t | Kind: `1` normal, `2` truncated, `3` stacked, `4` stacked omnidirectional, `5` limited, `6` expanded. |
| m | Width of the narrowest bar in dots, from 1 to 10. |
| s | Height of the line between two rows: `1` or `2`. |
| h | Height of the bars in dots. |

<a id="codablock"></a>

## `^BB` CODABLOCK

A long barcode, cut into rows that are stacked.
Used in German health care, and where a long barcode does not fit.

![Video: Rows of 30 dots, with 16 characters in each. With 10 characters in a row, there are more rows. Higher rows are easier to scan.](../images/examples/codablock.webp)

```zpl
^XA
^FO60,50
^BBN,30,Y,16,,F
^FDZPL Printer Emulator^FS
^XZ
```

Format: `^BBo,h,s,c,r,m`

| Part | Meaning |
|---|---|
| o | Orientation: `N` normal, `R` turned 90°, `I` upside down, `B` 270°. |
| h | Height of a row in dots. |
| s | `Y` adds check characters. |
| c, r | Characters in a row, and rows. |
| m | Kind: `A` for Code 39, `F` for Code 128, `E` for Code 128 with GS1. |

<a id="code-49"></a>

## `^B4` Code 49

The first stacked barcode, with 2 to 8 rows.
Only for old systems that need it.

![Video: A Code 49 with rows of 10 times the narrowest bar. Higher rows are easier to scan. B prints the text below.](../images/examples/code-49.webp)

```zpl
^XA
^FO60,50^BY3
^B4N,10,N,A
^FD12345ABCDE^FS
^XZ
```

Format: `^B4o,h,f,m`

| Part | Meaning |
|---|---|
| o | Orientation: `N` normal, `R` turned 90°, `I` upside down, `B` 270°. |
| h | Height of a row, as a multiple of the narrowest bar. |
| f | Text: `N` none, `A` above, `B` below. |
| m | Kind of data. `A` lets the printer choose. |

<a id="tlc39"></a>

## `^BT` TLC39

A Code 39 with a MicroPDF417 above it.
Used for telecommunications equipment.

![Video: Only 6 digits: that is just the Code 39. What follows the comma goes into the code above. Make the Code 39 higher.](../images/examples/tlc39.webp)

```zpl
^XA
^FO60,50
^BTN,3,2,100,3,6
^FD123456^FS
^XZ
```

Format: `^BTo,w1,r1,h1,w2,h2`

| Part | Meaning |
|---|---|
| o | Orientation: `N` normal, `R` turned 90°, `I` upside down, `B` 270°. |
| w1, r1, h1 | Code 39: width of the narrowest bar, ratio and height. |
| w2, h2 | MicroPDF417: width of the narrowest bar, and height of a row. |
| Data | 6 digits for the Code 39, then a comma, then a serial number and more for the MicroPDF417. |
