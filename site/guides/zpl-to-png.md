---
order: 5
title: Convert ZPL to PNG or PDF offline
description: Turn ZPL into PNG or PDF files on your own machine, with one Docker command and without sending labels with customer data to an online service.
---
Shipping labels have names and addresses on them. An online ZPL viewer receives all of that, and most limit how many labels you may convert. ZPL Printer Emulator renders labels on your own machine, without an internet connection.

```zpl
^XA
^FO40,40^GB730,320,4^FS
^FO70,70^A0N,40^FDShip to^FS
^FO70,125^A0N,60^FDAnna Smith^FS
^FO70,215^BY3^BCN,100,N^FD00000042^FS
^XZ
```

## A single label

Start the emulator once:

```bash
docker run -d -p 4000:4000 -p 9100:9100 ghcr.io/sshaizkhan/zpl-printer-emulator
```

Set the size of the paper, here 4 x 2 inches at 203 dpi (8 dots per mm):

```bash
curl -X POST localhost:4000/api/config -H 'Content-Type: application/json' -d '{"width":"4","height":"2","unit":"1","density":"8"}'
```

Then print the ZPL and get the image:

```bash
curl -X POST localhost:4000/api/print -H 'Content-Type: text/plain' --data-binary @label.zpl
```

```bash
curl -s localhost:4000/api/labels/latest/image.png -o label.png
```

To use the size in the ZPL instead (`^PW` and `^LL`), send the setting `"sizeFromZpl": true`.

## Every label that is printed

This one has no web page. It saves each label it receives on port 9100 as a PNG file in the folder `labels`:

```bash
docker run -d -p 9100:9100 -e SAVE_LABELS=true -e FILETYPE=1 -e WIDTH=4 -e HEIGHT=2 -v "$PWD/labels:/app/labels" ghcr.io/sshaizkhan/zpl-printer-emulator:headless
```

`FILETYPE=2` saves PDF files. Send it as many files as you like:

```bash
for file in *.zpl; do nc -w 1 localhost 9100 < "$file"; done
```

## Without installing anything

Paste the ZPL into the [online demo](../../). It renders in your browser, and sends the label nowhere either.

## Does it look like the printed label?

Close, but not in every dot. Most commands look the same as in Labelary, an online ZPL viewer. These are different:

- **Text in the built-in fonts.** It uses substitute fonts. With `^A`, `^A@` and `^CW`, the letters on the accuracy page are up to 6 dots smaller, higher or lower, and `^`, `_` and `,` have another shape. For the exact letters, store your own font in the printer.
- **Symbols of `^GS`**, such as ® and ™, have bolder lines.
- **Data Matrix codes** can have another pattern, because the text is encoded in another way. The size and the text are the same.
- **Inches in `^MU`** are 203 dots at 8 dots per mm. Labelary counts 200.

Labelary does not draw Codablock, Code 49 and TLC39, so these are not compared.

The [accuracy page](../../accuracy/) shows every command beside the same label from Labelary. It is made again with every change of the emulator.
