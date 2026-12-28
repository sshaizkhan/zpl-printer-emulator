# Pallet dispatch in Go

A small warehouse system between an ERP and a label printer. The ERP releases a shipment, each pallet gets an SSCC, and a print service prints its label. No label is printed twice when the ERP repeats the shipment or the paper runs out. When the connection breaks while a label is sent, a person decides whether to print it again.

The jobs are in a SQLite database. Its [driver](https://pkg.go.dev/modernc.org/sqlite) is the only dependency, and needs no C compiler. The layout is that of the [Java example](../java).

| File | Content |
|---|---|
| [`order.json`](order.json) | A shipment with three pallets, as the ERP sends it |
| [`schema.sql`](schema.sql) | The tables for shipments, SSCC numbers and jobs |
| [`warehouse.go`](warehouse.go) | Releases a shipment in one transaction, and keeps the status of each job |
| [`service.go`](service.go) | The print service: what is sent, sent again, or left to a person |
| [`printer.go`](printer.go) | Sends a label, and asks with `~HS` what has become of it |
| [`label.go`](label.go) | Makes the SSCC, and fills in the layout |
| [`main.go`](main.go) | The HTTP service |
| [`emulator_test.go`](emulator_test.go) | The calls of the HTTP API that the tests need, to copy into your project |
| [`warehouse_test.go`](warehouse_test.go) | Tests with a virtual printer |
| [`.github/workflows/labels.yaml`](.github/workflows/labels.yaml) | Runs the tests on GitHub |

## Try it

You need Go 1.26 or later. [Start the emulator](../../README.md#quick-start) and switch its printer on with the power button. Then start the warehouse in this folder:

```bash
go run .
```

Release the shipment, as the ERP would. The answer lists the jobs with their SSCCs:

```bash
curl localhost:3000/shipments -d @order.json
```

Send it again: the answer has the same jobs, and nothing is printed. Change the shipment number, simulate paper out in the Faults panel, and release that one. This shows where each job is:

```bash
curl localhost:3000/jobs
```

```json
[
  { "id": "SHP-1002-1", "sscc": "340123450000050043", "status": "accepted", "reason": "no paper", "attempts": 1 },
  { "id": "SHP-1002-2", "sscc": "340123450000050050", "status": "new", "reason": "", "attempts": 0 }
]
```

## The shipment

| Field | Meaning |
|---|---|
| `shipment` | The number of the shipment: up to 30 letters, digits and `-`. The ERP sends the same one when it repeats itself |
| `pallets` | One entry for each pallet, in the order of printing |
| `gtin` | The product number with 14 digits, of which the last one is the check digit |
| `product`, `batch` | The name, and up to 20 characters that fit in the barcode |
| `bestBefore` | Such as `2028-05-31` |
| `cases` | How many cases are on the pallet |

The answer is 201 for a new shipment, 200 for one that was released before, 409 if that one had other pallets, and 400 if something is wrong with it. Then nothing is saved, and no SSCC is used up.

## The status of a job

The ID of a job is the shipment number and the number of the pallet, such as `SHP-1001-2`.

| Status | What is known | What happens next |
|---|---|---|
| `new` | The printer has nothing of the label. `reason` tells if it could not be reached | The service sends it, again and again if necessary |
| `sending` | The service is sending it | If the service stops now, the job is `uncertain` after its next start |
| `accepted` | The printer has the label, but has not printed it. `reason` tells why, such as `no paper` | The printer prints it by itself. The service only asks, and keeps the other jobs until then |
| `printed` | The printer has nothing left to print | Nothing |
| `uncertain` | The label was sent, or part of it, and no reply came | A person looks at the pallet |

**Why `uncertain` is not tried again:** when only the reply is lost, the label is printed. When the end of the label is lost, it is not. The service sees the same error both times, and a test shows both. Sending it again could put the SSCC on two pallets, so a person decides:

```bash
curl -X POST localhost:3000/jobs/SHP-1001-2/printed
```

```bash
curl -X POST localhost:3000/jobs/SHP-1001-2/reprint
```

## Run the tests

The emulator must be running. Each test adds a printer of its own, and talks to the emulator over its [HTTP API](../../docs/api.md):

```bash
go test .
```

If the emulator has another address, set `EMULATOR_URL`. A failed test also shows the jobs and what the printer holds.

The tests decide when the service does its next step, so a fault is always set between the same two labels, and nothing depends on time.

They compare the SSCC of each job with the one in the ZPL of the label, not with one that is read from the bars. The check of the emulator makes sure that a scanner can read the barcodes, and the first label is compared with the reference image of the Java example. The barcodes in that image are read by one of the [fixtures](../../fixtures/README.md).

## Use it with your own systems

- **ERP:** call `Release` from what receives your messages, such as a queue, an IDoc or a table. Confirm the message only after it returns. Use a number that stays the same when the message is repeated, not the ID of the message.
- **Warehouse system:** if it already has pallet numbers, take them from there instead of `createSSCC`, and keep them unique in the table. Use your own GS1 company prefix.
- **Database:** the statements need little change for others. Two releases of one shipment at the same time must not both succeed: here they wait for each other, and elsewhere the primary key of `shipments` refuses the second one.
- **Layout:** copy `pallet-label.zpl` and its reference image from the Java example, and change `layoutFile` and the path in the test.

What it does not cover:

- **One service for each printer**, and no other program that prints on it. The labels of others keep a job `accepted`.
- **A printer that is switched off and on between two questions** loses the label that it holds, and then looks as if it had printed it. If that can happen, also compare the counter `odometer.total_label_count` before and after.
- **Some printers do not answer `~HS` without paper.** Then the label that was sent is `uncertain`, and the others stay `new`.
- **`printed` is not `applied`.** Only a scan of the pallet proves that the label is on the right one.
- **No login.** The service listens only on this computer. Put your own access control in front of it before you change that.
