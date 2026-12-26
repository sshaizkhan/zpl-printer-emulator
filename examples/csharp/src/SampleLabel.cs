using System.Globalization;
using System.Text.RegularExpressions;

namespace SampleLabels;

/// <summary>A blood or urine sample. Each of its tubes gets the same label.</summary>
public sealed record Sample(string Id, string Patient, DateOnly Born, DateTime Taken, string Test, int Tubes);

/// <summary>Fills in labels/sample-label.zpl.</summary>
public static partial class SampleLabel
{
    private static readonly string Template = ReadTemplate();

    public static string Create(Sample sample)
    {
        if (!SampleId().IsMatch(sample.Id)) throw new ArgumentException($"{sample.Id} is not a sample number");
        if (sample.Tubes is < 1 or > 20) throw new ArgumentException($"{sample.Tubes} tubes are not possible");

        var values = new Dictionary<string, string>
        {
            ["id"] = sample.Id,
            ["patient"] = sample.Patient,
            ["born"] = sample.Born.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture),
            ["taken"] = sample.Taken.ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture),
            ["test"] = sample.Test,
            ["copies"] = sample.Tubes.ToString(CultureInfo.InvariantCulture),
        };
        return Placeholder().Replace(Template, match => Escape(values[match.Groups[1].Value]));
    }

    // ^ and ~ start a command, and _ starts a character code after ^FH
    private static string Escape(string text) => text.Replace("_", "_5F").Replace("^", "_5E").Replace("~", "_7E");

    private static string ReadTemplate()
    {
        using var stream = typeof(SampleLabel).Assembly.GetManifestResourceStream("sample-label.zpl")!;
        return new StreamReader(stream).ReadToEnd();
    }

    [GeneratedRegex(@"\{\{(\w+)}}")]
    private static partial Regex Placeholder();

    [GeneratedRegex("^S[0-9]{2}-[0-9]{6}$")]
    private static partial Regex SampleId();
}
