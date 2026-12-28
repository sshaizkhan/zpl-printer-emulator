using System.Net;
using System.Text.Json.Nodes;

namespace ZplPrinterClient;

/// <summary>The emulator refused something, did not answer, or printed something else than expected.</summary>
public sealed class ZplPrinterException : Exception
{
    internal ZplPrinterException(
        string message, HttpStatusCode? status = null, JsonObject? details = null, Exception? inner = null)
        : base(message, inner)
    {
        Status = status;
        Details = details;
    }

    /// <summary>The HTTP status, if the emulator answered.</summary>
    public HttpStatusCode? Status { get; }

    /// <summary>What it answered. See docs/api.md for the properties, such as "reason" after a timeout.</summary>
    public JsonObject? Details { get; }
}
