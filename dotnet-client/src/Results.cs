namespace ZplPrinterClient;

/// <summary>A text or barcode on a label.</summary>
/// <param name="Type">"text" or the kind of barcode, such as "code128", "ean13" or "qrcode".</param>
/// <param name="Data">Read from the ZPL and not from the image, without check digits that the printer adds.</param>
/// <param name="X">Position in dots, as in ^FO or ^FT.</param>
/// <param name="Y">Position in dots, as in ^FO or ^FT.</param>
public sealed record LabelField(string Type, string Data, int X, int Y);

/// <summary>A mistake in ZPL.</summary>
/// <param name="Severity">
/// "error": not printed or not known, "warning": probably not what was meant, "info": good to know.
/// </param>
/// <param name="Message">What is wrong.</param>
/// <param name="Command">Such as "^FO", or null for text that belongs to no command.</param>
/// <param name="Line">Starts at 1.</param>
/// <param name="Column">Starts at 1.</param>
/// <param name="Start">Where it starts in the ZPL.</param>
/// <param name="End">Where it ends in the ZPL.</param>
public sealed record Problem(
    string Severity, string Message, string? Command, int Line, int Column, int Start, int End);

/// <summary>How many labels a fault holds, and which one.</summary>
/// <param name="Waiting">The number of labels that wait.</param>
/// <param name="HeldBy">The settings that stop the printer, such as "zplPaperOut".</param>
/// <param name="Reason">The same in words, such as "paper out". Empty if the printer prints.</param>
public sealed record PrinterStatus(int Waiting, IReadOnlyList<string> HeldBy, string Reason);

/// <summary>How much a label differs from an image.</summary>
/// <param name="Match">Whether not more pixels differ than the tolerance allows.</param>
/// <param name="Size">The size of the label, such as "812x1218".</param>
/// <param name="ExpectedSize">The size of the image.</param>
/// <param name="DifferentPixels">Null if the sizes differ.</param>
/// <param name="DifferentPercent">Null if the sizes differ.</param>
/// <param name="Diff">PNG with the differences in red, or null if nothing differs or the sizes do.</param>
public sealed record Comparison(
    bool Match, string Size, string ExpectedSize, int? DifferentPixels, double? DifferentPercent, byte[]? Diff);
