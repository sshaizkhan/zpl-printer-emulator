---
order: 6
title: Automated tests for label printing
description: Write tests in JavaScript or Python that check what your application prints on a Zebra printer - the texts, the barcodes, the look, and what happens without paper.
---
Most tests of label printing compare the ZPL with a text that was correct once. They fail when a line moves, and pass when a barcode is cut off. It is better to test the label: what it says, what its barcodes contain, and how it looks.

For that, let your application print to a virtual printer, and ask the printer what it got.

## Start the printer

On your machine:

```bash
docker run -d -p 4000:4000 -p 9100:9100 ghcr.io/sshaizkhan/zpl-printer-emulator
```

On GitHub, use the [action](../test-zpl-in-github-actions/).

## In JavaScript

```bash
npm install --save-dev zpl-printer-client
```

It works with every test runner. This is the one of Node.js, and `printOrder()` is the function of your application that prints:

```js
const { test, before, beforeEach } = require('node:test');
const assert = require('node:assert');
const { ZplPrinter } = require('zpl-printer-client');
const { printOrder } = require('./print-order');

const printer = new ZplPrinter('http://localhost:4000');

before(async () => {
  await printer.ready();
  await printer.start();
});
beforeEach(async () => {
  await printer.clearFaults();
  await printer.clear();
});

test('the label has the number and the barcode of the order', async () => {
  await printOrder(42);
  const label = await printer.waitForLabel({ barcode: '00000042' });
  assert.ok(label.texts.includes('Order 42'));
});

test('the label looks as designed', async () => {
  await printOrder(42);
  const label = await printer.waitForLabel();
  await label.matchReference('test/labels/order.png');
});

test('the label is printed after paper is refilled', async () => {
  await printer.setFaults({ paperOut: true });
  await printOrder(43);
  await printer.setFaults({ paperOut: false });
  await printer.waitForLabel({ text: 'Order 43' });
});
```

## In Python

```bash
pip install zpl-printer-client pytest
```

```python
import pytest
from zpl_printer_client import ZplPrinter
from print_order import print_order


@pytest.fixture
def printer():
    printer = ZplPrinter("http://localhost:4000")
    printer.ready()
    printer.start()
    printer.clear_faults()
    printer.clear()
    return printer


def test_the_label_has_the_number_and_the_barcode_of_the_order(printer):
    print_order(42)
    label = printer.wait_for_label(barcode="00000042")
    assert "Order 42" in label.texts


def test_the_label_looks_as_designed(printer):
    print_order(42)
    printer.wait_for_label().match_reference("tests/labels/order.png")


def test_the_label_is_printed_after_paper_is_refilled(printer):
    printer.set_faults(paper_out=True)
    print_order(43)
    printer.set_faults(paper_out=False)
    printer.wait_for_label(text="Order 43")
```

## In any other language

Use the HTTP API. This waits until a label with the barcode is printed, and returns its texts and barcodes as JSON:

```bash
curl -s --fail-with-body 'http://localhost:4000/api/labels/wait?barcode=00000042'
```

There are complete projects in [Java](https://github.com/sshaizkhan/zpl-printer-emulator/tree/master/examples/java), [C#](https://github.com/sshaizkhan/zpl-printer-emulator/tree/master/examples/csharp) and [PHP](https://github.com/sshaizkhan/zpl-printer-emulator/tree/master/examples/php).

## How reference images work

The first run saves the label as an image. Look at it, and commit it. Later runs fail if the label looks different, and save an image that shows where. After a change that you want, run the tests with `UPDATE_LABELS=1`.

An update of the emulator can change how labels are rendered. Use a fixed version, such as `ghcr.io/sshaizkhan/zpl-printer-emulator:6.12.2`, to choose when that happens.

After an update, a test can fail although your label is still right. Versions 6.12.1 and 6.12.2 changed these on purpose, to match Labelary:

- the text of Code 11, Code 93 and Codabar, and the bars of UPC-A, Plessey and postal barcodes
- the digits of UPC/EAN extensions, and those below EAN-13, EAN-8 and UPC-A with `^BY1` or `^BY2`
- centred lines of `^FB`, the bitmap fonts `A` to `H`, and the symbols of `^GS`

Look at the image that shows the difference, then run the tests with `UPDATE_LABELS=1`. The [changelog](https://github.com/sshaizkhan/zpl-printer-emulator/blob/master/CHANGELOG.md) tells which labels change with a version.

## What to test

- **Long and foreign texts.** Names with 40 characters, and letters such as `ö` and `é`.
- **Data with `^` or `~`.** These start commands in ZPL. An address that contains them can break the label.
- **The last label of a job.** Three parcels need three labels, with three different barcodes.
- **A printer that is not ready:** [no paper, an open printhead or a broken connection](../simulate-paper-out/).
