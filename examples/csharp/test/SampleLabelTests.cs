namespace SampleLabels.Tests;

public sealed class SampleLabelTests(Emulator emulator) : IClassFixture<Emulator>, IAsyncLifetime
{
    private static readonly Sample Blood = new(
        "S26-004711", "Zoë Lindström", new DateOnly(1984, 3, 9), new DateTime(2026, 11, 2, 8, 45, 0), "BLOOD COUNT", 1);

    private readonly LabelPrinter printer = new("localhost", emulator.Port);

    public async Task InitializeAsync()
    {
        await emulator.ConfigureAsync(new { zplPaperOut = false, tcpDropAfter = 0 });
        await emulator.ClearAsync();
    }

    public Task DisposeAsync() => Task.CompletedTask;

    private Task PrintAsync(Sample sample, double seconds = 10) =>
        printer.PrintAsync(SampleLabel.Create(sample), TimeSpan.FromSeconds(seconds));

    [Fact]
    public async Task The_label_looks_as_designed()
    {
        await PrintAsync(Blood);
        var label = Assert.Single(await emulator.WaitForLabelsAsync(1));
        await emulator.AssertLooksLikeAsync(label, "sample-label.png");
    }

    [Fact]
    public async Task Every_tube_has_its_label_when_printing_is_reported_as_done()
    {
        await PrintAsync(Blood with { Tubes = 4 });
        Assert.Equal(4, await emulator.CountLabelsAsync()); // without waiting
        Assert.All(await emulator.WaitForLabelsAsync(4), label => Assert.Equal(["S26-004711"], label.Barcodes));
    }

    [Fact]
    public async Task Without_paper_the_labels_are_reported_as_missing_and_printed_later()
    {
        await emulator.ConfigureAsync(new { zplPaperOut = true });
        var error = await Assert.ThrowsAsync<PrinterException>(() => PrintAsync(Blood with { Tubes = 2 }, seconds: 0.3));
        Assert.Equal("Not everything is printed yet: no paper", error.Message);
        Assert.Equal(0, await emulator.CountLabelsAsync());

        await emulator.ConfigureAsync(new { zplPaperOut = false });
        Assert.Equal(2, (await emulator.WaitForLabelsAsync(2)).Length);
    }

    [Fact]
    public async Task A_broken_connection_is_reported()
    {
        await emulator.ConfigureAsync(new { tcpDropAfter = 100 });
        var error = await Assert.ThrowsAsync<PrinterException>(() => PrintAsync(Blood));
        Assert.StartsWith("The connection to the printer failed", error.Message);
        Assert.Equal(0, await emulator.CountLabelsAsync());
    }

    [Theory]
    [InlineData("Muhammad al-Karim")]
    [InlineData("Ann ^XZ ~JA_Lee")]
    public async Task Names_are_printed_completely(string name)
    {
        await PrintAsync(Blood with { Patient = name });
        var label = Assert.Single(await emulator.WaitForLabelsAsync(1));
        Assert.Contains(name, label.Texts);
        Assert.Equal("", await emulator.CheckAsync(label.Zpl));
    }

    [Theory]
    [InlineData("4711", 1)]
    [InlineData("S26-004711", 0)]
    public void Wrong_samples_are_refused(string id, int tubes) =>
        Assert.Throws<ArgumentException>(() => SampleLabel.Create(Blood with { Id = id, Tubes = tubes }));
}
