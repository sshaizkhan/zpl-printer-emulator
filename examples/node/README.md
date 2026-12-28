# Webshop shipping labels in Node.js

A small service that prints a shipping label for each parcel of an order. It has no dependencies.

<img src="test/labels/shipping-label.png" width="320" alt="Shipping label with sender, recipient, weight, QR code and SSCC barcode">

| File | Content |
|---|---|
| [`labels/shipping-label.zpl`](labels/shipping-label.zpl) | The layout, with placeholders such as `{{recipient.name}}` |
| [`src/label.js`](src/label.js) | Fills in the layout, and makes the SSCC code of a parcel |
| [`src/printer.js`](src/printer.js) | Asks the printer with `~HS` whether it is ready, and prints |
| [`src/shop.js`](src/shop.js) | The HTTP service |
| [`test/shipping.test.js`](test/shipping.test.js) | Tests with a virtual printer |
| [`.github/workflows/labels.yaml`](.github/workflows/labels.yaml) | Checks the layout and runs the tests on GitHub |
| [`.gitlab-ci.yml`](.gitlab-ci.yml) | The same on GitLab |

## Try it

[Start the emulator](../../README.md#quick-start) and switch its printer on with the power button. Then start the service in this folder:

```bash
npm start
```

Ship an order with two parcels, and watch the labels come out:

```bash
curl localhost:3000/shipments -d '{"order":"BK-10482","recipient":{"name":"Zoë Lindström","street":"Kungsgatan 44","city":"411 15 Göteborg","country":"SWEDEN"},"weights":[2.4,11]}'
```

Simulate paper out in the Faults panel and ship again: the service answers that the printer is not ready.

## Run the tests

The emulator must be running. Install its JavaScript client once:

```bash
npm install --no-save ../../js-client
```

```bash
npm test
```

After you change the layout, look at the new label and accept it with `UPDATE_LABELS=1 npm test`.

If you copy this folder, use the path of your copy of the emulator's `js-client`. The workflow works as it is.
