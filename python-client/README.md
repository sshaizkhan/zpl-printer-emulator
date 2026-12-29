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

It works with any test runner. For [pytest](https://pytest.org) there is a [fixture](#pytest), `pip install "zpl-printer-client[pytest]"`:

```python
import pytest
from my_application import print_order


def test_an_order_label_has_its_number_and_barcode(zpl_printer):
    print_order(42, host=zpl_printer.host, port=zpl_printer.port)

    label = zpl_printer.wait_for_label(barcode="00000042")
    assert "Order 42" in label.texts
    label.match_reference("tests/labels/order.png")


def test_the_label_is_printed_after_paper_is_refilled(zpl_printer):
    zpl_printer.set_faults(paper_out=True)
    print_order(43, host=zpl_printer.host, port=zpl_printer.port)

    zpl_printer.set_faults(paper_out=False)
    zpl_printer.wait_for_label(text="Order 43")


def test_an_order_fails_when_the_connection_breaks(zpl_printer):
    zpl_printer.set_faults(drop_after=20)
    with pytest.raises(ConnectionError):
        print_order(44, host=zpl_printer.host, port=zpl_printer.port)
```

If no label arrives, the error tells why:

```text
0 of 1 matching labels after 10000 ms
Expected: barcode '00000042'
Printed:
- text 'Order 42', code128 '42'
```

Without pytest, make the printer yourself:

```python
from zpl_printer_client import ZplPrinter

with ZplPrinter.create("http://localhost:4000", width=4, height=6) as printer:
    print_order(42, host=printer.host, port=printer.port)
    printer.wait_for_label(text="Order 42")
```

`ZplPrinter.create()` adds a printer with its own TCP port and labels, so tests that run in parallel do not see each other's labels. It is removed at the end of the `with` statement. If the emulator runs in Docker without host networking, publish the ports of these printers too. They count up from 9100. To use the first printer of the emulator instead, write `ZplPrinter("http://localhost:4000")`.

## pytest

The fixture `zpl_printer` is a `ZplPrinter` of its own for each test, also with [pytest-xdist](https://pypi.org/project/pytest-xdist/). It is removed after the test, however that ends. The marker `zpl_printer` changes its [settings](https://github.com/sshaizkhan/zpl-printer-emulator/blob/master/docs/api.md#settings), for a test, a class or a module:

```python
@pytest.mark.zpl_printer(width=50, height=30, unit="3", density="12")
def test_a_shelf_label(zpl_printer): ...
```

| Option | In `pytest.ini` | Meaning |
|---|---|---|
| `--zpl-url=URL` | `zpl_url` | Address of the emulator. Without it, the environment variable `ZPL_PRINTER_URL` or `http://127.0.0.1:4000` |
| `--zpl-attach=ID` | `zpl_attach` | Use an [existing printer](#fixed-ports) |
| `--zpl-port=PORT` | `zpl_port` | Its port outside of the container |
| `--zpl-artifacts=FOLDER` | `zpl_artifacts` | Save what was printed [when a test fails](#when-a-test-fails) |
| `--zpl-artifacts-zpl` | | Save the ZPL too |

The password is only read from the environment variable `ZPL_PRINTER_PASSWORD`, so that it is not in a file or a log.

The printer stays if pytest itself is killed. [pytest-timeout](https://pypi.org/project/pytest-timeout/) does that with its method `thread`, which is the only one on Windows. Such a printer has the name of its test, and does not disturb other tests. Remove it in the web app.

### Fixed ports

In Docker without host networking, your tests only reach the ports that you publish. There are two ways:

- **Publish a port for each printer.** New printers take the first free port from 9100, and the first printer of the emulator has 9100. This is enough for up to four parallel tests:

  ```bash
  docker run -d -p 4000:4000 -p 9100-9104:9100-9104 ghcr.io/sshaizkhan/zpl-printer-emulator
  ```

- **Use the printer that is there.** With only port 9100 published, run `pytest --zpl-attach=printer-1`, which is the first printer. The IDs of others are in the answer of `/api/printers`. If the port has another number outside, such as with `-p 19100:9100`, add `--zpl-port=19100`.

An existing printer is never removed. Its labels, waiting jobs and faults are, before and after each test, so do not use one with labels that you need. Each test starts with the settings of the printer and those of its marker, and an endless roll of paper. The settings of the printer and its roll, with the labels that were left on it, are put back after the test. What your application has stored in it (`^DF`, `~DG`) and settings that it sent as ZPL, such as `^PW`, stay. Parallel tests cannot share it, so they fail with `-n 2` or more.

### When a test fails

`--zpl-artifacts=FOLDER` saves these files in a folder for each failed test:

- `label-1.png` and so on: the labels, oldest first
- `diff.png`: the differences, if the label did not match its reference image
- `status.json`: how many labels were printed or wait, the faults, and the size and connection settings. It has no texts or barcodes of the labels, and no ZPL

The images show what is on the labels, so think of personal data before you publish them.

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
| `host`, `port` | The address to print to. `host` is the one in the URL of the emulator |
| `config()`, `configure(...)` | Read or change the [settings](https://github.com/sshaizkhan/zpl-printer-emulator/blob/master/docs/api.md#settings), such as `width=2` |
| `start()`, `stop()` | Switch the TCP port on or off |
| `ZplPrinter.create(url, ...)`, `remove()` | Add and remove a printer |

A label has `texts`, `barcodes`, `fields`, `zpl`, `png`, `width`, `height`, `timestamp` and `id`, and the methods `match_barcodes(expected)`, `scan()`, `match_reference(file)` and `compare(png)`. Failures are raised as `ZplPrinterError`.
