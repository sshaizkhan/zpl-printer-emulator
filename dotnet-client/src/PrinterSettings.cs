using System.Text.Json;
using System.Text.Json.Serialization;

namespace ZplPrinterClient;

/// <summary>The unit of the width and the height.</summary>
[JsonConverter(typeof(LabelUnitConverter))]
public enum LabelUnit
{
    Inches = 1,
    Centimeters = 2,
    Millimeters = 3,
    Pixels = 4,
}

/// <summary>The settings of a printer. Those that are null are not changed. See "Settings" in docs/api.md.</summary>
public sealed class PrinterSettings
{
    public string? Name { get; init; }

    /// <summary>The address that the TCP port listens on, not the one to connect to.</summary>
    public string? Host { get; init; }

    public int? Port { get; init; }

    /// <summary>Dots per mm: 6, 8, 12 or 24.</summary>
    public int? Density { get; init; }

    public double? Width { get; init; }
    public double? Height { get; init; }
    public LabelUnit? Unit { get; init; }

    /// <summary>Use the size in the ZPL instead.</summary>
    public bool? SizeFromZpl { get; init; }

    /// <summary>Keep the connection open after a label.</summary>
    public bool? KeepTcpSocket { get; init; }

    /// <summary>
    /// All other settings by their name in the HTTP API, such as "hqesMediaNearEnd". Their values are a
    /// <see cref="JsonElement"/> when they come from the emulator.
    /// </summary>
    [JsonExtensionData]
    public Dictionary<string, object>? Other { get; init; }
}

/// <summary>The HTTP API has the unit as a number in a string.</summary>
internal sealed class LabelUnitConverter : JsonConverter<LabelUnit>
{
    public override LabelUnit Read(ref Utf8JsonReader reader, Type type, JsonSerializerOptions options)
    {
        var value = reader.TokenType == JsonTokenType.String ? reader.GetString() : reader.GetInt32().ToString();
        return Enum.TryParse<LabelUnit>(value, out var unit) ? unit : throw new JsonException($"{value} is not a unit");
    }

    public override void Write(Utf8JsonWriter writer, LabelUnit value, JsonSerializerOptions options) =>
        writer.WriteStringValue(value.ToString("D"));
}
