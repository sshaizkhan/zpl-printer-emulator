using ZplPrinterClient;

namespace SampleLabels.Tests;

/// <summary>A virtual printer with the paper for sample labels, which the tests of a class share.</summary>
public sealed class Emulator : IAsyncLifetime
{
    private readonly HttpClient http = new();

    public ZplPrinter Printer { get; private set; } = null!;

    public int Port { get; private set; }

    public async Task InitializeAsync()
    {
        Printer = await ZplPrinter.CreateAsync(
            http, new() { Name = "Samples", Width = 50, Height = 25, Unit = LabelUnit.Millimeters, Density = 12 });
        Port = await Printer.GetPortAsync();
    }

    public async Task DisposeAsync()
    {
        await Printer.DisposeAsync();
        http.Dispose();
    }
}
