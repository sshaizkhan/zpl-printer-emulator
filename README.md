# ZPL Printer Emulator

<p align="center">
  <img src="docs/images/banner.png" alt="ZPL Printer Emulator: a virtual Zebra printer that prints ZPL II on screen and answers commands like the real one">
</p>

<p align="center">
  <a href="https://github.com/sshaizkhan/zpl-printer-emulator/actions/workflows/ci.yaml"><img src="https://github.com/sshaizkhan/zpl-printer-emulator/actions/workflows/ci.yaml/badge.svg?branch=master" alt="CI"></a>
  <a href="https://github.com/sshaizkhan/zpl-printer-emulator/releases/latest"><img src="https://img.shields.io/badge/release-v6.18.0-blue" alt="Latest release"></a>
  <a href="https://www.npmjs.com/package/zpl-printer-client"><img src="https://img.shields.io/badge/npm-v6.18.0-blue" alt="JavaScript client on npm"></a>
  <a href="https://pypi.org/project/zpl-printer-client/"><img src="https://img.shields.io/badge/PyPI-v6.18.0-blue" alt="Python client on PyPI"></a>
  <a href="https://marketplace.visualstudio.com/items?itemName=sshaizkhan.zpl-printer"><img src="https://img.shields.io/badge/VS%20Code-v6.18.0-blue" alt="Extension on the Visual Studio Marketplace"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-ISC-blue" alt="License: ISC"></a>
</p>

