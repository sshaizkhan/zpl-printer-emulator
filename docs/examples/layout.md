<!-- Written by scripts/examples.mjs from web/client/src/examples. Do not edit it here. -->
# Layout

[All examples](../examples.md)

- [`^BY` Bar code field default](#barcode-defaults)
- [`^LH` Label home](#label-home)
- [`^LS` Label shift](#label-shift)
- [`^LT` Label top](#label-top)
- [`^LR` Label reverse print](#label-reverse)
- [`^MU` Set units of measurement](#units)
- [`^PM` Print mirror image](#mirror)
- [`^PO` Print orientation](#print-orientation)
- [`^PW` Print width](#print-width)
- [`^LL` Label length](#label-length)
- [`^MN` Media tracking](#media-tracking)

<a id="barcode-defaults"></a>

## `^BY` Bar code field default

Sets the width of the bars and the height for all following barcodes.
If a scanner has trouble with a barcode, make its bars wider here.

![Video: The narrowest bar is 2 dots wide. With 4 dots, the whole barcode is twice as wide. A smaller ratio makes the wide bars narrower. And the last value is the height.](../images/examples/barcode-defaults.webp)

```zpl
^XA
^BY2,3,100
^FO50,50^B3N^FD12345^FS
^XZ
```

Format: `^BYw,r,h`

| Part | Meaning |
|---|---|
| w | Width of the narrowest bar in dots, from 1 to 10. 2 without `^BY`. |
| r | How many times wider a wide bar is, from 2.0 to 3.0. Code 128 and EAN ignore it. |
| h | Height for barcodes that have none of their own. |

<a id="label-home"></a>

## `^LH` Label home

Sets the point that all positions of the label are counted from.
Move everything at once, for example away from a logo that is already on the paper.

![Video: Positions count from the upper left corner. Move everything 300 dots to the right. And 200 dots down. The fields did not change. Set it back to 0,0, or the printer keeps it.](../images/examples/label-home.webp)

```zpl
^XA
^LH0,0
^FO50,50^A0N,70^FDThis way up^FS
^FO20,20^GB450,130,4^FS
^XZ
```

Format: `^LHx,y`

| Part | Meaning |
|---|---|
| x | Dots from the left edge. |
| y | Dots from the top edge. |
| Before the fields | Put it before the first `^FO`. The printer keeps it for the next labels. |

<a id="label-shift"></a>

## `^LS` Label shift

Moves everything on the label to the left or right.
Corrects a printer whose paper is a little to one side.

![Video: No shift. 150 dots to the left. A negative number moves to the right.](../images/examples/label-shift.webp)

```zpl
^XA
^LS0
^FO200,50^A0N,70^FDHello^FS
^XZ
```

Format: `^LSa`

| Part | Meaning |
|---|---|
| a | Dots to move to the left. A negative number moves to the right. |

<a id="label-top"></a>

## `^LT` Label top

Moves everything on the label up or down, by up to 120 dots.
Corrects a printer that prints a little too high or too low.

![Video: No change. 100 dots down. A negative number moves up.](../images/examples/label-top.webp)

```zpl
^XA
^LT0
^FO50,150^A0N,70^FDHello^FS
^XZ
```

Format: `^LTx`

| Part | Meaning |
|---|---|
| x | Dots to move down, from -120 to 120. A negative number moves up. |

<a id="label-reverse"></a>

## `^LR` Label reverse print

Prints all following fields in the opposite colour of what is below them.
Use it for a label with much white text on black. For one field, use `^FR`.

![Video: Two black texts on a black area. Nothing can be read. ^LRY turns both of them white. Turn it off at the end. The printer keeps it for the next label.](../images/examples/label-reverse.webp)

```zpl
^XA
^FO50,50^GB500,220,220^FS
^LRN
^FO90,80^A0N,70^FDExpress^FS
^FO90,170^A0N,70^FDBerlin^FS
^XZ
```

Format: `^LRa`

| Part | Meaning |
|---|---|
| a | `Y` on, `N` off. |
| Following fields | Fields before it do not change. Turn it off again after the last one. |

<a id="units"></a>

## `^MU` Set units of measurement

Lets you write positions and sizes in millimetres or inches instead of dots.
The same ZPL then has the same size on printers with 203, 300 and 600 dpi.

![Video: In dots, this box is 400 wide and 200 high. In millimetres, it is 50 wide and 25 high. In inches, it can be 3 wide and 1.5 high. ^MUD at the end goes back to dots.](../images/examples/units.webp)

```zpl
^XA
^MUD
^FO40,40
^GB400,200,8^FS
^XZ
```

Format: `^MUa,b,c`

| Part | Meaning |
|---|---|
| a | `D` dots, `M` millimetres, `I` inches. |
| b, c | For ZPL that was made for another density: `^MUD,150,300` doubles all lengths in dots. |
| Back to dots | A real printer keeps the unit. Set it back with `^MUD`. |

<a id="mirror"></a>

## `^PM` Print mirror image

Prints the label as in a mirror.
Use it for labels that are read through glass from behind.

![Video: The normal label. Y mirrors everything, left to right. Do not forget to turn it off again.](../images/examples/mirror.webp)

```zpl
^XA
^PMN
^FO50,50^A0N,70^FDThis way up^FS
^FO50,170^BY3^BCN,120,N^FD12345^FS
^XZ
```

Format: `^PMa`

| Part | Meaning |
|---|---|
| a | `Y` mirrored, `N` normal. |
| Back to normal | The printer keeps it for the next labels. Set it back with `^PMN`. |

<a id="print-orientation"></a>

## `^PO` Print orientation

Turns the whole label upside down.
Use it when labels come out the wrong way round for the person or machine that applies them.

![Video: The normal label. I turns everything by 180 degrees. Turn it back for the next label.](../images/examples/print-orientation.webp)

```zpl
^XA
^PON
^FO50,50^A0N,70^FDThis way up^FS
^FO50,170^BY3^BCN,120,N^FD12345^FS
^XZ
```

Format: `^POa`

| Part | Meaning |
|---|---|
| a | `N` normal, `I` upside down. |
| Back to normal | The printer keeps it for the next labels. Set it back with `^PON`. |

<a id="print-width"></a>

## `^PW` Print width

Sets how wide the printer prints. What does not fit is cut off.
Set it when the paper is narrower than the printer, or when the right side of a label is missing.

![Video: The full width: 812 dots. With 500 dots, the text does not fit any more. The rest is cut off. Set it to the width of your paper.](../images/examples/print-width.webp)

```zpl
^XA
^PW812
^FO20,50^GB760,150,4^FS
^FO50,90^A0N,70^FDA text for the full width^FS
^XZ
```

Format: `^PWa`

| Part | Meaning |
|---|---|
| a | Width in dots. 4 inches at 8 dots per mm are 812. |

<a id="label-length"></a>

## `^LL` Label length

Sets how long a label is on continuous paper.
Continuous paper has no gaps, so only `^LL` tells the printer where a label ends.

![Video: ^MNN is continuous paper, and ^LL203 makes this label 1 inch long. With 508 dots, the next one is 2.5 inches long. The length stays, until another ^LL changes it. Separate labels have a fixed length, so here ^LL203 does not count.](../images/examples/label-length.webp)

```zpl
^XA
^MNN^LL203
^FO50,60^A0N,80^FDShort^FS
^XZ
```

Format: `^LLy,x`

| Part | Meaning |
|---|---|
| y | Length in dots. 1 inch at 8 dots per mm is 203. Put it before the first `^FS`. |
| x | `Y` also sets the length on paper with separate labels, `N` does not. |
| ^MN | `^MNN` is continuous paper, `^MNY` paper with separate labels. |

<a id="media-tracking"></a>

## `^MN` Media tracking

Tells the printer which kind of paper is loaded.
Use it with `^LL`. If it does not match the paper, a real printer feeds too much or reports paper out.

![Video: Continuous paper: the label is as long as ^LL says. Labels with gaps: the printer feeds to the next gap. With black marks, it feeds to the next mark. Set it back to the paper that you use.](../images/examples/media-tracking.webp)

```zpl
^XA
^MNN^LL250
^FO50,60^A0N,80^FDReceipt^FS
^XZ
```

Format: `^MNa`

| Part | Meaning |
|---|---|
| N | Continuous paper. `^LL` sets the length of each label. |
| Y or W | Separate labels with gaps between them. |
| M | Separate labels with black marks on the back. |
