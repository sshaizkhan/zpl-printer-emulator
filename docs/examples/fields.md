<!-- Written by scripts/examples.mjs from web/client/src/examples. Do not edit it here. -->
# Fields

[All examples](../examples.md)

- [`^FO` Field origin](#field-origin)
- [`^FT` Field typeset](#field-typeset)
- [`^FD` Field data](#field-data)
- [`^FV` Field variable](#field-variable)
- [`^FS` Field separator](#field-separator)
- [`^FH` Field hexadecimal](#field-hex)
- [`^FR` Field reverse](#field-reverse)
- [`^FW` Field orientation](#field-orientation)
- [`^FC` Field clock](#field-clock)
- [`^SN` Serialization data](#serial-number)
- [`^SF` Serialization field](#serial-mask)
- [`^CC` Change the prefixes](#prefixes)
- [`^FX` Comment](#comment)

<a id="field-origin"></a>

## `^FO` Field origin

Sets where a field starts: its upper left corner.
Nearly every field starts with it.

![Video: The text starts 50 dots from the left and 50 from the top. A larger x moves it to the right. A larger y moves it down. Boxes and barcodes start at their upper left corner too.](../images/examples/field-origin.webp)

```zpl
^XA
^FO50,50
^A0N,60^FDHere^FS
^XZ
```

Format: `^FOx,y`

| Part | Meaning |
|---|---|
| x | Dots from the left edge. 8 dots are 1 mm on this printer. |
| y | Dots from the top edge. |

<a id="field-typeset"></a>

## `^FT` Field typeset

Sets where a field starts: the line that the text stands on.
Use it to put texts of different sizes on one line.

![Video: With ^FO, two sizes line up at the top. With ^FT, they stand on the same line. This line is at 200 dots. The text stands on it.](../images/examples/field-typeset.webp)

```zpl
^XA
^FO50,200
^A0N,120^FD25^FS
^FO200,200
^A0N,50^FDkg^FS
^XZ
```

Format: `^FTx,y`

| Part | Meaning |
|---|---|
| x | Dots from the left edge. Without `x` or `y`, the field goes on where the last one ends. |
| y | Dots from the top edge to the baseline, the line that the letters stand on. |
| ^FO | Positions the top of the text instead. |

<a id="field-data"></a>

## `^FD` Field data

The text of a field, or the content of its barcode.
Every text and every barcode has one. `^FS` ends it.

![Video: The text after ^FD is printed. Change it, and the label changes. After a barcode command, the same data becomes a barcode.](../images/examples/field-data.webp)

```zpl
^XA
^FO50,60
^A0N,70
^FDORDER 1001^FS
^XZ
```

Format: `^FDtext`

| Part | Meaning |
|---|---|
| text | Everything up to the next `^` or `~`. For these two characters, use `^FH`. |
| Barcodes | After a barcode command, the text becomes a barcode. |
| ^FS | Ends the field. |

<a id="field-variable"></a>

## `^FV` Field variable

Like `^FD`, for a text that is different on every label.
With `^MCN`, a printer keeps the other fields for the next label, so only `^FV` fields have to be sent again. The emulator does not keep them: send whole labels.

![Video: The heading is fixed. The number is variable. The next label has another number. ^FV works for barcodes too.](../images/examples/field-variable.webp)

```zpl
^XA
^FO50,50^A0N,50^FDSerial number^FS
^FO50,140^A0N,110
^FV0001^FS
^XZ
```

Format: `^FVtext`

| Part | Meaning |
|---|---|
| text | The text or the content of a barcode, up to the next `^` or `~`. |
| ^FD | For everything that stays the same. |

<a id="field-separator"></a>

## `^FS` Field separator

Ends a field.
Put it after every field. Font, block and barcode settings of the field end with it.

![Video: One field: position, font, text, end. The next field starts after it. ^A ended with the first field. Without its own ^A, the second one is small.](../images/examples/field-separator.webp)

```zpl
^XA
^FO50,50^A0N,80^FDFirst^FS
^XZ
```

Format: `^FS`

| Part | Meaning |
|---|---|
| ^FS | Has no parameters. |
| After it | The next field starts again with the default font. |

<a id="field-hex"></a>

## `^FH` Field hexadecimal

Lets you write characters as hexadecimal codes in `^FD`.
Use it for `^` and `~`, which would start a command, and for control characters in barcodes.

![Video: Without ^FH, the codes are printed as they are. With ^FH, _5E becomes a caret. Another character can start the codes. In UTF-8, two codes make this letter.](../images/examples/field-hex.webp)

```zpl
^XA
^FO50,60^A0N,80
^FD5 _5E 2^FS
^XZ
```

Format: `^FHa`

| Part | Meaning |
|---|---|
| a | The character before each code. `_` if you leave it out. |
| \_5E | Two hexadecimal digits, such as `_5E` for ^ and `_7E` for ~. |
| UTF-8 | With `^CI28`, several codes can make one character: `_C3_BC` is ü. |

<a id="field-reverse"></a>

## `^FR` Field reverse

Prints a field in the opposite colour of what is below it.
Use it for white text on a black bar.

![Video: Black text on a black bar cannot be seen. ^FR prints it white. Move it over the edge: white on black, and black on white.](../images/examples/field-reverse.webp)

```zpl
^XA
^FO50,60^GB450,140,140^FS
^FO90,95^A0N,90^FDFRAGILE^FS
^XZ
```

Format: `^FR`

| Part | Meaning |
|---|---|
| On black | The field prints white. |
| On white | The field prints black. |
| One field | It counts for its own field. For all fields, use `^LR`. |

<a id="field-orientation"></a>

## `^FW` Field orientation

Sets the orientation for all following fields that do not have their own.
Turns a whole label by 90 degrees without changing every font and barcode.

![Video: N is the normal orientation. R turns both fields by 90 degrees. B turns them the other way. A field with its own orientation ignores it.](../images/examples/field-orientation.webp)

```zpl
^XA
^FWN
^FO100,50^A0,70^FDSide A^FS
^FO400,50^A0,70^FDSide B^FS
^XZ
```

Format: `^FWr`

| Part | Meaning |
|---|---|
| r | `N` normal, `R` turned 90°, `I` upside down, `B` 270°. |
| Own orientation | A field with one, such as `^A0N`, ignores `^FW`. |

<a id="field-clock"></a>

## `^FC` Field clock

Prints the date and time of the printer in a field.
Use it for a production date, when the label itself is always the same.

![Video: Without ^FC, the codes are printed as text. ^FC% replaces them by the date of today. Choose the order and what is between them. Hours and minutes work the same way.](../images/examples/field-clock.webp)

```zpl
^XA
^FO50,60^A0N,80
^FD%Y-%m-%d^FS
^XZ
```

Format: `^FCa,b,c`

| Part | Meaning |
|---|---|
| a | The character before each code. `%` is usual. |
| Date | `%d` day, `%m` month, `%Y` year, `%y` its last two digits. |
| Time | `%H` hour, `%M` minute, `%S` second. The emulator uses the time zone of its computer. In Docker, set it with `-e TZ=Europe/Berlin`. |

<a id="serial-number"></a>

## `^SN` Serialization data

Prints a number that the printer counts up from copy to copy.
Use it with `^PQ` to print many numbered labels from one format.

![Video: ^SN takes the place of ^FD. The count starts at 1. Letters can stand before the number. It works in a barcode too. ^PQ3 prints three labels. Each gets the next number.](../images/examples/serial-number.webp)

```zpl
^XA
^FO50,60^A0N,100
^SN0001,1,Y^FS
^XZ
```

Format: `^SNv,n,z`

| Part | Meaning |
|---|---|
| v | The first value. Letters before the number stay. |
| n | How much to add for each label. Negative counts down. |
| z | `Y` prints leading zeros, `N` does not. |

<a id="serial-mask"></a>

## `^SF` Serialization field

Counts up the text of `^FD` from copy to copy, also in letters.
Use it instead of `^SN` when letters count too, or when only some of the characters may change.

![Video: The last four digits count, and ^PQ2 prints two labels. After 9999, the letters go on. % keeps the hyphen. Both numbers count. F is the fifth letter after A, so it adds 5.](../images/examples/serial-mask.webp)

```zpl
^XA
^FO50,60^A0N,100
^FDBL9999^SFAAdddd,1^FS
^PQ2
^XZ
```

Format: `^SFa,b`

| Part | Meaning |
|---|---|
| a | One letter for each of the last characters. `D` counts from 0 to 9, `H` to F, `O` to 7, `A` from A to Z, `N` from 0 to Z. Small letters count through small letters. `%` stays. |
| b | How much to add, in the same characters. For `A`, B adds 1. Without it, 1 is added. |

<a id="prefixes"></a>

## `^CC` Change the prefixes

Changes the character that starts commands. `^CT` changes the tilde, and `^CD` the comma between parameters.
Use it when `^`, `~` or the comma cannot be sent, or for much text that contains them. The change stays for all later labels, so change it back.

![Video: After ^CC/, commands start with a slash. /CC^ changes it back. Now ^ is a character like any other. After ^CD;, semicolons separate the parameters.](../images/examples/prefixes.webp)

```zpl
^XA
^CC/
/FO50,60/A0N,100/FDSlash/FS
/CC^
^XZ
```

Format: `^CCx`

| Part | Meaning |
|---|---|
| x | The new character. It counts immediately, also for `XZ`. |
| ^CT | Changes the `~` of commands such as `~HS`. |
| ^CD | Changes the comma between parameters. |

<a id="comment"></a>

## `^FX` Comment

A note in the ZPL that is not printed.
Explain the parts of a long label to whoever has to change it.

![Video: A label with two fields. Add a comment above each. The label stays the same. A comment ends at the next caret. The command after it works again.](../images/examples/comment.webp)

```zpl
^XA
^FO50,50^A0N,60^FDAnna Smith^FS
^FO50,130^A0N,60^FDNew York^FS
^XZ
```

Format: `^FXtext`

| Part | Meaning |
|---|---|
| text | Everything up to the next `^` or `~`, so a comment cannot contain them. |
