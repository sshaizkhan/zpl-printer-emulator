# ZPL Printer Emulator

<p align="center">
  <img src="docs/images/banner.png" alt="ZPL Printer Emulator: a virtual Zebra printer that prints ZPL II on screen and answers commands like the real one">
</p>

<p align="center">
  <a href="https://github.com/sshaizkhan/zpl-printer-emulator/actions/workflows/ci.yaml"><img src="https://github.com/sshaizkhan/zpl-printer-emulator/actions/workflows/ci.yaml/badge.svg?branch=master" alt="CI"></a>
  <a href="https://github.com/sshaizkhan/zpl-printer-emulator/releases/latest"><img src="https://img.shields.io/github/v/release/sshaizkhan/zpl-printer-emulator" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-ISC-blue" alt="License: ISC"></a>
</p>

**ZPL Printer Emulator is a free, open source virtual Zebra printer.** It listens on TCP port 9100, renders the ZPL II labels it receives, and answers printer commands such as `~HS`, `^HH` and `! U1 getvar`. Use it to develop and test label printing without a printer, by hand or in CI.

![Demo: a label sent to port 9100 appears in the web app, ~HS returns the printer status, with paper out a label waits until paper is loaded, and the strip of labels is torn off](docs/images/demo.gif)

## It behaves like a printer

- **It talks back.** Status, configuration, serial number and odometer come from the same settings, so the replies agree with each other.
- **It breaks.** Simulate paper out, head open, ribbon out, a pause and more. Labels wait in the queue and print once the fault is cleared.
- **It prints only labels.** Settings, unknown commands and stray text print nothing.
- **It works offline.** Labels are rendered on your machine and never leave it.
- **It scales.** Run several printers at once, each with its own port, label size and density.

It runs as a web app, as a desktop app for Windows, macOS and Linux, or headless in Docker.

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/how-it-works-dark.svg">
  <img src="docs/images/how-it-works-light.svg" alt="Block diagram: applications, Zebra drivers and tests send ZPL to the virtual printer over TCP 9100 or HTTP. Its interpreter answers commands and passes labels to a queue, which holds them while a fault is set. The renderer turns them into images for the web and desktop app, the HTTP API and files.">
</picture>

## Quick start

```bash
git clone https://github.com/sshaizkhan/zpl-printer-emulator.git
```

```bash
docker build -t zpl-printer-web zpl-printer-emulator
```

```bash
docker run -d -p 4000:4000 -p 9100:9100 zpl-printer-web
```

Open `http://localhost:4000` and switch the printer on with the power button, or with the API:

```bash
curl -X POST localhost:4000/api/tcp/start
```

Send a label. It appears in the browser:

```bash
echo '^XA^FO50,50^A0N,60,60^FDHello^FS^XZ' | nc -w 1 localhost 9100
```

