<!-- Written by scripts/examples.mjs from web/client/src/examples. Do not edit it here. -->
# Graphics

[All examples](../examples.md)

- [`^GB` Graphic box](#box)
- [`^GC` Graphic circle](#circle)
- [`^GD` Graphic diagonal line](#diagonal)
- [`^GE` Graphic ellipse](#ellipse)
- [`^GF` Graphic field](#image)
- [`^GS` Graphic symbol](#symbol)

<a id="box"></a>

## `^GB` Graphic box

Draws a box, a line or a filled area.
Use it for frames, for lines between the parts of a label, and for black bars.

![Video: A box, 500 dots wide and 200 high, with a thin line. A thicker line grows to the inside. As thick as the box is high: now it is filled. The last value rounds the corners. For a line, make the box as high as its line is thick.](../images/examples/box.webp)

```zpl
^XA
^FO50,50
^GB500,200,3^FS
^XZ
```

Format: `^GBw,h,t,c,r`

| Part | Meaning |
|---|---|
| w | Width in dots. |
| h | Height in dots. |
| t | Thickness of the line in dots. |
| c | `B` black or `W` white. |
| r | Rounded corners, from 0 to 8. |

<a id="circle"></a>

## `^GC` Graphic circle

Draws a circle.
Use it for marks that people have to find quickly.

![Video: A circle with a diameter of 150 dots. Make it twice as large. And its line thicker. With half the diameter or more, it is filled.](../images/examples/circle.webp)

```zpl
^XA
^FO50,50
^GC150,4^FS
^XZ
```

Format: `^GCd,t,c`

| Part | Meaning |
|---|---|
| d | Diameter in dots. |
| t | Thickness of the line in dots. |
| c | `B` black or `W` white. |

<a id="diagonal"></a>

## `^GD` Graphic diagonal line

Draws a diagonal line from corner to corner of a box.
Two of them cross something out.

![Video: A line that leans to the right. L leans to the left. A wider box makes the line flatter. Both together make a cross.](../images/examples/diagonal.webp)

```zpl
^XA
^FO50,50
^GD300,300,6,B,R^FS
^XZ
```

Format: `^GDw,h,t,c,o`

| Part | Meaning |
|---|---|
| w | Width of the box in dots. |
| h | Height of the box in dots. |
| t | Thickness of the line in dots. |
| c | `B` black or `W` white. |
| o | `R` leans to the right like /, `L` to the left like \\. |

<a id="ellipse"></a>

## `^GE` Graphic ellipse

Draws an ellipse.
Use it to circle a text that is wider than high.

![Video: An ellipse, 500 dots wide and 200 high. Make it narrower than high. The same width and height make a circle. And with a thicker line.](../images/examples/ellipse.webp)

```zpl
^XA
^FO50,50
^GE500,200,4^FS
^XZ
```

Format: `^GEw,h,t,c`

| Part | Meaning |
|---|---|
| w | Width in dots. |
| h | Height in dots. |
| t | Thickness of the line in dots. |
| c | `B` black or `W` white. |

<a id="image"></a>

## `^GF` Graphic field

Prints an image that is part of the label.
Use it for a logo that is on one kind of label only. Software usually makes the data from an image file.

![Video: Each line of data is a row of the heart. The colons repeat it 7 times. A row has 9 bytes, and 64 rows make 576 bytes. Move it like any other field. ^GF cannot make it larger. For that, store it and use ^XG.](../images/examples/image.webp)

```zpl
^XA
^FO50,50
^GFA,576,576,9,
00FFFF000000FFFF00:::::::
FFFFFFFF00FFFFFFFF:::::::
FFFFFFFFFFFFFFFFFF:::::::
FFFFFFFFFFFFFFFFFF:::::::
00FFFFFFFFFFFFFF00:::::::
0000FFFFFFFFFF0000:::::::
000000FFFFFF000000:::::::
00000000FF00000000:::::::^FS
^XZ
```

Format: `^GFa,b,c,d,data`

| Part | Meaning |
|---|---|
| a | `A`: the data is hexadecimal text. |
| b, c | Bytes to send, and bytes of the whole image: here 9 x 64 = 576. |
| d | Bytes in a row. 9 bytes are 72 dots. |
| data | Two digits are 8 dots: `FF` black, `00` white. |
| : | Repeats the row before it. |

<a id="symbol"></a>

## `^GS` Graphic symbol

Prints a sign such as ® or ©. A letter in `^FD` says which one.
Use it for signs that a font does not have.

![Video: The letter A is the sign for registered. B is copyright. Put it behind a name, and make it small.](../images/examples/symbol.webp)

```zpl
^XA
^FO50,50
^GSN,150,150
^FDA^FS
^XZ
```

Format: `^GSo,h,w`

| Part | Meaning |
|---|---|
| o, h, w | Orientation, height and width, as in `^A`. |
| A, B, C | ® registered, © copyright, ™ trademark. |
| D, E | The approval marks of UL and CSA. |
