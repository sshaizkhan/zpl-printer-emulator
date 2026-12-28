# zpl-printer-client

Test what your application prints on Zebra printers. This is the Python client for [ZPL Printer Emulator](https://github.com/sshaizkhan/zpl-printer-emulator), which has to be running. It needs Python 3.9 or later and has no dependencies.

```bash
pip install zpl-printer-client
```

Or directly from GitHub:

```bash
pip install "git+https://github.com/sshaizkhan/zpl-printer-emulator#subdirectory=python-client"
```

## Example

It works with any test runner. This is [pytest](https://pytest.org):

```python
import pytest
from zpl_printer_client import ZplPrinter
from my_application import print_order


@pytest.fixture(scope="session")
def shared_printer():
    ZplPrinter("http://localhost:4000").ready()  # waits until the emulator has started
    with ZplPrinter.create("http://localhost:4000", width=4, height=6) as printer:
        yield printer


@pytest.fixture
def printer(shared_printer):
    shared_printer.clear_faults()
    shared_printer.clear()
    return shared_printer


def test_an_order_label_has_its_number_and_barcode(printer):
    print_order(42, host="localhost", port=printer.port)

    label = printer.wait_for_label(barcode="00000042")
    assert "Order 42" in label.texts
    label.match_reference("tests/labels/order.png")


def test_the_label_is_printed_after_paper_is_refilled(printer):
    printer.set_faults(paper_out=True)
    print_order(43, host="localhost", port=printer.port)

    printer.set_faults(paper_out=False)
    printer.wait_for_label(text="Order 43")


def test_an_order_fails_when_the_connection_breaks(printer):
    printer.set_faults(drop_after=20)
    with pytest.raises(ConnectionError):
        print_order(44, host="localhost", port=printer.port)
```

If no label arrives, the error tells why:

```text
0 of 1 matching labels after 10000 ms
Expected: barcode '00000042'
Printed:
- text 'Order 42', code128 '42'
```

`ZplPrinter.create()` adds a printer with its own TCP port and labels, so tests that run in parallel do not see each other's labels. It is removed at the end of the `with` statement. If the emulator runs in Docker without host networking, publish the ports of these printers too. They count up from 9100. To use the first printer of the emulator instead, write `ZplPrinter("http://localhost:4000")`.

## Barcodes

`label.barcodes` is what the ZPL says. `match_barcodes(expected)` reads the barcodes in the image of the label, as a scanner would, and fails unless they are exactly the expected ones, in any order:

```python
label = printer.wait_for_label(text="Order 42")
label.match_barcodes(["00000042", ("qrcode", "https://example.com/42")])
```

- Expect every barcode of the label, as often as it is there. An entry is the data, or `(type, data)`.
- `data` has the check digits, and the application identifiers of GS1 are in parentheses.
- It also fails if a barcode of the ZPL cannot be read. Kinds that the reader does not know, such as Code 11, are only mentioned in the message.

With mode `D` of `^BC`, the printer replaces the check digit of an SSCC. So compare the number that your application saved with the one in the barcode, not with the ZPL. The error shows all three:

```text
The barcodes on the label are not the expected ones
Expected: code128 '(00)340123450000010017'
Read from the image: code128 '(00)340123450000010016'
In the ZPL: code128 '(00)340123450000010017'
```

A wait also finds labels that were printed earlier. Clear them before each test, or an old label can pass for the new one.

`label.scan()` returns [what was read and what was not](https://github.com/sshaizkhan/zpl-printer-emulator/blob/master/docs/api.md#read-the-barcodes). It reads a perfect image in software. Test the print itself with your printer and scanner.

## Check the ZPL

`check(zpl)` finds mistakes that a printer ignores, such as fields that are cut off or barcodes that a scanner cannot read. This also works without printing:

```python
assert printer.check(create_order_label(42)) == []
```

## Bad connections

These faults only affect the TCP port, not `print()`. `clear_faults()` clears them too:

- `set_faults(delay=2)` answers and prints 2 seconds late.
- `set_faults(no_reply=True)` prints, but never answers.
- `set_faults(drop_after=500)` resets each connection after 500 bytes. Only labels that are complete by then are printed.
- `stop()` refuses connections.

## Reference images

`match_reference(file)` saves the label as `file` the first time, so look at the image before you commit it. Later runs fail if the label looks different, and save `*.actual.png` and `*.diff.png` next to the reference. Add both patterns to `.gitignore`.

- To accept a new look, run the tests with `UPDATE_LABELS=1`.
- To allow small differences, pass `tolerance=0.1`, a percentage of the pixels.
- When the environment variable `CI` is set, a missing reference is an error.

## Password

If the emulator has a password, pass it along, also to `ZplPrinter.create()`:

```python
printer = ZplPrinter("http://localhost:4000", password=os.environ["PRINTER_PASSWORD"])
```

## Methods

Every time is in seconds.

| Method | Description |
|---|---|
| `ready(timeout=30)` | Wait until the emulator answers |
| `print(zpl)` | Send ZPL over HTTP and return the printer's reply, for example to `~HS` |
| `check(zpl)` | List the [mistakes](https://github.com/sshaizkhan/zpl-printer-emulator/blob/master/docs/api.md#check-zpl) in ZPL without printing it |
| `clear()` | Remove the printed labels |
| `labels(text=..., barcode=...)` | List the printed labels, oldest first |
| `wait_for_label(text=..., barcode=..., timeout=10)` | Wait for a label and return it |
| `wait_for_labels(count, text=..., barcode=..., timeout=10)` | Wait for several labels |
| `set_faults(...)`, `clear_faults()` | Simulate `paused`, `paper_out`, `head_open`, `ribbon_out`, `head_too_hot`, `motor_too_hot`, `cutter_fault`, `paper_jam` or `rewind_fault`, or a [bad connection](#bad-connections) |
| `status()` | See how many labels a fault holds |
| `port` | The TCP port to print to |
| `config()`, `configure(...)` | Read or change the [settings](https://github.com/sshaizkhan/zpl-printer-emulator/blob/master/docs/api.md#settings), such as `width=2` |
| `start()`, `stop()` | Switch the TCP port on or off |
| `ZplPrinter.create(url, ...)`, `remove()` | Add and remove a printer |

A label has `texts`, `barcodes`, `fields`, `zpl`, `png`, `width`, `height`, `timestamp` and `id`, and the methods `match_barcodes(expected)`, `scan()`, `match_reference(file)` and `compare(png)`. Failures are raised as `ZplPrinterError`.