- **Desktop app:** download the installer for Windows, macOS or Linux from the [latest release](https://github.com/sshaizkhan/zpl-printer-emulator/releases/latest).
- **Compose, headless mode and all options:** see [Docker](docs/docker.md).
- **Without Docker:** see [Contributing](CONTRIBUTING.md).

## Supported ZPL II commands

### Printer commands

The emulator answers or carries out these commands, and prints nothing for them. Each one links to a video. In the web app, you can try the same examples yourself under **Examples**.

| Command | Name | What the emulator does |
|---------|------|-------------|
| [`~HS`](docs/examples.md#host-status) | Host Status | Returns printer status (3-string response with STX/ETX framing) |
| [`~HQES`](docs/examples.md#error-status) | Host Query Error Status | Returns error/warning bitmask flags; set them in the Faults panel |
| [`~HI`](docs/examples.md#host-identification) | Host Identification | Returns model, firmware, dots per mm and memory |
| [`~HM`](docs/examples.md#memory-status) | Host RAM Status | Returns installed, maximum and available memory |
| [`~HQ`](docs/examples.md#host-query) | Host Query | Returns a report: `~HQSN` serial number, `~HQHA` hardware address, `~HQOD` odometer, `~HQPP` Plug and Play, `~HQMA`, `~HQMI`, `~HQPH`, `~HQJT`, `~HQUI` |
| [`^HH`](docs/examples.md#configuration) | Configuration Return | Returns the printer's configuration |
| [`^HW`](docs/examples.md#directory-list) | Directory List | Returns the files on a drive, such as `^XA^HWE:*.*^XZ` |
| [`! U1 getvar`](docs/examples.md#get-setting) | Get a setting | Returns the value in quotes, or `"?"` if the [setting](docs/api.md#set-get-do-settings) is not supported |
| [`! U1 setvar`, `! U1 do`](docs/examples.md#set-setting) | Change a setting, run an action | Kept until the printer is restarted |
| [`~WC`](docs/examples.md#configuration-label) | Configuration Label | Returns a fixed sample configuration |
| [`~WD`](docs/examples.md#directory-label) | Directory Listing | Returns a fixed sample file listing |
| [`~JA`](docs/examples.md#cancel-all) | Cancel All | Discards the labels that are waiting |
| [`~PP`](docs/examples.md#pause) | Programmable Pause | Pauses the printer. Labels wait until `~PS` |
| [`~PS`](docs/examples.md#print-start) | Print Start | Resumes printing after pause |

### Label commands

A label is everything from `^XA` to `^XZ`, if it has something to print. These commands are drawn:

| Group | Commands |
|---|---|
| Text | `^A` `^A@` `^CF` `^CW` `^FB` `^TB` `^FP` |
| Fields | `^FO` `^FT` `^FD` `^FV` `^FS` `^FH` `^FR` `^FW` `^FC` `^SN` `^FX` |
| 1D barcodes | `^B1` Code 11, `^B2` Interleaved 2 of 5, `^B3` Code 39, `^B8` EAN-8, `^B9` UPC-E, `^BA` Code 93, `^BC` Code 128, `^BE` EAN-13, `^BI` Industrial 2 of 5, `^BJ` Standard 2 of 5, `^BK` Codabar, `^BL` LOGMARS, `^BM` MSI, `^BP` Plessey, `^BS` UPC/EAN extension, `^BU` UPC-A |
| 2D and stacked barcodes | `^B0` `^BO` Aztec, `^B4` Code 49, `^B7` PDF417, `^BB` Codablock, `^BD` MaxiCode, `^BF` MicroPDF417, `^BQ` QR Code, `^BR` GS1 DataBar, `^BT` TLC39, `^BX` Data Matrix |
| Postal barcodes | `^B5` Planet, `^BZ` POSTNET, Planet and USPS Intelligent Mail |
| Graphics | `^GB` box, `^GC` circle, `^GD` diagonal line, `^GE` ellipse, `^GF` image, `^GS` symbol |
| Stored graphics | `~DG` `~DY` `^XG` `^IM` `^IL`, when they are sent right before their label |
| Layout | `^BY` `^LH` `^LS` `^LT` `^LR` `^MU` `^PM` `^PO` `^PW` |

### Everything else

Other commands, and formats that only change settings such as `^XA^MNW^JUS^XZ`, are ignored and print nothing. Fields outside `^XA` and `^XZ` are reported as an error, so that a mistake in your ZPL does not go unnoticed.

## Use it in automated tests

The [JavaScript client](js-client/README.md) waits for a label, reads its texts and barcodes, and compares it with a reference image:

```js
await printOrder(42);
const label = await printer.waitForLabel({ barcode: '00000042' });
await label.matchReference('test/labels/order.png');
```

Any other language can use the HTTP API. Wait for a label with an expected barcode:

```bash
curl -s --fail-with-body 'localhost:4000/api/labels/wait?barcode=00000042'
```

Simulate a fault, and check how your application reacts:

```bash
curl -X POST localhost:4000/api/config -H 'Content-Type: application/json' -d '{"zplPaperOut":true}'
```

The [API reference](docs/api.md) lists every endpoint, setting and fault.

## Design labels and simulate faults

| Label designer with ZPL export | Simulated faults |
|---|---|
| ![Label designer with a shipping label and the properties of a barcode](docs/images/designer.png) | ![The web app with paper out: the printer holds a label, and the Faults panel shows the resulting ~HQES reply](docs/images/faults.png) |

## Limitations

- **Rendering is close to a real printer, not identical.** Text uses substitute fonts, and MSI barcodes ignore the bar ratio set with `^BY`. To compare with the online service [Labelary](https://labelary.com/service.html), set `LABELARY_URL=https://api.labelary.com`. Labels are then sent to it.
- **The web API has no login.** Keep it on a trusted network.
- **Waiting labels are kept in memory**, so restarting the emulator loses them.
- **Replies follow Zebra's documentation**, not a specific model. Spacing can differ from your printer. Printers can also leave `~HS` unanswered while paper is out or the head is open; the emulator always answers.
- **Nothing is stored between labels.** A format saved with `^DF` or a graphic saved with `~DG` cannot be recalled later.
- **Each label is printed once**, whatever number of copies `^PQ` asks for.
- **The label size comes from the printer's settings**, not from `^LL`.
- **Text is read as UTF-8**, and the prefix characters `^` and `~` cannot be changed.

## References

* [ZPL command support in Labelary](https://labelary.com/docs.html)
* [Zebra ZPL Programming Guide](https://docs.zebra.com/us/en/printers/software/zpl-pg/c-zpl-zpl-commands.html)

## Project

[Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

Based on [ZplEscPrinter](https://github.com/erikn69/ZplEscPrinter) by ErikN, itself based on [ZplPrinter](https://github.com/MrL0co/ZplPrinter) by MrL0co. Labels are rendered by [Labelize](https://github.com/GoodBoy008/labelize). Released under the [ISC licence](LICENSE), with [third-party software](licenses) under other permissive licences. Not affiliated with Zebra Technologies. Zebra and ZPL are trademarks of their owners.
