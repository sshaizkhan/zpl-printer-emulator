# Laboratory sample labels in C#

Prints 50 x 25 mm labels at 300 dpi for the tubes of a blood sample. It waits until the printer reports that every label is out, so that no tube is left without one. The application has no dependencies, and its tests use xUnit and the [.NET client](../../dotnet-client/README.md) of the emulator. It needs .NET 10.

<img src="test/labels/sample-label.png" width="320" alt="Sample label with a Data Matrix code, the patient and the test">

| File | Content |
|---|---|
| [`labels/sample-label.zpl`](labels/sample-label.zpl) | The layout, with placeholders such as `{{patient}}` |
| [`src/SampleLabel.cs`](src/SampleLabel.cs) | Fills in the layout |
| [`src/LabelPrinter.cs`](src/LabelPrinter.cs) | Prints, and asks with `~HS` how many labels are left |
| [`test/Emulator.cs`](test/Emulator.cs) | Adds a virtual printer for the tests, and removes it at the end |
| [`test/SampleLabelTests.cs`](test/SampleLabelTests.cs) | Tests with a virtual printer, also without paper and with a broken connection |
| [`.github/workflows/labels.yaml`](.github/workflows/labels.yaml) | Runs the tests and attaches the labels on GitHub |

## Try it

[Start the emulator](../../README.md#quick-start), set 50 x 25 mm and 12 dots per mm in its settings, and switch it on with the power button. Then print the labels of four tubes in this folder:

```bash
dotnet run --project src 4
```

Simulate paper out in the Faults panel and print again. If you clear it within 10 seconds, the labels come out and the application is satisfied.

## Run the tests

The emulator must be running. The tests add a printer of their own:

```bash
dotnet test test
```

After you change the layout, look at the new label and accept it:

```bash
UPDATE_LABELS=1 dotnet test test
```

If you copy this folder, set `DotnetClient` in `test/SampleLabels.Tests.csproj` to the path of your copy of the emulator's `dotnet-client`. The workflow works as it is.
