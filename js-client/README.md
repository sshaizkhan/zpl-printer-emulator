# zpl-printer-client

Test what your application prints on Zebra printers. This is the JavaScript client for [ZPL Printer Emulator](https://github.com/sshaizkhan/zpl-printer-emulator), which has to be running. It needs Node.js 18 or later and has no dependencies.

```bash
npm install --save-dev zpl-printer-client
```

## Example

It works with any test runner. This is Node's own:

```js
const { test, before, beforeEach } = require('node:test');
const assert = require('node:assert');
const { ZplPrinter } = require('zpl-printer-client');
const { printOrder } = require('./my-application');

const printer = new ZplPrinter('http://localhost:4000');

before(async () => {
  await printer.ready();
  await printer.start();
});
beforeEach(async () => {
  await printer.clearFaults();
  await printer.clear();
});

test('an order label has its number and barcode', async () => {
  await printOrder({ id: 42, host: 'localhost', port: 9100 });

  const label = await printer.waitForLabel({ barcode: '00000042' });
  assert.ok(label.texts.includes('Order 42'));
  await label.matchReference('test/labels/order.png');
});

test('the label is printed after paper is refilled', async () => {
  await printer.setFaults({ paperOut: true });
  await printOrder({ id: 43, host: 'localhost', port: 9100 });

  await printer.setFaults({ paperOut: false });
  await printer.waitForLabel({ text: 'Order 43' });
});

test('an order fails when the connection breaks', async () => {
  await printer.setFaults({ dropAfter: 20 });
  await assert.rejects(printOrder({ id: 44, host: 'localhost', port: 9100 }));
});
```

If no label arrives, the error tells why:

```text
0 of 1 matching labels after 10000 ms
Expected: barcode "00000042"
Printed:
- text "Order 42", code128 "42"
```

## Barcodes

`label.barcodes` is what the ZPL says. `matchBarcodes(expected)` reads the barcodes in the image of the label, as a scanner would, and fails unless they are exactly the expected ones, in any order:

```js
const label = await printer.waitForLabel({ text: 'Order 42' });
await label.matchBarcodes(['00000042', { type: 'qrcode', data: 'https://example.com/42' }]);
```

- Expect every barcode of the label, as often as it is there. An entry is the data, or `{ type, data }`.
- `data` has the check digits, and the application identifiers of GS1 are in parentheses.
- It also fails if a barcode of the ZPL cannot be read. Kinds that the reader does not know, such as Code 11, are only mentioned in the message.

With mode `D` of `^BC`, the printer replaces the check digit of an SSCC. So compare the number that your application saved with the one in the barcode, not with the ZPL. The error shows all three:

```text
The barcodes on the label are not the expected ones
Expected: code128 "(00)340123450000010017"
Read from the image: code128 "(00)340123450000010016"
In the ZPL: code128 "(00)340123450000010017"
```

A wait also finds labels that were printed earlier. Clear them before each test, or an old label can pass for the new one.

`label.scan()` returns [what was read and what was not](https://github.com/sshaizkhan/zpl-printer-emulator/blob/master/docs/api.md#read-the-barcodes). It reads a perfect image in software. Test the print itself with your printer and scanner.

## Check the ZPL

`check(zpl)` finds mistakes that a printer ignores, such as fields that are cut off or barcodes that a scanner cannot read. This also works without printing:

```js
assert.deepEqual(await printer.check(createOrderLabel(42)), []);
```

## Bad connections

These faults only affect the TCP port, not `print()`. `clearFaults()` clears them too:

- `setFaults({ delay: 2000 })` answers and prints 2 seconds late.
- `setFaults({ noReply: true })` prints, but never answers.
- `setFaults({ dropAfter: 500 })` resets each connection after 500 bytes. Only labels that are complete by then are printed.
- `stop()` refuses connections.

## Reference images

`matchReference(file)` saves the label as `file` the first time, so look at the image before you commit it. Later runs fail if the label looks different, and save `*.actual.png` and `*.diff.png` next to the reference. Add both patterns to `.gitignore`.

- To accept a new look, run the tests with `UPDATE_LABELS=1`.
- To allow small differences, pass `{ tolerance: 0.1 }`, a percentage of the pixels.
- When the environment variable `CI` is set, a missing reference is an error.

## Tests that run in parallel

Give each test file its own printer, so they do not see each other's labels:

```js
const printer = await ZplPrinter.create('http://localhost:4000', { width: '2', height: '1' });
const { port } = await printer.config(); // print to this TCP port
// ...
await printer.remove();
```

If the emulator runs in Docker without host networking, publish the ports of these printers too. They count up from 9100.

## Password

If the emulator has a password, pass it along. It is also an option of `ZplPrinter.create()`:

```js
const printer = new ZplPrinter('http://localhost:4000', { password: process.env.PRINTER_PASSWORD });
```

## Methods

| Method | Description |
|---|---|
| `ready({ timeout })` | Wait until the emulator answers |
| `print(zpl)` | Send ZPL over HTTP and return the printer's reply, for example to `~HS` |
| `check(zpl)` | List the [mistakes](https://github.com/sshaizkhan/zpl-printer-emulator/blob/master/docs/api.md#check-zpl) in ZPL without printing it |
| `clear()` | Remove the printed labels |
| `labels({ text, barcode })` | List the printed labels, oldest first |
| `waitForLabel({ text, barcode, timeout })` | Wait for a label and return it |
| `waitForLabels(count, { text, barcode, timeout })` | Wait for several labels |
| `setFaults(faults)`, `clearFaults()` | Simulate `paused`, `paperOut`, `headOpen`, `ribbonOut`, `headTooHot`, `motorTooHot`, `cutterFault`, `paperJam` or `rewindFault`, or a [bad connection](#bad-connections) |
| `status()` | See how many labels a fault holds |
| `config()`, `configure(settings)` | Read or change the [settings](https://github.com/sshaizkhan/zpl-printer-emulator/blob/master/docs/api.md#settings) |
| `start()`, `stop()` | Switch the TCP port on or off |
| `ZplPrinter.create(url, settings)`, `remove()` | Add and remove a printer |

A label has `texts`, `barcodes`, `fields`, `zpl`, `png`, `width`, `height`, `timestamp` and `id`, and the methods `matchBarcodes(expected)`, `scan()`, `matchReference(file, options)` and `compare(png, options)`. Failures are thrown as `ZplPrinterError`.
