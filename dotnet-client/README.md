# ZplPrinterClient

Test what your application prints on Zebra printers. This is the .NET client for [ZPL Printer Emulator](https://github.com/sshaizkhan/zpl-printer-emulator), which has to be running. It needs .NET 8 or later and has no dependencies.

```bash
dotnet add package ZplPrinterClient
```

Or use the project in a copy of the repository:

```bash
dotnet add reference <copy of the repository>/dotnet-client/src/ZplPrinterClient.csproj
```

Every release of the emulator has a client with the same version. Use an emulator that is not older than the client.

## Example

It works with any test framework. This is [xUnit](https://xunit.net):

```csharp
using ZplPrinterClient;

public sealed class OrderLabelTests : IAsyncLifetime
{
    private readonly HttpClient http = new();
    private ZplPrinter printer = null!;
    private int port;

    public async Task InitializeAsync()
    {
        await new ZplPrinter(http).ReadyAsync(); // waits until the emulator has started
        printer = await ZplPrinter.CreateAsync(http, new() { Width = 4, Height = 6 });
        port = await printer.GetPortAsync();
    }

    public async Task DisposeAsync()
    {
        await printer.DisposeAsync(); // removes the printer
        http.Dispose();
    }

    [Fact]
    public async Task An_order_label_has_its_number_and_barcode()
    {
        await MyApplication.PrintOrderAsync(42, "localhost", port);

        var label = await printer.WaitForLabelAsync(barcode: "00000042");
        Assert.Contains("Order 42", label.Texts);
        await label.MatchReferenceAsync("labels/order.png");
    }

    [Fact]
    public async Task The_label_is_printed_after_paper_is_refilled()
    {
        await printer.SetFaultsAsync(new() { PaperOut = true });
        await MyApplication.PrintOrderAsync(43, "localhost", port);

        await printer.SetFaultsAsync(new() { PaperOut = false });
        await printer.WaitForLabelAsync(text: "Order 43");
    }
}
```

If no label arrives, the error tells why:

```text
0 of 1 matching labels after 10000 ms
Expected: barcode "00000042"
Printed:
- text "Order 42", code128 "42"
```

A complete project is in [examples/csharp](https://github.com/sshaizkhan/zpl-printer-emulator/tree/master/examples/csharp).

## A printer of your own, or a shared one

`ZplPrinter.CreateAsync()` adds a printer with its own TCP port and labels, so tests that run in parallel do not see each other's labels. Disposing it removes it. If it cannot be configured or started, or that is cancelled, it is removed too. If the emulator runs in Docker without host networking, publish the ports of these printers. They count up from 9100, unless you set `Port`.

`new ZplPrinter(http)` uses the first printer of the emulator, and `new ZplPrinter(http, printerId: id)` another one that exists. Disposing these does nothing. Before each test, call `ClearFaultsAsync()` and `ClearAsync()`.

The `HttpClient` is yours: the client does not change or dispose it. The address of the emulator is the argument `url`, or else the `BaseAddress` of the `HttpClient`, or else `http://127.0.0.1:4000`. For an emulator with a password, pass the argument `password`.

## Methods

All of them take a `CancellationToken`.

| Method | Description |
|---|---|
| `ReadyAsync(timeout)` | Wait until the emulator answers |
| `PrintAsync(zpl)` | Send ZPL over HTTP and return the printer's reply, for example to `~HS` |
| `CheckAsync(zpl)` | List the [mistakes](https://github.com/sshaizkhan/zpl-printer-emulator/blob/master/docs/api.md#check-zpl) in ZPL without printing it |
| `ClearAsync()` | Remove the printed labels |
| `GetLabelsAsync(text, barcode)` | List the printed labels, oldest first |
| `WaitForLabelAsync(text, barcode, timeout)` | Wait for a label and return it |
| `WaitForLabelsAsync(count, text, barcode, timeout)` | Wait for several labels |
| `SetFaultsAsync(faults)`, `ClearFaultsAsync()` | Simulate `Paused`, `PaperOut`, `HeadOpen`, `RibbonOut`, `HeadTooHot`, `MotorTooHot`, `CutterFault`, `PaperJam` or `RewindFault`, or a [bad connection](#bad-connections) |
| `GetStatusAsync()` | See how many labels a fault holds |
| `GetConfigAsync()`, `ConfigureAsync(settings)`, `GetPortAsync()` | Read or change the [settings](https://github.com/sshaizkhan/zpl-printer-emulator/blob/master/docs/api.md#settings). Those without a property are in `Other` |
| `StartAsync()`, `StopAsync()` | Switch the TCP port on or off |
| `ZplPrinter.CreateAsync(http, settings, url, password)`, `RemoveAsync()` | Add and remove a printer |

A label has `Texts`, `Barcodes`, `Fields`, `Zpl`, `Png`, `Width`, `Height`, `Timestamp` and `Id`, and the methods `MatchReferenceAsync(file)` and `CompareAsync(png)`.

`Barcodes` has the data in the ZPL. It is not scanned from the image, so a barcode can be there although nobody can read it on the label. `CheckAsync(label.Zpl)` finds those.

Failures are thrown as `ZplPrinterException`. `Status` is the HTTP status if the emulator answered, and `Details` is its answer as JSON, such as `(string?)error.Details?["reason"]` after a timeout.

## Bad connections

These faults only affect the TCP port, not `PrintAsync()`. `ClearFaultsAsync()` clears them too:

- `Delay = TimeSpan.FromSeconds(2)` answers and prints 2 seconds late.
- `NoReply = true` prints, but never answers.
- `DropAfter = 500` resets each connection after 500 bytes. Only labels that are complete by then are printed.
- `StopAsync()` refuses connections.

## Reference images

`MatchReferenceAsync(file)` saves the label as `file` the first time, so look at the image before you commit it. Later runs fail if the label looks different, and save `*.actual.png` and `*.diff.png` next to the reference. Add both patterns to `.gitignore`.

- A relative path starts at the folder of the source file that calls it. Use an absolute path if you build with `ContinuousIntegrationBuild`, which hides that folder.
- To accept a new look, run the tests with `UPDATE_LABELS=1`.
- To allow small differences, pass `tolerance: 0.1`, a percentage of the pixels.
- When the environment variable `CI` is set, a missing reference is an error.
