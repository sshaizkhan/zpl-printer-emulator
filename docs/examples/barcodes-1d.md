<!-- Written by scripts/examples.mjs from web/client/src/examples. Do not edit it here. -->
# 1D barcodes

[All examples](../examples.md)

- [`^BC` Code 128](#code-128)
- [`^B3` Code 39](#code-39)
- [`^BA` Code 93](#code-93)
- [`^BE` EAN-13](#ean-13)
- [`^B8` EAN-8](#ean-8)
- [`^BU` UPC-A](#upc-a)
- [`^B9` UPC-E](#upc-e)
- [`^BS` UPC/EAN extension](#upc-extension)
- [`^B2` Interleaved 2 of 5](#interleaved-2-of-5)
- [`^BI` Industrial 2 of 5](#industrial-2-of-5)
- [`^BJ` Standard 2 of 5](#standard-2-of-5)
- [`^B1` Code 11](#code-11)
- [`^BK` Codabar](#codabar)
- [`^BL` LOGMARS](#logmars)
- [`^BM` MSI](#msi)
- [`^BP` Plessey](#plessey)

<a id="code-128"></a>

## `^BC` Code 128

Encodes all letters, digits and signs. The most common barcode in logistics.
Use it for order, article and tracking numbers, and for GS1-128 on shipping labels.

![Video: A barcode with a height of 100 dots. Make it higher, so that it is easier to scan. N hides the text below it. Y,Y prints the text above the bars. Digits need one character each. With >; before them, the barcode gets much shorter.](../images/examples/code-128.webp)

```zpl
^XA
^FO60,60^BY3
^BCN,100
^FDPACK-42^FS
^XZ
```

Format: `^BCo,h,f,g,e,m`

| Part | Meaning |
|---|---|
| o | Orientation: `N` normal, `R` turned 90°, `I` upside down, `B` 270°. |
| h | Height of the bars, in dots. |
| f | `Y` prints the text of the barcode, `N` does not. |
| g | `Y` puts this text above the bars, `N` below. |
| e | `Y` adds the check digit that GS1 asks for. |
| m | Mode: `N` you choose the subset, `A` automatic, `D` GS1-128, `U` container codes. |
| >; | Starts with subset C: two digits in the width of one character. |

<a id="code-39"></a>

## `^B3` Code 39

Encodes capital letters, digits and `- . $ / + %` and spaces.
An old and simple barcode that every scanner reads. It is wider than Code 128.

![Video: The printer adds a star at both ends. Y adds a check character. The barcode gets longer. The height comes after it. And then the text: Y,Y puts it above the bars.](../images/examples/code-39.webp)

```zpl
^XA
^FO60,60^BY3
^B3N,N,120
^FDBIN 7^FS
^XZ
```

Format: `^B3o,e,h,f,g`

| Part | Meaning |
|---|---|
| o | Orientation: `N` normal, `R` turned 90°, `I` upside down, `B` 270°. |
| e | `Y` adds a check character (Mod 43). |
| h | Height of the bars, in dots. |
| f | `Y` prints the text of the barcode, `N` does not. |
| g | `Y` puts this text above the bars, `N` below. |
| \* | Every Code 39 starts and ends with a star. The printer adds them. |

<a id="code-93"></a>

## `^BA` Code 93

Encodes the same as Code 39, in less space.
Use it where Code 39 is too wide.

![Video: Code 93, 120 dots high. For comparison, the same data in Code 39. Back to Code 93, higher and without text. Or with the text above the bars.](../images/examples/code-93.webp)

```zpl
^XA
^FO60,60^BY3
^BAN,120
^FDBIN 7^FS
^XZ
```

Format: `^BAo,h,f,g,e`

| Part | Meaning |
|---|---|
| o | Orientation: `N` normal, `R` turned 90°, `I` upside down, `B` 270°. |
| h | Height of the bars, in dots. |
| f | `Y` prints the text of the barcode, `N` does not. |
| g | `Y` puts this text above the bars, `N` below. |
| e | `Y` prints the check digits in the text. They are always in the barcode. |

<a id="ean-13"></a>

## `^BE` EAN-13

The barcode on products in shops, with 13 digits.
Use it for articles that are sold in shops. In North America, UPC-A is usual.

![Video: Send 12 digits. The printer adds the 13th. Make it higher. Without the digits below. ^BY sets the width of the bars, here from 3 to 4 dots.](../images/examples/ean-13.webp)

```zpl
^XA
^FO60,60^BY3
^BEN,120
^FD400638133393^FS
^XZ
```

Format: `^BEo,h,f,g`

| Part | Meaning |
|---|---|
| o | Orientation: `N` normal, `R` turned 90°, `I` upside down, `B` 270°. |
| h | Height of the bars, in dots. |
| f | `Y` prints the text of the barcode, `N` does not. |
| g | `Y` puts this text above the bars, `N` below. |
| Data | 12 digits. The printer calculates the last one. |

<a id="ean-8"></a>

## `^B8` EAN-8

A short EAN with 8 digits.
Use it for products that are too small for EAN-13.

![Video: Send 7 digits. The printer adds the 8th. Make it higher. Without the digits below.](../images/examples/ean-8.webp)

```zpl
^XA
^FO60,60^BY3
^B8N,120
^FD9638507^FS
^XZ
```

Format: `^B8o,h,f,g`

| Part | Meaning |
|---|---|
| o | Orientation: `N` normal, `R` turned 90°, `I` upside down, `B` 270°. |
| h | Height of the bars, in dots. |
| f | `Y` prints the text of the barcode, `N` does not. |
| g | `Y` puts this text above the bars, `N` below. |
| Data | 7 digits. The printer calculates the last one. |

<a id="upc-a"></a>

## `^BU` UPC-A

The barcode on products in North American shops, with 12 digits.
Use it for articles that are sold in the USA and Canada.

![Video: Send 11 digits. The printer adds the 12th. Make it higher. Without the digits below.](../images/examples/upc-a.webp)

```zpl
^XA
^FO60,60^BY3
^BUN,120
^FD03600029145^FS
^XZ
```

Format: `^BUo,h,f,g,e`

| Part | Meaning |
|---|---|
| o | Orientation: `N` normal, `R` turned 90°, `I` upside down, `B` 270°. |
| h | Height of the bars, in dots. |
| f | `Y` prints the text of the barcode, `N` does not. |
| g | `Y` puts this text above the bars, `N` below. |
| e | `N` leaves the check digit out of the text. It is always in the barcode. |
| Data | 11 digits. The printer calculates the last one. |

<a id="upc-e"></a>

## `^B9` UPC-E

A short UPC, for numbers with many zeros.
Use it for products that are too small for UPC-A.

![Video: Send 10 digits. The printer makes the short form. Make it higher. Without the digits below.](../images/examples/upc-e.webp)

```zpl
^XA
^FO60,60^BY3
^B9N,120
^FD1230000045^FS
^XZ
```

Format: `^B9o,h,f,g,e`

| Part | Meaning |
|---|---|
| o | Orientation: `N` normal, `R` turned 90°, `I` upside down, `B` 270°. |
| h | Height of the bars, in dots. |
| f | `Y` prints the text of the barcode, `N` does not. |
| g | `Y` puts this text above the bars, `N` below. |
| Data | 10 digits: 5 for the manufacturer and 5 for the product. The printer leaves out the zeros. |

<a id="upc-extension"></a>

## `^BS` UPC/EAN extension

The small barcode with 2 or 5 digits beside a UPC or EAN.
Use 2 digits for the issue of a magazine, and 5 digits for the price of a book.

![Video: Two digits, such as the number of an issue. Five digits, such as a price. It belongs to the right of an EAN.](../images/examples/upc-extension.webp)

```zpl
^XA
^FO60,60^BY3
^BSN,120
^FD05^FS
^XZ
```

Format: `^BSo,h,f,g`

| Part | Meaning |
|---|---|
| o | Orientation: `N` normal, `R` turned 90°, `I` upside down, `B` 270°. |
| h | Height of the bars, in dots. |
| f | `Y` prints the text of the barcode, `N` does not. |
| g | `Y` puts this text above the bars, `N` below. |
| Data | 2 or 5 digits. |

<a id="interleaved-2-of-5"></a>

## `^B2` Interleaved 2 of 5

Encodes digits in pairs, so it is short.
Use it on cardboard boxes, for example as ITF-14.

![Video: Six digits are three pairs. With five digits, the printer puts a 0 in front. Y as the last value adds a check digit. Make it higher.](../images/examples/interleaved-2-of-5.webp)

```zpl
^XA
^FO60,60^BY3
^B2N,120
^FD123456^FS
^XZ
```

Format: `^B2o,h,f,g,e`

| Part | Meaning |
|---|---|
| o | Orientation: `N` normal, `R` turned 90°, `I` upside down, `B` 270°. |
| h | Height of the bars, in dots. |
| f | `Y` prints the text of the barcode, `N` does not. |
| g | `Y` puts this text above the bars, `N` below. |
| e | `Y` adds a check digit. |
| Data | An even number of digits. The printer puts a 0 before an odd one. |

<a id="industrial-2-of-5"></a>

## `^BI` Industrial 2 of 5

Encodes digits in the bars only. The spaces are all the same.
Only for old systems that need it. It is long.

![Video: Digits only, and any number of them. Make it higher. And print the text above.](../images/examples/industrial-2-of-5.webp)

```zpl
^XA
^FO60,60^BY3
^BIN,120
^FD12345^FS
^XZ
```

Format: `^BIo,h,f,g`

| Part | Meaning |
|---|---|
| o | Orientation: `N` normal, `R` turned 90°, `I` upside down, `B` 270°. |
| h | Height of the bars, in dots. |
| f | `Y` prints the text of the barcode, `N` does not. |
| g | `Y` puts this text above the bars, `N` below. |
| Data | Any number of digits. |

<a id="standard-2-of-5"></a>

## `^BJ` Standard 2 of 5

Encodes digits in the bars only, with a shorter start and stop than Industrial 2 of 5.
Only for old systems that need it, such as some for airline tickets.

![Video: Digits only, and any number of them. Make it higher. Without text.](../images/examples/standard-2-of-5.webp)

```zpl
^XA
^FO60,60^BY3
^BJN,120
^FD12345^FS
^XZ
```

Format: `^BJo,h,f,g`

| Part | Meaning |
|---|---|
| o | Orientation: `N` normal, `R` turned 90°, `I` upside down, `B` 270°. |
| h | Height of the bars, in dots. |
| f | `Y` prints the text of the barcode, `N` does not. |
| g | `Y` puts this text above the bars, `N` below. |
| Data | Any number of digits. |

<a id="code-11"></a>

## `^B1` Code 11

Encodes digits and the dash.
Used for telecommunications equipment.

![Video: N adds two check digits. Y adds only one. The barcode gets shorter. Make it higher. Without text.](../images/examples/code-11.webp)

```zpl
^XA
^FO60,60^BY3
^B1N,N,120
^FD555-0123^FS
^XZ
```

Format: `^B1o,e,h,f,g`

| Part | Meaning |
|---|---|
| o | Orientation: `N` normal, `R` turned 90°, `I` upside down, `B` 270°. |
| e | `Y` adds one check digit, `N` adds two. |
| h | Height of the bars, in dots. |
| f | `Y` prints the text of the barcode, `N` does not. |
| g | `Y` puts this text above the bars, `N` below. |

<a id="codabar"></a>

## `^BK` Codabar

Encodes digits and `- $ : / . +`.
Used by libraries, blood banks and parcel services.

![Video: It starts and stops with the letter A. Choose other letters, here B and D. Make it higher. Without text.](../images/examples/codabar.webp)

```zpl
^XA
^FO60,60^BY3
^BKN,N,120
^FD123456^FS
^XZ
```

Format: `^BKo,e,h,f,g,k,l`

| Part | Meaning |
|---|---|
| o | Orientation: `N` normal, `R` turned 90°, `I` upside down, `B` 270°. |
| e | Always `N`: Codabar has no check digit. |
| h | Height of the bars, in dots. |
| f | `Y` prints the text of the barcode, `N` does not. |
| g | `Y` puts this text above the bars, `N` below. |
| k, l | Start and stop character: `A`, `B`, `C` or `D`. |

<a id="logmars"></a>

## `^BL` LOGMARS

Code 39 as the US Department of Defense wants it, with a check character.
Use it for deliveries to the US military.

![Video: The printer adds the check character by itself. Make it higher. Y prints the text above.](../images/examples/logmars.webp)

```zpl
^XA
^FO60,60^BY3
^BLN,120
^FD12AB^FS
^XZ
```

Format: `^BLo,h,g`

| Part | Meaning |
|---|---|
| o | Orientation: `N` normal, `R` turned 90°, `I` upside down, `B` 270°. |
| h | Height of the bars, in dots. |
| g | `Y` puts this text above the bars, `N` below. |
| Check character | The printer always adds it. |

<a id="msi"></a>

## `^BM` MSI

Encodes digits.
Used for shelf labels in warehouses and supermarkets.

![Video: A adds no check digit. B adds one. C adds two. The barcode gets longer each time. Make it higher.](../images/examples/msi.webp)

```zpl
^XA
^FO60,60^BY3
^BMN,A,120
^FD123456^FS
^XZ
```

Format: `^BMo,e,h,f,g,e2`

| Part | Meaning |
|---|---|
| o | Orientation: `N` normal, `R` turned 90°, `I` upside down, `B` 270°. |
| e | Check digits: `A` none, `B` one, `C` two, `D` two of another kind. |
| h | Height of the bars, in dots. |
| f | `Y` prints the text of the barcode, `N` does not. |
| g | `Y` puts this text above the bars, `N` below. |
| e2 | `Y` prints the check digit in the text. |

<a id="plessey"></a>

## `^BP` Plessey

Encodes digits and the letters A to F.
Used by some libraries and for shelf labels.

![Video: Digits and the letters A to F. Make it higher. Without text.](../images/examples/plessey.webp)

```zpl
^XA
^FO60,60^BY3
^BPN,N,120
^FD12AF^FS
^XZ
```

Format: `^BPo,e,h,f,g`

| Part | Meaning |
|---|---|
| o | Orientation: `N` normal, `R` turned 90°, `I` upside down, `B` 270°. |
| e | `Y` prints the check digits in the text. They are always in the barcode. |
| h | Height of the bars, in dots. |
| f | `Y` prints the text of the barcode, `N` does not. |
| g | `Y` puts this text above the bars, `N` below. |
