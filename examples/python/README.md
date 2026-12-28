# Shelf labels in Python

Prints price labels for a supermarket shelf from a price list. It only needs Python 3.9 or later, and its tests the [Python client](../../python-client/README.md) of the emulator.

<img src="test/labels/shelf-label.png" width="300" alt="Price label for an oat drink"> <img src="test/labels/sale-label.png" width="300" alt="Sale label with the old and the new price">

| File | Content |
|---|---|
| [`labels/`](labels) | Two layouts, which are stored in the printer with `^DF` |
| [`products.csv`](products.csv) | The price list |
| [`shelf_labels.py`](shelf_labels.py) | Checks the barcodes, and fills in a layout for each product with `^XF` and `^FN` |
| [`test/test_shelf_labels.py`](test/test_shelf_labels.py) | Tests with a virtual printer |
| [`test/pytest_shelf_labels.py`](test/pytest_shelf_labels.py) | Some of them with [pytest](../../python-client/README.md#pytest) |
| [`.github/workflows/labels.yaml`](.github/workflows/labels.yaml) | Checks the layouts, runs the tests and attaches the labels on GitHub |

## Try it

[Start the emulator](../../README.md#quick-start), set 50 x 30 mm and 12 dots per mm in its settings, and switch it on with the power button. Then print in this folder:

```bash
python shelf_labels.py products.csv
```

## Run the tests

Install the client once. If you copy this folder, use the path of your copy of the emulator's `python-client`:

```bash
pip install ../../python-client
```

The emulator must be running. The tests add a printer of their own:

```bash
python -m unittest discover -s test
```

Or with pytest, which adds a printer for each test:

```bash
pip install "../../python-client[pytest]"
```

```bash
python -m pytest test/pytest_shelf_labels.py
```

After you change a layout, look at the new labels and accept them:

```bash
UPDATE_LABELS=1 python -m unittest discover -s test
```
