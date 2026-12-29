<!-- Written by scripts/examples.mjs from web/client/src/examples. Do not edit it here. -->
# Text

[All examples](../examples.md)

- [`^A` Font](#font)
- [`^A@` Font from a file](#font-file)
- [`^CF` Change default font](#default-font)
- [`^CW` Font identifier](#font-letter)
- [`^FB` Field block](#field-block)
- [`^TB` Text block](#text-block)
- [`^FP` Field direction and spacing](#text-direction)

<a id="font"></a>

## `^A` Font

Sets the font and the size of one field.
Use it for each field that needs its own size. For one font everywhere, use `^CF`.

![Video: Font 0, not turned, 50 dots high. A height of 100 makes it twice as large. A width of 50 makes it narrow. Font D is made of dots. R turns the text by 90 degrees.](../images/examples/font.webp)

```zpl
^XA
^FO50,50
^A0N,50
^FDZebra 123^FS
^XZ
```

Format: `^Afo,h,w`

| Part | Meaning |
|---|---|
| f | The font: `0` can have any size. `A` to `H` are made of dots and grow in steps. |
| o | Orientation: `N` normal, `R` turned 90°, `I` upside down, `B` 270°. |
| h | Height in dots. 8 dots are 1 mm on this printer. |
| w | Width in dots. Without it, the font keeps its normal shape. |

<a id="font-file"></a>

## `^A@` Font from a file

Prints a field with a font that is stored in the printer.
Use it for the font of your brand, or for characters that the built-in fonts do not have.

![Video: This field uses a font from drive E. The height and width work as in ^A. A second field does not have to name the file again. Fonts that you store with ~DY are printed too. Without one, the emulator prints another font.](../images/examples/font-file.webp)

```zpl
^XA
^FO50,50
^A@N,50,30,E:TT0003M_.TTF
^FDFirst line^FS
^XZ
```

Format: `^A@o,h,w,d:f.x`

| Part | Meaning |
|---|---|
| o | Orientation: `N`, `R`, `I` or `B`. |
| h | Height in dots. |
| w | Width in dots. |
| d:f.x | Drive, name and type of the font file. `^HW` lists the files. |
| No file | The field uses the file of the last `^A@`. |

<a id="default-font"></a>

## `^CF` Change default font

Sets the font for all following fields that have no `^A`.
Put it at the start of a label, so that you do not have to repeat the font in every field.

![Video: Both fields use the default font. Change the height once, and both get larger. ^A overrides it, but only in its own field. Another ^CF counts for the fields after it.](../images/examples/default-font.webp)

```zpl
^XA
^CF0,40
^FO50,40^FDName^FS
^FO50,140^FDAddress^FS
^XZ
```

Format: `^CFf,h,w`

| Part | Meaning |
|---|---|
| f | The font, such as `0` or `A`. |
| h | Height in dots. |
| w | Width in dots. |
| ^A | Overrides the default font in one field. |

<a id="font-letter"></a>

## `^CW` Font identifier

Gives a font file a letter, so that `^A` can use it.
Shorter than `^A@` when many fields use the same font file.

![Video: Without ^CW, the letter D is a font made of dots. ^CW gives the letter D to a font file. ^CF can use the letter too.](../images/examples/font-letter.webp)

```zpl
^XA
^FO50,50
^ADN,72,40
^FDTotal 25.00^FS
^XZ
```

Format: `^CWa,d:f.x`

| Part | Meaning |
|---|---|
| a | The letter or digit for the font: `A` to `Z`, `0` to `9`. |
| d:f.x | Drive, name and type of the font file. |
| ^A | Uses the letter like any other font. It also counts for the labels after this one. |

<a id="field-block"></a>

## `^FB` Field block

Wraps a text into lines, and aligns them.
Use it for addresses and descriptions, or to centre a text on the label.

![Video: Without ^FB, a long text runs off the label. A block of 600 dots and 3 lines wraps it. Add 20 dots between the lines. C centres the lines, and R would align them right. \& starts a new line where you want one.](../images/examples/field-block.webp)

```zpl
^XA
^FO50,50
^A0N,45
^FDHandle with care. Keep dry and store below 25 degrees.^FS
^XZ
```

Format: `^FBw,l,s,j,i`

| Part | Meaning |
|---|---|
| w | Width of the block in dots. |
| l | Most lines. Further text prints over the last line. |
| s | Dots to add between the lines. |
| j | `L` left, `C` centre, `R` right, `J` both edges. |
| i | Indent of all lines but the first, in dots. |
| \\& | Starts a new line in the text. |
| \\- | Where a word can be divided. The hyphen is only printed there. |
| \\\\ | Prints one backslash. |

<a id="text-block"></a>

## `^TB` Text block

Wraps a text into lines, and cuts off what does not fit into the height.
Safer than `^FB` for texts of any length: they never print over themselves.

![Video: A block that is 600 dots wide and 250 high. Make it narrower, and the text takes more lines. With a height of 100, only two lines fit. The rest is cut off.](../images/examples/text-block.webp)

```zpl
^XA
^FO50,50
^A0N,45
^TBN,600,250
^FDHandle with care. Keep dry and store below 25 degrees.^FS
^XZ
```

Format: `^TBo,w,h`

| Part | Meaning |
|---|---|
| o | Orientation: `N`, `R`, `I` or `B`. |
| w | Width of the block in dots. |
| h | Height of the block in dots. Lines below it are not printed. |
| <<> | Prints `<`. Other text between `<` and `>` is not printed. |

<a id="text-direction"></a>

## `^FP` Field direction and spacing

Prints the characters of a field below each other or backwards, or adds space between them.
Use it for a text down the side of a label, or to space out a heading.

![Video: H is the normal direction. Add 30 dots between the characters. V puts them below each other. R goes from right to left.](../images/examples/text-direction.webp)

```zpl
^XA
^FO350,40
^A0N,60
^FPH
^FDZPL^FS
^XZ
```

Format: `^FPd,g`

| Part | Meaning |
|---|---|
| d | `H` from left to right, `V` from top to bottom, `R` from right to left. |
| g | Dots to add between the characters. |
