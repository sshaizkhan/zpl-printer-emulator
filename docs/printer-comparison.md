# Compare with a real printer

The labels of the emulator are compared with those of Labelary on the [accuracy page](https://sshaizkhan.github.io/zpl-printer-emulator/accuracy/), but not yet with those of a real printer. If you have a Zebra printer, you can help with that. One model and one label are already useful.

You need a printer that you may use for tests, labels of 4 x 2 inches, and a ruler or a flatbed scanner. For the barcodes, a barcode scanner or an app that shows the kind of barcode and its data.

## 1. Print the labels

Get the test labels of the emulator. They only contain made-up data:

```bash
git clone --depth 1 --branch v6.14.0 https://github.com/sshaizkhan/zpl-printer-emulator
cd zpl-printer-emulator/core/test/labels
```

Each `.zpl` file has a `.png` file beside it. This is what the emulator prints at 203 dpi.

| Label | What it shows |
|---|---|
| [`shipping`](../core/test/labels/shipping.zpl) | Text, a line, a QR Code and a GS1-128 barcode, for measuring |
| [`barcodes`](../core/test/labels/barcodes.zpl) | Ten barcodes of nine kinds, for scanning |
| [`text`](../core/test/labels/text.zpl) | Fonts, blocks of text, turned text and white on black |
| [`graphics`](../core/test/labels/graphics.zpl) | Boxes, lines, circles, symbols and an image |
| [`inverted`](../core/test/labels/inverted.zpl) | A label that is upside down and moved |

Switch the printer off and on first, so that no settings of earlier labels are left. Then send the files in this order, with the address of your printer:

```bash
for label in shipping barcodes text graphics inverted; do nc -w 2 192.0.2.10 9100 < $label.zpl; done
```

`inverted` is the last one because printers keep its `^LH` and `^PO` for the next labels. Switch the printer off and on again after it. For a printer on USB, send the files with Zebra Setup Utilities.

**For another density or label size**, make the images again. Start the emulator with that size, here 4 x 2 inches at 300 dpi, send the label and get its image:

```bash
docker run -d -p 4000:4000 -p 9100:9100 -e HEIGHT=2 -e DENSITY=12 ghcr.io/sshaizkhan/zpl-printer-emulator:6.14.0
```

```bash
nc -w 2 localhost 9100 < shipping.zpl
curl -s --fail-with-body localhost:4000/api/labels/latest/image.png -o shipping-300dpi.png
```

## 2. Measure

Scan the `shipping` label flat, at 600 dpi or more, or use a ruler. Measure between two printed things, not from the edge of the paper: the paper is never in exactly the same place.

| On `shipping` | Emulator, dots | At 203 dpi |
|---|---|---|
| Line, length | 752 | 94.0 mm |
| Top of the line to the top of the barcode | 160 | 20.0 mm |
| Barcode, width | 468 | 58.5 mm |
| Barcode, height of the bars | 90 | 11.3 mm |
| QR Code, width and height | 125 | 15.6 mm |
| Top of the line to the top of the QR Code | 30 | 3.8 mm |
| Left end of the line to the left edge of the QR Code | 570 | 71.3 mm |

A dot is 0.125 mm at 203 dpi, and 0.085 mm at 300 dpi. Write down how exact your measurement is, such as ±0.5 mm with a ruler.

For the other labels, a photo or a scan is enough. Text looks different, because the emulator uses substitute fonts. Its place, its size and its line breaks matter.

## 3. Scan the barcodes

| Label | Barcode | Data |
|---|---|---|
| `shipping` | QR Code | `https://example.com/10482` |
| `shipping` | GS1-128 | `00340123450000010016` |
| `barcodes` | Code 128 | `12345678` |
| `barcodes` | GS1-128 | `00340123450000010016` |
| `barcodes` | Code 128, turned | `123` |
| `barcodes` | Code 39 | `CODE 39` |
| `barcodes` | EAN-13 | `4006381333931` |
| `barcodes` | QR Code | `https://example.com/123` |
| `barcodes` | Data Matrix | `Data Matrix` |
| `barcodes` | PDF417 | `PDF417 text` |
| `barcodes` | Aztec | `Aztec` |
| `barcodes` | GS1 DataBar | `0101234567890128` |

Some scanners show `(00)` and `(01)` in brackets. Note each barcode with other data, and each that your scanner cannot read. Say which of these it is, and whether the scanner knows this kind at all.

## 4. Record the replies

This shows the reply of the printer, with `^B` for STX and `^C` for ETX:

```bash
for command in '~HI' '~HQES' '~HS'; do printf "$command" | nc -w 2 192.0.2.10 9100 | cat -v; echo; done
```

Send them in each of these states, and write "no reply" if none arrives:

1. The printer is ready.
2. It is paused, and a label waits: send `~PP`, then `shipping.zpl`. Send `~PS` at the end. Is the label printed then?
3. The printhead is open.
4. The paper is out.

For the replies of the emulator, send the same to `localhost`, and set the last two states in its Faults panel.

## 5. Send your results

Use the form [Comparison with a real printer](https://github.com/sshaizkhan/zpl-printer-emulator/issues/new?template=printer_comparison.yml). It asks for the model, the firmware, the paper and the settings, because labels and replies depend on them.

- **Only report what you have measured or seen.** Write "not tested" for the rest.
- **Issues are public.** Leave out serial numbers, network addresses and passwords. The replies to `^HH`, `~HQSN` and `~HQHA` and a printed configuration label can contain them, so they are not asked for. The last line of `~HS` starts with the password of the printer: replace it with `xxxx`.
