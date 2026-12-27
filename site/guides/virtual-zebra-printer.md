---
order: 3
title: Test ZPL without a Zebra printer
description: Set up a free virtual Zebra printer on Windows, macOS, Linux or Docker. It listens on port 9100, shows each label on the screen and answers commands.
---
To develop software that prints labels, you do not need a printer on your desk. A virtual one accepts the same data on the same port, and shows the label on the screen.

An online ZPL viewer also shows a label, if you paste the ZPL. A virtual printer tests the way there too: the connection, the replies to commands such as `~HS`, stored formats, and what happens without paper.

## 1. Start it

**In the browser:** the [online demo](../../) is the quickest way to look at a label. Your own programs cannot print to it.

**With Docker:**

```bash
docker run -d -p 4000:4000 -p 9100:9100 ghcr.io/sshaizkhan/zpl-printer-emulator
```

Then open `http://localhost:4000`.

**As an application:** download it for Windows, macOS or Linux from the [latest release](https://github.com/sshaizkhan/zpl-printer-emulator/releases/latest).

## 2. Print a label

```zpl
^XA
^FO50,50^A0N,60^FDOrder 42^FS
^FO50,150^BY3^BCN,120^FD00000042^FS
^XZ
```

Save it as `label.zpl` and send it to port 9100. On macOS and Linux:

```bash
nc -w 1 localhost 9100 < label.zpl
```

In PowerShell on Windows:

```powershell
$client = [System.Net.Sockets.TcpClient]::new('localhost', 9100)
$data = [System.IO.File]::ReadAllBytes("$PWD\label.zpl")
$client.GetStream().Write($data, 0, $data.Length)
$client.Close()
```

From Python:

```python
import socket

with socket.create_connection(("localhost", 9100)) as printer, open("label.zpl", "rb") as file:
    printer.sendall(file.read())
```

From Node.js:

```js
const fs = require('node:fs');
const net = require('node:net');

const printer = net.connect(9100, 'localhost', () => printer.end(fs.readFileSync('label.zpl')));
```

## 3. Point your application to it

Enter the address of your computer as the printer, with port 9100. Nothing else changes. If your application prints through a Windows driver, add a printer with a *Standard TCP/IP port* to this address in Windows, and choose the driver of your Zebra model.

Set the size and the density of the labels in the emulator. A label for 203 dpi (8 dots per mm) looks too small at 300 dpi (12 dots per mm).

## 4. Look for mistakes

The emulator lists what a printer ignores silently: unknown commands, wrong parameters, fields that do not fit on the label, and barcodes that a scanner cannot read or that are left out because their data is too long. In the web page they are underlined while you type. From a script:

```bash
curl -s localhost:4000/api/check -H 'Content-Type: text/plain' --data-binary @label.zpl
```

## What it does not replace

Before you print thousands of labels, print some on the real printer. A virtual one cannot tell you whether the darkness, the speed and the ribbon suit your material, or whether your scanner reads the result.

The labels are also not identical to those of a printer in every dot. Mainly the letters differ, because the built-in fonts are replaced by similar ones. Leave a few dots of room around a text that only just fits. See [what looks different](../zpl-to-png/#does-it-look-like-the-printed-label) and the [comparison of every command](../../accuracy/).
