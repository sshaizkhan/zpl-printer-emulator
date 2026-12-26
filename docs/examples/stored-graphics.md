<!-- Written by scripts/examples.mjs from web/client/src/examples. Do not edit it here. -->
# Stored graphics

[All examples](../examples.md)

- [`~DG` Download graphic](#store-graphic)
- [`~DY` Download object](#store-object)
- [`^XG` Recall graphic](#recall-graphic)
- [`^IM` Image move](#move-image)
- [`^IL` Image load](#load-image)
- [`^IS` Image save](#save-image)

<a id="store-graphic"></a>

## `~DG` Download graphic

Stores an image in the printer, for `^XG` to print.
Send a logo once, and use it on many labels.

![Video: ~DG stores a heart as HEART.GRF. Nothing is printed yet. A label prints it by its name. Stored once, it can be printed as often as you like.](../images/examples/store-graphic.webp)

```zpl
~DGR:HEART.GRF,576,9,
00FFFF000000FFFF00:::::::
FFFFFFFF00FFFFFFFF:::::::
FFFFFFFFFFFFFFFFFF:::::::
FFFFFFFFFFFFFFFFFF:::::::
00FFFFFFFFFFFFFF00:::::::
0000FFFFFFFFFF0000:::::::
000000FFFFFF000000:::::::
00000000FF00000000:::::::
^XA
^FO50,50
^XGR:HEART.GRF,1,1^FS
^XZ
```

Format: `~DGd:f.x,t,w,data`

| Part | Meaning |
|---|---|
| d:f.x | Drive, name and type. `R:` is the RAM. |
| t | Bytes of the whole image. |
| w | Bytes in a row. 9 bytes are 72 dots. |
| data | Hexadecimal, as in `^GF`. A colon repeats the row before it. |

<a id="store-object"></a>

## `~DY` Download object

Stores an image or a font in the printer, in one of several formats.
Newer than `~DG`. It can store other kinds of files too.

![Video: ~DY stores a heart of 8 x 8 dots. Each byte is one row. The name has no type here, but ^XG needs it: .GRF. Print it 10 times as large. That is the most. The emulator does not read colons here. Send all rows, or use ~DG.](../images/examples/store-object.webp)

```zpl
~DYR:HEART,A,G,8,1,66FFFFFF7E3C1800
^XA
^FO50,50
^XGR:HEART.GRF,5,5^FS
^XZ
```

Format: `~DYd:f,b,x,t,w,data`

| Part | Meaning |
|---|---|
| d:f | Drive and name, without the type. |
| b | How the data is written: `A` is hexadecimal text. |
| x | What it is: `G` is an image as in `~DG`. |
| t, w | Bytes of the whole image, and bytes in a row. |

<a id="recall-graphic"></a>

## `^XG` Recall graphic

Prints a stored image, up to 10 times as large.
Use it for a logo that was stored with `~DG` or `~DY`.

![Video: Store a heart, and print it in its own size. It is stored now. Print it four times as large. Twice as wide as high.](../images/examples/recall-graphic.webp)

```zpl
~DGR:HEART.GRF,576,9,
00FFFF000000FFFF00:::::::
FFFFFFFF00FFFFFFFF:::::::
FFFFFFFFFFFFFFFFFF:::::::
FFFFFFFFFFFFFFFFFF:::::::
00FFFFFFFFFFFFFF00:::::::
0000FFFFFFFFFF0000:::::::
000000FFFFFF000000:::::::
00000000FF00000000:::::::
^XA
^FO50,50
^XGR:HEART.GRF,1,1^FS
^XZ
```

Format: `^XGd:f.x,mx,my`

| Part | Meaning |
|---|---|
| d:f.x | Drive, name and type of the image. |
| mx | How many times as wide, from 1 to 10. |
| my | How many times as high, from 1 to 10. |

<a id="move-image"></a>

## `^IM` Image move

Prints a stored image in its own size.
A little faster than `^XG` on a real printer, but the size is fixed.

![Video: Store a heart, and print it. There is no size to set. ^FO sets the position. Add a text beside it.](../images/examples/move-image.webp)

```zpl
~DGR:HEART.GRF,576,9,
00FFFF000000FFFF00:::::::
FFFFFFFF00FFFFFFFF:::::::
FFFFFFFFFFFFFFFFFF:::::::
FFFFFFFFFFFFFFFFFF:::::::
00FFFFFFFFFFFFFF00:::::::
0000FFFFFFFFFF0000:::::::
000000FFFFFF000000:::::::
00000000FF00000000:::::::
^XA
^FO50,50
^IMR:HEART.GRF^FS
^XZ
```

Format: `^IMd:f.x`

| Part | Meaning |
|---|---|
| d:f.x | Drive, name and type of the image. |

<a id="load-image"></a>

## `^IL` Image load

Loads a stored image as the background of a label.
Use it for a form that is always the same, and print only the changing fields over it.

![Video: Store a heart. It comes out in the upper left corner. Print a text over the background. Change only the text for the next label.](../images/examples/load-image.webp)

```zpl
~DGR:HEART.GRF,576,9,
00FFFF000000FFFF00:::::::
FFFFFFFF00FFFFFFFF:::::::
FFFFFFFFFFFFFFFFFF:::::::
FFFFFFFFFFFFFFFFFF:::::::
00FFFFFFFFFFFFFF00:::::::
0000FFFFFFFFFF0000:::::::
000000FFFFFF000000:::::::
00000000FF00000000:::::::
^XA
^ILR:HEART.GRF^FS
^XZ
```

Format: `^ILd:f.x`

| Part | Meaning |
|---|---|
| d:f.x | Drive, name and type of the image. |
| Position | Always the upper left corner of the label. It has no `^FO`. |

<a id="save-image"></a>

## `^IS` Image save

Stores the label as an image, for `^IL` to load.
Draw a form with many fields once, and print only the changing fields over it.

![Video: Store a form. With N, it is not printed. ^IL loads it, and the label adds its own text. Change only the text for the next label.](../images/examples/save-image.webp)

```zpl
^XA
^FO30,30^GB700,220,4^FS
^FO30,30^GB700,70,70^FS
^FO60,45^A0N,50^FR^FDShip to^FS
^ISR:FORM.GRF,N^FS
^XZ
```

Format: `^ISd:f.x,p`

| Part | Meaning |
|---|---|
| d:f.x | Drive, name and type of the image: GRF or PNG. |
| p | `Y` also prints the label, `N` only stores it. |
