# ZPL Printer Emulator

**Test Zebra label printing without a printer.** It listens on port 9100 like a networked Zebra printer, shows every label you send, and answers status queries, including simulated faults such as paper out.

[![Build](https://github.com/sshaizkhan/zpl-printer-emulator/actions/workflows/build.yaml/badge.svg?branch=master)](https://github.com/sshaizkhan/zpl-printer-emulator/actions/workflows/build.yaml)
[![Release](https://img.shields.io/github/v/release/sshaizkhan/zpl-printer-emulator)](https://github.com/sshaizkhan/zpl-printer-emulator/releases/latest)
[![License: ISC](https://img.shields.io/badge/license-ISC-blue)](LICENSE)

![Web interface showing four printed labels](docs/images/web-labels.png)

## Features

- **Works offline**: labels are rendered on your machine and never leave it
- **Several printers at once**, each with its own port, label size, density and history
- **Realistic faults**: with paper out, the head open or the printer paused, labels wait and print once the fault is cleared
- **HTTP API** to configure printers, print, and read back labels
- **Label designer** with drag and drop and ZPL export
- **Save labels** as PNG, PDF or raw ZPL
- **Web app, desktop app** for Windows, macOS and Linux, **or headless** in Docker

## Quick start

With Docker:

```bash
git clone https://github.com/sshaizkhan/zpl-printer-emulator.git
```

```bash
docker build -t zpl-printer-web zpl-printer-emulator
```

```bash
docker run -d -p 4000:4000 -p 9100:9100 zpl-printer-web
```

Switch the printer on, using the power button at `http://localhost:4000` or the API:

```bash
curl -X POST localhost:4000/api/tcp/start
```

Send a label. It appears in the browser:

```bash
echo '^XA^FO50,50^A0N,60,60^FDHello^FS^XZ' | nc -w 1 localhost 9100
```

See [Docker](docs/docker.md) for Compose, headless mode and all options. To run without Docker, see [Contributing](CONTRIBUTING.md).

## Use it in tests

In JavaScript, use the [client](js-client/README.md). It waits for labels, reads their texts and barcodes, and compares them with reference images:

```js
await printOrder(42);
const label = await printer.waitForLabel({ barcode: '00000042' });
await label.matchReference('test/labels/order.png');
```

In any other language, use the HTTP API. Point your application at the emulator and clear the labels of earlier tests:

```bash
curl -X DELETE localhost:4000/api/labels
```

After your application has printed, wait until a label with the expected text or barcode arrives. It fails after 10 seconds and tells why, for example that the paper is out:

```bash
curl -s --fail-with-body 'localhost:4000/api/labels/wait?barcode=12345678'
```

Each label lists its texts and barcodes:

```bash
curl -s localhost:4000/api/labels | jq '.[0].fields'
```

Save a label as a reference image, and compare later labels with it:

```bash
curl -s localhost:4000/api/labels/latest/image.png -o reference.png
```

```bash
curl -s localhost:4000/api/labels/latest/compare -H 'Content-Type: image/png' --data-binary @reference.png | jq .match
```

Simulate a fault and check that your application reacts to it:

```bash
curl -X POST localhost:4000/api/config -H 'Content-Type: application/json' -d '{"zplPaperOut":true}'
```

`~HS` now reports paper out, and new labels wait. Check how many, then clear the fault to print them:

```bash
curl -s localhost:4000/api/status
```

```bash
curl -X POST localhost:4000/api/config -H 'Content-Type: application/json' -d '{"zplPaperOut":false}'
```

The [API reference](docs/api.md) lists every endpoint, setting and fault.

## Desktop app

Download it from the [latest release](https://github.com/sshaizkhan/zpl-printer-emulator/releases/latest).

### Windows
- Download `zpl-printer-*-setup.exe` from releases
- Run the installer

### Linux
```bash
# Debian/Ubuntu
sudo dpkg -i zpl-printer_*_amd64.deb

# RedHat/CentOS
sudo rpm -i zpl-printer-*.x86_64.rpm
```

### macOS
```bash
# Unzip the file
unzip ZPL.Printer-darwin-*.zip
# Move to Applications
mv "ZPL Printer.app" /Applications/
```

## Printer commands

The emulator handles these commands like a printer. Everything else is rendered as a label.

| Command | Name | Description |
|---------|------|-------------|
| `~HS` | Host Status | Returns printer status (3-string response with STX/ETX framing) |
| `~HQES` | Host Query Error Status | Returns error/warning bitmask flags; set them on the Errors page |
| `~HI` | Host Identification | Returns model, firmware, dots per mm and memory |
| `~HM` | Host RAM Status | Returns installed, maximum and available memory |
| `~HQ` | Host Query | Returns a report: `~HQSN` serial number, `~HQHA` hardware address, `~HQOD` odometer, `~HQPP` Plug and Play, `~HQMA`, `~HQMI`, `~HQPH`, `~HQJT`, `~HQUI` |
| `^HH` | Configuration Return | Returns the printer's configuration |
| `^HW` | Directory List | Returns the files on a drive, such as `^XA^HWE:*.*^XZ` |
| `! U1 getvar` | Get a setting | Returns the value in quotes, or `"?"` if the [setting](docs/api.md#set-get-do-settings) is not supported |
| `! U1 setvar`, `! U1 do` | Change a setting, run an action | Kept until the printer is restarted |
| `~WC` | Configuration Label | Returns a fixed sample configuration |
| `~WD` | Directory Listing | Returns a fixed sample file listing |
| `~JA` | Cancel All | Discards the labels that are waiting |
| `~PP` | Programmable Pause | Pauses the printer. Labels wait until `~PS` |
| `~PS` | Print Start | Resumes printing after pause |

## Limitations

- **Rendering is close to a real printer, not identical.** Text uses substitute fonts, and MSI barcodes ignore the bar ratio set with `^BY`. To compare with the online service [Labelary](https://labelary.com/service.html), set `LABELARY_URL=https://api.labelary.com`. Labels are then sent to it.
- **The web API has no login.** Keep it on a trusted network.
- **Waiting labels are kept in memory**, so restarting the emulator loses them.
- **Replies follow Zebra's documentation**, not a specific model. Spacing can differ from your printer. Printers can also leave `~HS` unanswered while paper is out or the head is open; the emulator always answers.
- **Templates are not stored.** A format saved with `^DF` cannot be recalled by a later job with `^XF`.

## References

* [ZPL command support in Labelary](https://labelary.com/docs.html)
* [Zebra ZPL Programming Guide](https://docs.zebra.com/us/en/printers/software/zpl-pg/c-zpl-zpl-commands.html)

## Project

[Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

Based on [ZplEscPrinter](https://github.com/erikn69/ZplEscPrinter) by ErikN, itself based on [ZplPrinter](https://github.com/MrL0co/ZplPrinter) by MrL0co. Labels are rendered by [Labelize](https://github.com/GoodBoy008/labelize) ([licences](licenses/labelize)). Released under the [ISC licence](LICENSE). Not affiliated with Zebra Technologies.
