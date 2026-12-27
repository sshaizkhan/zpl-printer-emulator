---
order: 2
title: Simulate paper out and other faults of a Zebra printer
description: Test how your software reacts when a Zebra printer has no paper, an open printhead or a broken connection, without touching a printer.
---
Printers run out of paper. What does your software do then? It may lose the label, print it twice, or tell the user that everything is fine. To find out with a real printer, somebody has to take out the paper. With a virtual one, it is a setting.

## Start the printer

```bash
docker run -d -p 4000:4000 -p 9100:9100 ghcr.io/sshaizkhan/zpl-printer-emulator
```

It listens on port 9100 like a Zebra printer, and shows its labels at `http://localhost:4000`. You can also try the faults in the [online demo](../../), but your own programs cannot print to that.

## Take out the paper

Open the **Faults** panel in the web page and select **Paper Out**, or do it from a script:

```bash
curl -X POST localhost:4000/api/config -H 'Content-Type: application/json' -d '{"zplPaperOut":true}'
```

Now send a label. The printer accepts it, as a real one does, but does not print it:

```bash
echo '^XA^FO50,50^A0N,60,60^FDOrder 42^FS^XZ' | nc -w 1 localhost 9100
```

Ask the printer how it is with `~HS`:

```bash
echo '~HS' | nc -w 1 localhost 9100
```

```text
030,1,0,1218,001,0,0,0,000,0,0,0
001,0,0,0,1,2,0,0,00000000,1,000
0000,0
```

The `1` after `030` means that the paper is out, and `001` that one label is waiting. [The reply to ~HS](../host-status-reply/) explains the other values.

Put the paper back, and the label is printed:

```bash
curl -X POST localhost:4000/api/config -H 'Content-Type: application/json' -d '{"zplPaperOut":false}'
```

## Which faults there are

| Fault | Setting | Seen in `~HS` |
|---|---|---|
| Paper out | `zplPaperOut` | Line 1, value 2 |
| Paused | `zplPrinterPaused` | Line 1, value 3 |
| Printhead too hot | `zplHeadTooHot` | Line 1, value 12 |
| Printhead open | `zplHeadOpen` | Line 2, value 3 |
| Ribbon out | `zplRibbonOut` | Line 2, value 4 |
| Paper jam | `zplPaperJam` | No |
| Cutter fault | `zplCutterFault` | No |

All of them hold the labels until they are cleared. `~HQES` reports errors and warnings in another way, and has [settings of its own](https://github.com/sshaizkhan/zpl-printer-emulator/blob/master/docs/api.md#settings).

## Break the connection

The network fails more often than the printer. These settings only affect port 9100:

| Setting | What happens |
|---|---|
| `"tcpDelay": 2000` | Answers and prints 2 seconds late |
| `"tcpNoReply": true` | Prints, but never answers |
| `"tcpDropAfter": 500` | Resets each connection after 500 bytes |

To refuse connections, as if the printer were off, switch its port off:

```bash
curl -X POST localhost:4000/api/tcp/stop
```

## In an automated test

With the [JavaScript client](https://www.npmjs.com/package/zpl-printer-client), a test for paper out has a few lines:

```js
test('the label is printed after paper is refilled', async () => {
  await printer.setFaults({ paperOut: true });
  await printOrder(42);
  await printer.setFaults({ paperOut: false });
  await printer.waitForLabel({ text: 'Order 42' });
});
```

[Automated tests for label printing](../automated-label-tests/) shows a complete one, and the same in Python.

## What to check

- Does the user learn that the paper is out, and which printer it is?
- Is the label printed once after the paper is back, or a second time because the software sent it again?
- Does the software stop waiting at some point if the printer never answers?
- What happens to a label if the connection breaks in the middle of it?
