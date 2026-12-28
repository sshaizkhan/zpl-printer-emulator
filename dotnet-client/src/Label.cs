using System.Runtime.CompilerServices;

namespace ZplPrinterClient;

/// <summary>A printed label.</summary>
public sealed class Label
{
    private readonly ZplPrinter printer;

    internal Label(ZplPrinter printer, LabelData data)
    {
        this.printer = printer;
        Id = data.Id;
        Zpl = data.Zpl;
        Fields = data.Fields;
        Width = data.Width;
        Height = data.Height;
        Timestamp = data.Timestamp;
        Png = ZplPrinter.FromDataUrl(data.Image);
    }

    public string Id { get; }

    /// <summary>The ZPL of the label, with the stored formats and graphics that it recalls.</summary>
    public string Zpl { get; }

    /// <summary>The texts and barcodes in the order of the ZPL.</summary>
    public IReadOnlyList<LabelField> Fields { get; }

    public IEnumerable<string> Texts => Fields.Where(item => item.Type == "text").Select(item => item.Data);

    /// <summary>
    /// The data of the barcodes in the ZPL. They are not scanned: <see cref="ZplPrinter.CheckAsync"/> finds those
    /// that a scanner cannot read.
    /// </summary>
    public IEnumerable<string> Barcodes => Fields.Where(item => item.Type != "text").Select(item => item.Data);

    /// <summary>In inches.</summary>
    public double Width { get; }

    /// <summary>In inches.</summary>
    public double Height { get; }

    public DateTimeOffset Timestamp { get; }

    /// <summary>The image of the label as a PNG file.</summary>
    public byte[] Png { get; }

    /// <summary>Compares with a PNG file. The tolerance is the percentage of pixels that may differ.</summary>
    public Task<Comparison> CompareAsync(
        byte[] png, double tolerance = 0, CancellationToken cancellationToken = default) =>
        printer.CompareAsync(Id, png, tolerance, cancellationToken);

    /// <summary>
    /// Throws unless the label looks like the reference image in a file. The reference is created if there is
    /// none, except on CI, and replaced if <paramref name="update"/> is true or UPDATE_LABELS is set.
    /// </summary>
    /// <param name="file">The PNG file. A relative path starts at the folder of the source file that calls this.</param>
    /// <param name="tolerance">The percentage of pixels that may differ.</param>
    /// <param name="update">Whether to replace the reference.</param>
    /// <param name="cancellationToken">Cancels the comparison.</param>
    /// <param name="caller">Set by the compiler.</param>
    public async Task MatchReferenceAsync(
        string file,
        double tolerance = 0,
        bool? update = null,
        CancellationToken cancellationToken = default,
        [CallerFilePath] string caller = "")
    {
        file = Path.GetFullPath(Path.Combine(Path.GetDirectoryName(caller) ?? "", file));
        var isUpdate = update ?? IsSet("UPDATE_LABELS");
        var exists = File.Exists(file);
        if (!exists && !isUpdate && IsSet("CI"))
        {
            throw new ZplPrinterException(
                $"There is no reference image {file}. Create it by running the test locally.");
        }
        if (!exists || isUpdate)
        {
            Directory.CreateDirectory(Path.GetDirectoryName(file)!);
            await File.WriteAllBytesAsync(file, Png, cancellationToken).ConfigureAwait(false);
            return;
        }

        var expected = await File.ReadAllBytesAsync(file, cancellationToken).ConfigureAwait(false);
        var result = await CompareAsync(expected, tolerance, cancellationToken).ConfigureAwait(false);
        var actualFile = Path.ChangeExtension(file, ".actual.png");
        var diffFile = Path.ChangeExtension(file, ".diff.png");
        File.Delete(actualFile);
        File.Delete(diffFile);
        if (result.Match) return;

        await File.WriteAllBytesAsync(actualFile, Png, cancellationToken).ConfigureAwait(false);
        if (result.Diff is null)
        {
            throw new ZplPrinterException($"The label does not match {file}: " +
                $"it is {result.Size} pixels instead of {result.ExpectedSize}, see {actualFile}");
        }
        await File.WriteAllBytesAsync(diffFile, result.Diff, cancellationToken).ConfigureAwait(false);
        var share = FormattableString.Invariant($"{result.DifferentPixels} pixels ({result.DifferentPercent:F3}%)");
        throw new ZplPrinterException($"The label does not match {file}: {share} differ, see {diffFile}");
    }

    /// <summary>The texts and barcodes, to show in the message of a failed test.</summary>
    public override string ToString() => Fields.Count == 0
        ? "no text or barcode"
        : string.Join(", ", Fields.Select(item => $"{item.Type} {ZplPrinter.Quote(item.Data)}"));

    private static bool IsSet(string variable) => !string.IsNullOrEmpty(Environment.GetEnvironmentVariable(variable));
}

/// <summary>A label as the HTTP API describes it.</summary>
internal sealed record LabelData(
    string Id,
    string Zpl,
    LabelField[] Fields,
    string Image,
    double Width,
    double Height,
    DateTimeOffset Timestamp);
