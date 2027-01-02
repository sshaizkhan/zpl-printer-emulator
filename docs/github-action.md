# GitHub Action

Check the ZPL files of a project in every pull request, and give its tests a printer. It works on Linux, Windows and macOS runners, and sends no labels anywhere.

```yaml
- uses: actions/checkout@v7

- id: printer
  uses: sshaizkhan/zpl-printer-emulator@v6
  with:
    files: labels/**/*.zpl

- run: npm test # can print to localhost:9100
```

## Check files

Each problem is shown at its line in the pull request, and all of them on the page of the run:

```text
Error: labels/order.zpl, line 2, ^F0: There is no command ^F0, only ^FO with the letter O
Warning: labels/order.zpl, line 5, ^GB: It does not fit on the label. Cut off: 88 dots at the right
```

[Check ZPL](api.md#check-zpl) lists what is checked. A template with placeholders of your own, such as `{{name}}`, can be checked too, but not whether the final text fits. Check that in a test. What was not checked, such as a barcode with a placeholder, is listed in the log and on the page of the run. It does not fail the job.

An empty file gets a warning.

Each file is checked by itself. A label that recalls a format from another file (`^XF`) gets a warning.

By default, a barcode that a scanner cannot read is a warning, and does not fail the job. See [Fail when a barcode cannot be read](#fail-when-a-barcode-cannot-be-read).

## Print from tests

After this step a printer listens on port 9100, and its [HTTP API](api.md) on port 4000, until the job ends. Tests can wait for labels, read their texts and barcodes, compare them with reference images, and simulate faults.

The printer has the size of the inputs, and otherwise the defaults. Variables of the workflow, such as `MODEL`, do not change it: use the [HTTP API](api.md#settings) for that.

If an application cannot connect to `localhost`, use `127.0.0.1`. The printer has no IPv6 address, and Node.js 18, for example, may try only that.

In JavaScript, use the [client](../js-client/README.md). The action has a copy of it:

```yaml
- run: npm install --no-save "${{ steps.printer.outputs.js-client }}"
```

The [Python client](../python-client/README.md) is there too:

```yaml
- run: pip install "${{ steps.printer.outputs.python-client }}"
```

And the [Java client](../java-client/README.md):

```yaml
- run: mvn -B install -DskipTests -f "${{ steps.printer.outputs.java-client }}"
```

And the [.NET client](../dotnet-client/README.md):

```yaml
- run: dotnet add test reference "${{ steps.printer.outputs.dotnet-client }}/src"
```

Attach the printed labels to the run as images:

```yaml
- if: always()
  uses: actions/upload-artifact@v7
  with:
    name: labels
    path: ${{ steps.printer.outputs.labels }}
```

## Fail when a barcode cannot be read

Do both of these: `fail-on: warning` checks the files, and a test reads the barcodes of the labels that your application prints with real data.

```yaml
- id: printer
  uses: sshaizkhan/zpl-printer-emulator@v6
  with:
    files: labels/**/*.zpl
    fail-on: warning

- run: npm install --no-save "${{ steps.printer.outputs.js-client }}"
- run: npm test
```

```js
const label = await printer.waitForLabel({ text: 'Order 42' });
await label.matchBarcodes([`(00)${order.sscc}`]);
```

The files alone are not enough: barcodes with placeholders are not read, and a readable barcode can hold the wrong number. Without an application that prints, a step can do the same with the [HTTP API](api.md#read-the-barcodes) and `jq`:

```yaml
- name: The barcode on the label can be read
  run: |
    curl -sS --fail-with-body localhost:4000/api/print -H 'Content-Type: text/plain' --data-binary @labels/order.zpl
    curl -sS --fail-with-body localhost:4000/api/labels/latest/scan -o scan.json
    jq -e '[.barcodes[].data] == ["00000042"] and .unread == []' scan.json
```

This is a check in software. It does not replace a test with your printer and your scanner.

## Inputs

| Input | Default | Meaning |
|---|---|---|
| `files` | | ZPL files to check, one pattern per line. `*`, `**`, `?` and `{a,b}` work. A link counts like the file or folder that it leads to. It fails when a pattern matches no file |
| `fail-on` | `error` | What fails the step: `error`, `warning` (errors too) or `never` |
| `width`, `height` | `4`, `6` | Size of the labels, for the check and the printer, at most 15 x 39 inches |
| `unit` | `in` | Unit of the size: `in`, `cm` or `mm` |
| `density` | `8` | Dots per mm: `6` (152 dpi), `8` (203 dpi), `12` (300 dpi) or `24` (600 dpi) |
| `start` | `true` | `false` only checks the files |
| `port` | `9100` | TCP port of the printer |
| `api-port` | `4000` | Port of the HTTP API and the web page |

For files with different label sizes, use the action once for each size, with `start: false` for all but one.

## Outputs

| Output | Meaning |
|---|---|
| `errors`, `warnings` | How many were found, if `files` is set |
| `url` | Address of the HTTP API, such as `http://localhost:4000` |
| `labels` | Folder in which each printed label is saved as a PNG file |
| `js-client`, `python-client`, `java-client`, `dotnet-client` | Folders of the JavaScript, the Python, the Java and the .NET client |
| `pid` | Process ID of the emulator, to stop it earlier |

`v6` is always the latest version 6. An update can change how labels are rendered, so use a complete version such as `v6.14.0` if your tests compare images. See [Choose when to update](versions.md).

## Example projects

These are small but complete applications. Copy one to start. Their workflows use `@v6`; [set a complete version](versions.md) in yours, because the tests compare images.

| | |
|---|---|
| **[Webshop in Node.js](../examples/node)**<br>Prints a 4 x 6 inch shipping label for each parcel of an order, with an SSCC barcode and a QR code. Its tests cover long and foreign addresses, text that contains ZPL commands, and a printer without paper. | <img src="../examples/node/test/labels/shipping-label.png" width="220" alt="Shipping label with sender, recipient, weight, QR code and SSCC barcode"> |
| **[Shelf labels in Python](../examples/python)**<br>Prints 50 x 30 mm price labels at 300 dpi from a price list, with layouts stored in the printer. The application only uses Python's own modules, and its tests the Python client. | <img src="../examples/python/test/labels/shelf-label.png" width="220" alt="Price label for an oat drink"><br><br><img src="../examples/python/test/labels/sale-label.png" width="220" alt="Sale label with the old and the new price"> |
| **[Pallet labels in Java](../examples/java)**<br>Prints 4 x 6 inch pallet labels with three GS1-128 barcodes. Its tests use the Java client, read what the barcodes hold, and cover wrong product numbers and a printer that is not ready. | <img src="../examples/java/src/test/labels/pallet-label.png" width="220" alt="Pallet label with product, batch, best before date and three GS1-128 barcodes"> |
| **[Laboratory sample labels in C#](../examples/csharp)**<br>Prints 50 x 25 mm labels at 300 dpi with a Data Matrix code, and waits until the printer reports that all are out. Its tests use the .NET client, and cover paper that runs out and a connection that breaks. | <img src="../examples/csharp/test/labels/sample-label.png" width="220" alt="Sample label with a Data Matrix code, the patient and the test"> |
| **[Food labels in PHP](../examples/php)**<br>Prints 60 x 40 mm labels with ingredients, allergens and a use-by date. Its tests check every product of the menu for texts that do not fit. | <img src="../examples/php/test/labels/food-label.png" width="220" alt="Food label with ingredients, allergens, use-by date and price"> |
| **[Pallet dispatch in Go](../examples/go)**<br>Takes shipments of an ERP, gives each pallet an SSCC, and prints its label. Its tests cover a shipment that is sent twice, paper that runs out and a reply that is lost, without a label too many. The jobs are in a SQLite database. The layout is that of the Java example. | <img src="../examples/java/src/test/labels/pallet-label.png" width="220" alt="Pallet label with product, batch, best before date and three GS1-128 barcodes"> |