**ZPL Printer Emulator is a free, open source virtual Zebra printer.** It listens on TCP port 9100, renders the ZPL II labels it receives, and answers printer commands such as `~HS`, `^HH` and `! U1 getvar`. Use it to develop and test label printing without a printer, by hand or in CI. When a label is missing or a reply does not come, its [Diagnostics](#diagnostics---see-why-a-label-did-not-print) show why.

**[Try it in the browser](https://sshaizkhan.github.io/zpl-printer-emulator/)**, without installing anything. The online demo is the real emulator, but your own programs cannot print to it. For that, [start it on your machine](#quick-start), or [use it in your tests and in CI](#use-it-in-automated-tests).

![Demo: a label sent to port 9100 appears in the web app, and the roll of labels beside the printer turns. ~HS returns the printer status. Two more labels use up the roll, the next one waits until there is a new roll, and the strip of labels is torn off](docs/images/demo.gif)

## It behaves like a printer

- **It talks back.** Status, configuration, serial number and odometer come from the same settings, so the replies agree with each other.
- **It runs out of paper.** Each label takes paper from the [roll](docs/api.md#paper-on-a-roll) beside the printer. When it is empty, labels wait for a new one. The roll can be infinite too.
- **It breaks.** Simulate paper out, head open, ribbon out, a pause and more. Labels wait in the queue and print once the fault is cleared. The connection can be slow, silent or [dropped halfway](docs/api.md#connection-faults) too.
- **It prints only labels.** Settings, unknown commands and stray text print nothing.
- **It finds mistakes.** Unknown commands, wrong parameters, fields that are cut off and barcodes that a scanner cannot read are listed while you type.
- **It works offline.** Labels are rendered on your machine and never leave it.
- **It scales.** Run several printers at once, each with its own port, label size and density.

It runs as a web app, as a desktop app for Windows, macOS and Linux, in [VS Code](#preview-labels-in-vs-code), or headless in Docker.

## Diagnostics - See why a label did not print

**Diagnostics** show everything that happens between your application and the printer: each connection, the ZPL that arrived, every command and reply, and each label. This answers the questions that a real printer leaves open:

- **Did my label arrive?** See the bytes that were received, and what the printer made of them.
- **Why does it not print?** The label is held, with the reason, such as paper out. Later you see how long it waited.
- **Did the printer answer?** See the exact reply to `~HS`, and whether it was sent.

![Diagnostics: a label is printed and the roll is empty, so the next one is held. ~HS is answered, and the label prints with a new roll. The session is saved as a file and replayed. A printer that sends no replies shows the first difference](docs/images/diagnostics.gif)

**Record a problem once, and replay it at any time.** Press **Record**, let your application print, and save the session as a file. Add it to a bug report, or replay it later: a new printer gets the same data, and the first difference is shown. In automated tests, record with the API and keep the file when a test fails:

```bash
curl -X POST localhost:4000/api/recording -H 'Content-Type: application/json' -d '{"data":true}'
npm test || { curl -s localhost:4000/api/recording -o recording.json; false; }
```

With `"data":true`, the file contains the labels and replies, which a replay needs. Only share it if they may be seen. See [Diagnostics](docs/api.md#diagnostics) and [Record and replay](docs/api.md#record-and-replay) in the API reference.

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/how-it-works-dark.svg">
  <img src="docs/images/how-it-works-light.svg" alt="Block diagram: applications, Zebra drivers and tests send ZPL to the virtual printer over TCP 9100 or HTTP. Its interpreter answers commands and passes labels to a queue, which holds them while a fault is set. The renderer turns them into images for the web and desktop app, the HTTP API and files.">
</picture>

## Quick start

```bash
docker run -d -p 4000:4000 -p 9100:9100 ghcr.io/sshaizkhan/zpl-printer-emulator
```

Open `http://localhost:4000` and send a label. It appears in the browser:

```bash
echo '^XA^FO50,50^A0N,60,60^FDHello^FS^XZ' | nc -w 1 localhost 9100
```

- **Desktop app:** the same interface in a window of its own, without the HTTP API. Download the installer for Windows, macOS or Linux from the [latest release](https://github.com/sshaizkhan/zpl-printer-emulator/releases/latest).
- **Other label sizes, Compose, GitLab CI and headless mode:** see [Docker](docs/docker.md).
- **Without Docker:** see [Contributing](CONTRIBUTING.md).

## Preview labels in VS Code

The [extension](vscode/README.md) shows the labels of a `.zpl` file beside the editor while you type, marks mistakes, and explains each command. It renders on your machine, like the emulator. [Install it from the Marketplace](https://marketplace.visualstudio.com/items?itemName=sshaizkhan.zpl-printer), or from [Open VSX](https://open-vsx.org/extension/sshaizkhan/zpl-printer) for VSCodium and other editors.

![VS Code with the ZPL of a shipping label, and the label beside it: a mistake is underlined and corrected, and a text is added](docs/images/vscode.gif)

## Let an agent check labels

The [MCP server](docs/mcp.md) gives agents such as Claude Code, Codex, or those in VS Code and Cursor a tool that checks a label, corrects its file, and reads the barcodes from its image, in one call. More tools draw, scan and compare labels. It runs on your machine and sends labels nowhere, but the client gives them to its model. It is not on npm yet, and is built from a copy of this repository.

## Use it in automated tests

| Language | Install | Needs |
|---|---|---|
| [JavaScript](js-client/README.md) | `npm install --save-dev zpl-printer-client` | Node.js 18 or later |
| [Python](python-client/README.md) | `pip install zpl-printer-client` | Python 3.9 or later. Has a [fixture for pytest](python-client/README.md#pytest) |
| [Java](java-client/README.md) | `mvn install -DskipTests -f java-client` in a copy of this repository, not on Maven Central yet | Java 17 or later. Works with [Testcontainers](java-client/README.md#testcontainers) |
| [.NET](dotnet-client/README.md) | Refer to `dotnet-client/src` in a copy of this repository, not on NuGet yet | .NET 8 or later |
| PHP, Go and others | Nothing, use the [HTTP API](docs/api.md) | See the [example projects](docs/github-action.md#example-projects) |

The [JavaScript client](js-client/README.md) waits for a label, checks what a scanner reads from its barcodes, and compares it with a reference image:

```js
await printOrder(42);
const label = await printer.waitForLabel({ text: 'Order 42' });
await label.matchBarcodes(['00000042']);
await label.matchReference('test/labels/order.png');
```

The [Python client](python-client/README.md) does the same:

```python
print_order(42)
label = printer.wait_for_label(text="Order 42")
label.match_barcodes(["00000042"])
label.match_reference("test/labels/order.png")
```

The [Java client](java-client/README.md) and the [.NET client](dotnet-client/README.md) work in the same way:

```csharp
await PrintOrderAsync(42);
var label = await printer.WaitForLabelAsync(barcode: "00000042");
await label.MatchReferenceAsync("labels/order.png");
```

Any other language can use the HTTP API. Wait for a label with an expected barcode, and [read](docs/api.md#read-the-barcodes) the barcodes in its image:

```bash
curl -s --fail-with-body 'localhost:4000/api/labels/wait?barcode=00000042'
curl -s --fail-with-body localhost:4000/api/labels/latest/scan
```

Find mistakes in ZPL before a printer does, such as unknown commands or fields that are cut off. This also reads the barcodes in the image of the label, while waiting for a barcode looks at the data in the ZPL:

```bash
curl -s localhost:4000/api/check -H 'Content-Type: text/plain' --data-binary @label.zpl
```

Simulate a fault, and check how your application reacts. The label waits in the printer until there is paper again:

```bash
curl -X POST localhost:4000/api/config -H 'Content-Type: application/json' -d '{"zplPaperOut":true}'
echo '^XA^FO50,50^A0N,60,60^FDOrder 43^FS^XZ' | nc -w 1 localhost 9100
curl -X POST localhost:4000/api/config -H 'Content-Type: application/json' -d '{"zplPaperOut":false}'
curl -s --fail-with-body 'localhost:4000/api/labels/wait?text=Order+43'
```

The [API reference](docs/api.md) lists every endpoint, setting and fault.

### On GitHub

The [GitHub Action](docs/github-action.md) shows mistakes in ZPL files at their line in a pull request, and gives your tests a printer:

```yaml
- uses: sshaizkhan/zpl-printer-emulator@v6
  with:
    files: labels/**/*.zpl
- run: npm test # can print to localhost:9100
```

On GitLab, use the [templates for GitLab CI](docs/gitlab-ci.md).

If your tests compare images, use a complete version such as `@v6.14.0`. This way, you [choose when to update](docs/versions.md).

Complete projects to copy from: [shipping labels in Node.js](examples/node), [shelf labels in Python](examples/python), [pallet labels in Java](examples/java), [laboratory labels in C#](examples/csharp), [food labels in PHP](examples/php) and [pallet dispatch without duplicates in Go](examples/go).

### Guides

[GitHub Actions](https://sshaizkhan.github.io/zpl-printer-emulator/guides/test-zpl-in-github-actions/) · [Simulate paper out](https://sshaizkhan.github.io/zpl-printer-emulator/guides/simulate-paper-out/) · [Test without a printer](https://sshaizkhan.github.io/zpl-printer-emulator/guides/virtual-zebra-printer/) · [The reply to `~HS`](https://sshaizkhan.github.io/zpl-printer-emulator/guides/host-status-reply/) · [Convert ZPL to PNG](https://sshaizkhan.github.io/zpl-printer-emulator/guides/zpl-to-png/) · [Automated tests](https://sshaizkhan.github.io/zpl-printer-emulator/guides/automated-label-tests/)

## Design labels and simulate faults

The designer opens any ZPL file, and changes only the commands of what you move or edit. All other elements stay as they are, also on later labels. Texts can have variables such as `{{name}}` for your application to fill in, and a CSV file with values shows whether every row fits. It also makes stored formats (`^DF`) with numbered fields (`^FN`), and shows what to send to print them. A label that recalls such a format (`^XF`) is shown filled in, and its values can be changed.

The ZPL beside it completes commands, explains their parameters and underlines mistakes. Labels can be shared as a [link](docs/api.md#links-with-a-label) that contains them.

| Label designer that works on the ZPL itself | Simulated faults |
|---|---|
| ![The label designer: elements to add, a shipping label with rulers and a selected barcode, its properties, and the ZPL with the same barcode marked beside an explanation of its command](docs/images/designer.png) | ![The web app with paper out: the roll beside the printer is empty, a label waits, and the Faults panel has the faults to simulate](docs/images/faults.png) |

## Supported ZPL II commands

### Printer commands

The emulator answers or carries out these commands, and prints nothing for them. Each one links to a video. In the web app, you can try the same examples yourself under **Examples**.

| Command | Name | What the emulator does |
|---------|------|-------------|
| [`~HS`](docs/examples/printer-commands.md#host-status) | Host Status | Returns printer status (3-string response with STX/ETX framing) |
| [`~HQES`](docs/examples/printer-commands.md#error-status) | Host Query Error Status | Returns error/warning bitmask flags; set them in the Faults panel |
| [`~HI`](docs/examples/printer-commands.md#host-identification) | Host Identification | Returns model, firmware, dots per mm and memory |
| [`~HM`](docs/examples/printer-commands.md#memory-status) | Host RAM Status | Returns installed, maximum and available memory |
| [`~HQ`](docs/examples/printer-commands.md#host-query) | Host Query | Returns a report: `~HQSN` serial number, `~HQHA` hardware address, `~HQOD` odometer, `~HQPP` Plug and Play, `~HQMA`, `~HQMI`, `~HQPH`, `~HQJT`, `~HQUI` |
| [`^HH`](docs/examples/printer-commands.md#configuration) | Configuration Return | Returns the printer's configuration |
| [`^HW`](docs/examples/printer-commands.md#directory-list) | Directory List | Returns the files on a drive, such as `^XA^HWE:*.*^XZ` |
| [`! U1 getvar`](docs/examples/printer-commands.md#get-setting) | Get a setting | Returns the value in quotes, or `"?"` if the [setting](docs/api.md#set-get-do-settings) is not supported |
| [`! U1 setvar`, `! U1 do`](docs/examples/printer-commands.md#set-setting) | Change a setting, run an action | Kept until the printer is restarted |
| [`~WC`](docs/examples/printer-commands.md#configuration-label) | Configuration Label | Returns a fixed sample configuration |
| [`~WD`](docs/examples/printer-commands.md#directory-label) | Directory Listing | Returns a fixed sample file listing |
| [`~JA`](docs/examples/printer-commands.md#cancel-all) | Cancel All | Discards the labels that are waiting |
| [`~PP`](docs/examples/printer-commands.md#pause) | Programmable Pause | Pauses the printer. Labels wait until `~PS` |
| [`~PS`](docs/examples/printer-commands.md#print-start) | Print Start | Resumes printing after pause |

### Label commands

A label is everything from `^XA` to `^XZ`, if it has something to print. Each command links to a [video](docs/examples.md):

| Group | Commands |
|---|---|
| Text | [`^A`](docs/examples/text.md#font) [`^A@`](docs/examples/text.md#font-file) [`^CF`](docs/examples/text.md#default-font) [`^CW`](docs/examples/text.md#font-letter) [`^FB`](docs/examples/text.md#field-block) [`^TB`](docs/examples/text.md#text-block) [`^FP`](docs/examples/text.md#text-direction) |
| Fields | [`^FO`](docs/examples/fields.md#field-origin) [`^FT`](docs/examples/fields.md#field-typeset) [`^FD`](docs/examples/fields.md#field-data) [`^FV`](docs/examples/fields.md#field-variable) [`^FS`](docs/examples/fields.md#field-separator) [`^FH`](docs/examples/fields.md#field-hex) [`^FR`](docs/examples/fields.md#field-reverse) [`^FW`](docs/examples/fields.md#field-orientation) [`^FC`](docs/examples/fields.md#field-clock) [`^SN`](docs/examples/fields.md#serial-number) [`^SF`](docs/examples/fields.md#serial-mask) [`^CC`](docs/examples/fields.md#prefixes) [`^CT`](docs/examples/fields.md#prefixes) [`^CD`](docs/examples/fields.md#prefixes) [`^FX`](docs/examples/fields.md#comment) |
| 1D barcodes | [`^B1`](docs/examples/barcodes-1d.md#code-11) Code 11, [`^B2`](docs/examples/barcodes-1d.md#interleaved-2-of-5) Interleaved 2 of 5, [`^B3`](docs/examples/barcodes-1d.md#code-39) Code 39, [`^B8`](docs/examples/barcodes-1d.md#ean-8) EAN-8, [`^B9`](docs/examples/barcodes-1d.md#upc-e) UPC-E, [`^BA`](docs/examples/barcodes-1d.md#code-93) Code 93, [`^BC`](docs/examples/barcodes-1d.md#code-128) Code 128, [`^BE`](docs/examples/barcodes-1d.md#ean-13) EAN-13, [`^BI`](docs/examples/barcodes-1d.md#industrial-2-of-5) Industrial 2 of 5, [`^BJ`](docs/examples/barcodes-1d.md#standard-2-of-5) Standard 2 of 5, [`^BK`](docs/examples/barcodes-1d.md#codabar) Codabar, [`^BL`](docs/examples/barcodes-1d.md#logmars) LOGMARS, [`^BM`](docs/examples/barcodes-1d.md#msi) MSI, [`^BP`](docs/examples/barcodes-1d.md#plessey) Plessey, [`^BS`](docs/examples/barcodes-1d.md#upc-extension) UPC/EAN extension, [`^BU`](docs/examples/barcodes-1d.md#upc-a) UPC-A |
| 2D and stacked barcodes | [`^B0`](docs/examples/barcodes-2d.md#aztec) [`^BO`](docs/examples/barcodes-2d.md#aztec) Aztec, [`^B4`](docs/examples/barcodes-2d.md#code-49) Code 49, [`^B7`](docs/examples/barcodes-2d.md#pdf417) PDF417, [`^BB`](docs/examples/barcodes-2d.md#codablock) Codablock, [`^BD`](docs/examples/barcodes-2d.md#maxicode) MaxiCode, [`^BF`](docs/examples/barcodes-2d.md#micro-pdf417) MicroPDF417, [`^BQ`](docs/examples/barcodes-2d.md#qr-code) QR Code, [`^BR`](docs/examples/barcodes-2d.md#gs1-databar) GS1 DataBar, [`^BT`](docs/examples/barcodes-2d.md#tlc39) TLC39, [`^BX`](docs/examples/barcodes-2d.md#data-matrix) Data Matrix |
| Postal barcodes | [`^B5`](docs/examples/barcodes-postal.md#planet) Planet, [`^BZ`](docs/examples/barcodes-postal.md#postal) POSTNET, Planet and USPS Intelligent Mail |
| Graphics | [`^GB`](docs/examples/graphics.md#box) box, [`^GC`](docs/examples/graphics.md#circle) circle, [`^GD`](docs/examples/graphics.md#diagonal) diagonal line, [`^GE`](docs/examples/graphics.md#ellipse) ellipse, [`^GF`](docs/examples/graphics.md#image) image, [`^GS`](docs/examples/graphics.md#symbol) symbol |
| Stored graphics | [`~DG`](docs/examples/stored-graphics.md#store-graphic) [`~DY`](docs/examples/stored-graphics.md#store-object) [`^XG`](docs/examples/stored-graphics.md#recall-graphic) [`^IM`](docs/examples/stored-graphics.md#move-image) [`^IL`](docs/examples/stored-graphics.md#load-image) [`^IS`](docs/examples/stored-graphics.md#save-image) |
| Stored formats and copies | [`^DF`](docs/examples/formats.md#store-format) store a format, [`^XF`](docs/examples/formats.md#recall-format) recall it, [`^FN`](docs/examples/formats.md#field-number) field for its data, [`^ID`](docs/examples/formats.md#delete-object) delete, [`^PQ`](docs/examples/formats.md#print-quantity) copies |
| Layout | [`^BY`](docs/examples/layout.md#barcode-defaults) [`^LH`](docs/examples/layout.md#label-home) [`^LS`](docs/examples/layout.md#label-shift) [`^LT`](docs/examples/layout.md#label-top) [`^LR`](docs/examples/layout.md#label-reverse) [`^MU`](docs/examples/layout.md#units) [`^PM`](docs/examples/layout.md#mirror) [`^PO`](docs/examples/layout.md#print-orientation) [`^PW`](docs/examples/layout.md#print-width) [`^LL`](docs/examples/layout.md#label-length) [`^MN`](docs/examples/layout.md#media-tracking) |

### Everything else

Settings such as `^LH`, `^PW`, `^FW` or `^BY` count for the labels after them too, as on a printer, until other ZPL or a restart. Other commands are ignored, and formats without anything to print, such as `^XA^MNW^JUS^XZ`, print nothing. Fields outside `^XA` and `^XZ` are reported as an error, so that a mistake in your ZPL does not go unnoticed.

## Limitations

- **Rendering is close to a real printer, not identical.** Text uses substitute fonts unless you store your own. The [accuracy page](https://sshaizkhan.github.io/zpl-printer-emulator/accuracy/) shows every label command beside the same label from Labelary. Labels of a real printer are not compared yet: [help if you have one](docs/printer-comparison.md). To compare your own labels with the online service [Labelary](https://labelary.com/service.html), set `LABELARY_URL=https://api.labelary.com`. Labels are then sent to it.
- **The web app and its API have no login by default.** Set a [password](docs/api.md#password) to share them on a network. Printing to the TCP port never needs one, as on a real printer.
- **Printed labels are kept in memory**, so the web app starts empty after a restart. To keep them, save them as files.
- **Replies follow Zebra's documentation**, not a specific model. Spacing can differ from your printer. Printers can also leave `~HS` unanswered while paper is out or the head is open. The [profile](docs/api.md#printer-profiles) `silent-status` does that.
- **Formats and graphics on drive `R:` are lost** when the emulator restarts, like on a printer. Those on `E:` are kept.
- **`^PQ` prints at most 1000 copies.**
- **A barcode with data that it cannot have is [left out](docs/api.md#data-that-a-barcode-cannot-have)**, and an error tells why. A real printer can print it with other data, and `^CVY` prints no reason in its place.
- **Two barcodes are drawn in another mode, which scanners read the same:** a MaxiCode (`^BD`) in the modes 5 and 6 as mode 4, and a MicroPDF417 (`^BF`) in mode 0 with 6 to 8 digits as mode 1, which is a little higher.
- **A MaxiCode in mode 2 or 3 needs a message that starts with `[)>`**, as on UPS labels. Others are left out, although a printer can print them.
- **A PDF417 is one symbol.** Of the positions in `^FM`, only the first one is used: data that is too long for one symbol is not divided over several.
- **Text has to be sent as UTF-8 with `^CI28`, or as [codes](docs/examples/fields.md#field-hex) of `^FH`.** UTF-8 without `^CI28` is printed as [other characters](docs/api.md#utf-8), as on a printer. Bytes of other encodings are not read.

## References

* [ZPL command support in Labelary](https://labelary.com/docs.html)
* [Zebra ZPL Programming Guide](https://docs.zebra.com/us/en/printers/software/zpl-pg/c-zpl-zpl-commands.html)

## Project

[Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

Based on [ZplEscPrinter](https://github.com/erikn69/ZplEscPrinter) by ErikN, itself based on [ZplPrinter](https://github.com/MrL0co/ZplPrinter) by MrL0co. Labels are rendered by [Labelize](https://github.com/GoodBoy008/labelize), and their barcodes are read by [ZXing-C++](https://github.com/zxing-cpp/zxing-cpp). Released under the [ISC licence](LICENSE), with [third-party software](licenses) under other permissive licences. Not affiliated with Zebra Technologies. Zebra and ZPL are trademarks of their owners.
