<!-- Written by scripts/examples.mjs from web/client/src/examples. Do not edit it here. -->
# Stored formats and copies

[All examples](../examples.md)

- [`^DF` Download format](#store-format)
- [`^FN` Field number](#field-number)
- [`^XF` Recall format](#recall-format)
- [`^ID` Object delete](#delete-object)
- [`^PQ` Print quantity](#print-quantity)

<a id="store-format"></a>

## `^DF` Download format

Stores a label in the printer instead of printing it.
Send a template once. For each label, you then only send the data.

![Video: ^DF stores this label as ADDRESS.ZPL. Nothing is printed yet. Where the data changes, it has ^FN with a number. ^XF prints it, with the data for each number. The next label only needs its own data.](../images/examples/store-format.webp)

```zpl
^XA
^DFR:ADDRESS.ZPL^FS
^FO50,50^A0N,80^FN1^FS
^FO50,160^A0N,50^FN2^FS
^XZ
^XA
^XFR:ADDRESS.ZPL^FS
^FN1^FDAnna Smith^FS
^FN2^FDNew York^FS
^XZ
```

Format: `^DFd:f.x`

| Part | Meaning |
|---|---|
| d:f.x | Drive, name and type. `R:` is the RAM. The type is always ZPL. |
| ^FN | Takes the place of `^FD` where the data changes. Each has its number. |
| ^XF | Prints the stored format. |

<a id="field-number"></a>

## `^FN` Field number

Marks a field that gets its data later.
Use it in a format that is stored with `^DF`, and again to send the data.

![Video: This format has a text and a barcode, both with number 1. Send the data for number 1 once. Both print it. Other data, the same format.](../images/examples/field-number.webp)

```zpl
^XA
^DFR:BOX.ZPL^FS
^FO50,50^A0N,80^FN1^FS
^FO50,150^BY3^BCN,150,N^FN1^FS
^XZ
^XA
^XFR:BOX.ZPL^FS
^FN1^FDBOX 42^FS
^XZ
```

Format: `^FNn"prompt"`

| Part | Meaning |
|---|---|
| n | Number from 0 to 9999. Fields with the same number get the same data. |
| prompt | What a keyboard on the printer asks for. The emulator ignores it. |

<a id="recall-format"></a>

## `^XF` Recall format

Prints a format that was stored with `^DF`.
The label can add fields of its own to the stored ones.

![Video: First, store a format with two fields. Recall it by its name, and fill in both fields. Add a field that is not in the stored format. Without data for number 2, this field stays empty.](../images/examples/recall-format.webp)

```zpl
^XA
^DFR:ADDRESS.ZPL^FS
^FO50,50^A0N,80^FN1^FS
^FO50,160^A0N,50^FN2^FS
^XZ
^XA
^XFR:ADDRESS.ZPL^FS
^FN1^FDAnna Smith^FS
^FN2^FDNew York^FS
^XZ
```

Format: `^XFd:f.x`

| Part | Meaning |
|---|---|
| d:f.x | Drive, name and type. Without a drive, the printer searches all of them. |
| ^FN and ^FD | The data for each number. A field without any stays empty. |

<a id="delete-object"></a>

## `^ID` Object delete

Deletes stored formats and graphics.
Send `^XA^IDR:*.*^FS^XZ` before a test, so that nothing is left from the one before it.

![Video: Store a heart, and print it. Now delete it. This prints nothing. Many programs do all three each time: store, print and delete.](../images/examples/delete-object.webp)

```zpl
^XA^IDR:HEART.GRF^FS^XZ
```

Format: `^IDd:f.x`

| Part | Meaning |
|---|---|
| d | Drive. Without it, the RAM, `R:`. |
| f.x | Name and type. `*` stands for any text, so `*.ZPL` is every format. |
| ^EG | Deletes every graphic in the RAM. |

<a id="print-quantity"></a>

## `^PQ` Print quantity

Prints several copies of a label.
Faster than sending the same label many times. The emulator prints up to 1000 copies.

![Video: ^PQ3 prints three labels. With ^SN, each one gets the next number. Two labels for each number, four in all. Pause after two of the four labels, for example to take them away. ~PS prints the others.](../images/examples/print-quantity.webp)

```zpl
^XA
^FO50,60^A0N,100
^FDBOX^FS
^PQ3
^XZ
```

Format: `^PQq,p,r,o`

| Part | Meaning |
|---|---|
| q | Number of labels. |
| p | Pause after this many labels. 0 is never. |
| r | Labels with the same serial number, if there is an `^SN` or `^SF`. |
| o | `Y` does not pause. A printer with a cutter then only cuts. |
| ~PS | Ends the pause. |
