using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;

namespace ZplPrinterClient;

/// <summary>
/// One printer of a running emulator. The constructor gives access to a printer that exists, and disposing that
/// does nothing. <see cref="CreateAsync"/> adds a printer, which is removed when it is disposed.
/// </summary>
public sealed class ZplPrinter : IAsyncDisposable
{
    // Not localhost: the emulator has no IPv6 address
    private static readonly Uri DefaultUrl = new("http://127.0.0.1:4000");
    private static readonly TimeSpan DefaultWait = TimeSpan.FromSeconds(10);
    private static readonly TimeSpan RequestTimeout = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan ReplyMargin = TimeSpan.FromSeconds(10); // on top of a requested wait
    private static readonly TimeSpan ReadyInterval = TimeSpan.FromMilliseconds(200);

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    private readonly HttpClient http;
    private readonly string? password;
    private bool isOwn; // made by CreateAsync, and not removed yet

    /// <summary>The first printer of the emulator, or the one with the given ID.</summary>
    /// <param name="http">Sends the requests. It is not changed, and never disposed.</param>
    /// <param name="url">The base address of <paramref name="http"/> or http://127.0.0.1:4000 by default.</param>
    /// <param name="printerId">The ID of the printer.</param>
    /// <param name="password">Only for an emulator that has one.</param>
    public ZplPrinter(HttpClient http, Uri? url = null, string? printerId = null, string? password = null)
    {
        ArgumentNullException.ThrowIfNull(http);
        url ??= http.BaseAddress ?? DefaultUrl;
        if (!url.IsAbsoluteUri || (url.Scheme != Uri.UriSchemeHttp && url.Scheme != Uri.UriSchemeHttps))
        {
            throw new ArgumentException($"The address must start with http:// or https://, not {url}", nameof(url));
        }
        this.http = http;
        this.password = password;
        Url = url;
        PrinterId = printerId;
    }

    public Uri Url { get; }

    /// <summary>Null for the first printer of the emulator.</summary>
    public string? PrinterId { get; }

    /// <summary>
    /// Adds a printer with its own port and labels, and starts it. Use it with "await using", or call
    /// <see cref="RemoveAsync"/>. The other parameters are those of the constructor.
    /// </summary>
    public static async Task<ZplPrinter> CreateAsync(
        HttpClient http,
        PrinterSettings? settings = null,
        Uri? url = null,
        string? password = null,
        CancellationToken cancellationToken = default)
    {
        var emulator = new ZplPrinter(http, url, password: password);
        cancellationToken.ThrowIfCancellationRequested();
        // Not cancelled halfway: without its ID, a printer that was added could not be removed
        var body = JsonBody(new { settings?.Name });
        var answer = await emulator.CallAsync(HttpMethod.Post, "/api/printers", body).ConfigureAwait(false);
        var printer = new ZplPrinter(http, url, emulator.Read<Added>(answer).Printer.Id, password) { isOwn = true };
        try
        {
            if (settings is not null) await printer.ConfigureAsync(settings, cancellationToken).ConfigureAwait(false);
            await printer.StartAsync(cancellationToken).ConfigureAwait(false);
        }
        catch
        {
            await printer.DisposeAsync().ConfigureAwait(false);
            throw;
        }
        return printer;
    }

    /// <summary>
    /// Waits until the emulator answers, for example while its container starts. The timeout is 30 seconds by default.
    /// </summary>
    public async Task ReadyAsync(TimeSpan? timeout = null, CancellationToken cancellationToken = default)
    {
        var limit = timeout ?? TimeSpan.FromSeconds(30);
        var waiting = Stopwatch.StartNew();
        while (true)
        {
            // A server can accept a request, and stay silent
            var left = Math.Clamp((limit - waiting.Elapsed).TotalSeconds, 0.1, RequestTimeout.TotalSeconds);
            try
            {
                await RequestAsync(HttpMethod.Get, "/config", null, TimeSpan.FromSeconds(left), cancellationToken)
                    .ConfigureAwait(false);
                return;
            }
            // Otherwise it answers, or never will
            catch (ZplPrinterException error) when (error.Status is null && waiting.Elapsed < limit)
            {
            }
            await Task.Delay(ReadyInterval, cancellationToken).ConfigureAwait(false);
        }
    }

    /// <summary>Sends ZPL over HTTP. Returns what the printer replied, "" if nothing.</summary>
    public async Task<string> PrintAsync(string zpl, CancellationToken cancellationToken = default)
    {
        var answer = await RequestAsync(HttpMethod.Post, "/print", Text(zpl), cancellationToken: cancellationToken)
            .ConfigureAwait(false);
        return Read<Printed>(answer).Response;
    }

    /// <summary>Finds mistakes in ZPL without printing it, in the order of the ZPL.</summary>
    public async Task<IReadOnlyList<Problem>> CheckAsync(string zpl, CancellationToken cancellationToken = default)
    {
        var answer = await RequestAsync(HttpMethod.Post, "/check", Text(zpl), cancellationToken: cancellationToken)
            .ConfigureAwait(false);
        return Read<Checked>(answer).Problems;
    }

    /// <summary>Removes the printed labels. Labels held by a fault stay.</summary>
    public Task ClearAsync(CancellationToken cancellationToken = default) =>
        RequestAsync(HttpMethod.Delete, "/labels", cancellationToken: cancellationToken);

    /// <summary>
    /// The printed labels, oldest first. Filter by part of a text, or by the exact data of a barcode in the ZPL.
    /// </summary>
    public async Task<IReadOnlyList<Label>> GetLabelsAsync(
        string? text = null, string? barcode = null, CancellationToken cancellationToken = default)
    {
        var path = $"/labels{Query(("text", text), ("barcode", barcode))}";
        return ReadLabels(
            await RequestAsync(HttpMethod.Get, path, cancellationToken: cancellationToken).ConfigureAwait(false));
    }

    /// <summary>
    /// Waits until enough labels match, and returns all that do, oldest first. The timeout is 10 seconds by default
    /// and at most 60.
    /// </summary>
    /// <exception cref="ZplPrinterException">After the timeout. The message says what was printed instead.</exception>
    public async Task<IReadOnlyList<Label>> WaitForLabelsAsync(
        int count,
        string? text = null,
        string? barcode = null,
        TimeSpan? timeout = null,
        CancellationToken cancellationToken = default)
    {
        var wait = timeout ?? DefaultWait;
        var query = Query(
            ("count", count), ("text", text), ("barcode", barcode), ("timeout", Math.Round(wait.TotalMilliseconds)));
        try
        {
            return ReadLabels(await RequestAsync(
                HttpMethod.Get, $"/labels/wait{query}", null, wait + ReplyMargin, cancellationToken).ConfigureAwait(false));
        }
        catch (ZplPrinterException error) when (error.Details?["renderErrors"] is not null)
        {
            throw await ExplainAsync(error.Details, text, barcode, cancellationToken).ConfigureAwait(false);
        }
    }

    /// <summary>
    /// Waits until a label matches, and returns the newest that does. The timeout is 10 seconds by default and at most 60.
    /// </summary>
    /// <exception cref="ZplPrinterException">After the timeout. The message says what was printed instead.</exception>
    public async Task<Label> WaitForLabelAsync(
        string? text = null,
        string? barcode = null,
        TimeSpan? timeout = null,
        CancellationToken cancellationToken = default) =>
        (await WaitForLabelsAsync(1, text, barcode, timeout, cancellationToken).ConfigureAwait(false))[^1];

    /// <summary>How many labels a fault holds, and which one.</summary>
    public async Task<PrinterStatus> GetStatusAsync(CancellationToken cancellationToken = default) =>
        Read<PrinterStatus>(
            await RequestAsync(HttpMethod.Get, "/status", cancellationToken: cancellationToken).ConfigureAwait(false));

    /// <summary>Sets or clears faults. Those that are not named stay as they are.</summary>
    public Task SetFaultsAsync(Faults faults, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(faults);
        return RequestAsync(
            HttpMethod.Post, "/config", JsonBody(faults.ToSettings()), cancellationToken: cancellationToken);
    }

    /// <summary>Clears every fault. Labels that were held are printed.</summary>
    public Task ClearFaultsAsync(CancellationToken cancellationToken = default) =>
        SetFaultsAsync(Faults.AllCleared, cancellationToken);

    /// <summary>The settings, including the TCP port.</summary>
    public async Task<PrinterSettings> GetConfigAsync(CancellationToken cancellationToken = default) =>
        Read<PrinterSettings>(
            await RequestAsync(HttpMethod.Get, "/config", cancellationToken: cancellationToken).ConfigureAwait(false));

    /// <summary>The TCP port to print to.</summary>
    public async Task<int> GetPortAsync(CancellationToken cancellationToken = default) =>
        (await GetConfigAsync(cancellationToken).ConfigureAwait(false)).Port!.Value;

    /// <summary>Changes settings. Returns all of them.</summary>
    public async Task<PrinterSettings> ConfigureAsync(
        PrinterSettings settings, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(settings);
        var answer = await RequestAsync(
            HttpMethod.Post, "/config", JsonBody(settings), cancellationToken: cancellationToken).ConfigureAwait(false);
        return Read<Configured>(answer).Configs;
    }

    /// <summary>Accepts connections on the TCP port.</summary>
    public Task StartAsync(CancellationToken cancellationToken = default) =>
        RequestAsync(HttpMethod.Post, "/tcp/start", cancellationToken: cancellationToken);

    /// <summary>Refuses connections, as if the printer were switched off.</summary>
    public Task StopAsync(CancellationToken cancellationToken = default) =>
        RequestAsync(HttpMethod.Post, "/tcp/stop", cancellationToken: cancellationToken);

    /// <summary>Removes a printer that was made with <see cref="CreateAsync"/>.</summary>
    public async Task RemoveAsync(CancellationToken cancellationToken = default)
    {
        if (PrinterId is null) throw new InvalidOperationException("Only a printer with an ID can be removed");
        await RequestAsync(HttpMethod.Delete, "", cancellationToken: cancellationToken).ConfigureAwait(false);
        isOwn = false;
    }

    /// <summary>
    /// Removes the printer if it was made with <see cref="CreateAsync"/>. A failure to do so is not reported, because
    /// it would hide the error of a failed test. Call <see cref="RemoveAsync"/> to see it.
    /// </summary>
    public async ValueTask DisposeAsync()
    {
        if (!isOwn) return;
        try
        {
            await RemoveAsync().ConfigureAwait(false);
        }
        catch (ZplPrinterException)
        {
        }
    }

    internal async Task<Comparison> CompareAsync(
        string labelId, byte[] png, double tolerance, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(png);
        var image = new ByteArrayContent(png);
        image.Headers.ContentType = new("image/png");
        var path = $"/labels/{Uri.EscapeDataString(labelId)}/compare{Query(("tolerance", tolerance))}";
        var answer = await RequestAsync(HttpMethod.Post, path, image, cancellationToken: cancellationToken)
            .ConfigureAwait(false);
        var result = Read<ComparisonData>(answer);
        return new(
            result.Match,
            result.Size,
            result.ExpectedSize,
            result.DifferentPixels,
            result.DifferentPercent,
            result.Diff is null ? null : FromDataUrl(result.Diff));
    }

    internal static byte[] FromDataUrl(string url) => Convert.FromBase64String(url[(url.IndexOf(',') + 1)..]);

    internal static string Quote(string text) => JsonSerializer.Serialize(text, Json);

    private static StringContent Text(string zpl) => new(zpl, Encoding.UTF8, "text/plain");

    private static JsonContent JsonBody<T>(T value) => JsonContent.Create(value, options: Json);

    private static string Query(params (string Name, object? Value)[] parameters)
    {
        var given = parameters
            .Where(item => item.Value is not null)
            .Select(item => $"{item.Name}={Uri.EscapeDataString(Convert.ToString(item.Value, CultureInfo.InvariantCulture)!)}");
        return $"?{string.Join('&', given)}";
    }

    // The API lists the newest first
    private Label[] ReadLabels(JsonNode? answer) =>
        Read<LabelData[]>(answer).Reverse().Select(data => new Label(this, data)).ToArray();

    // Says why no label came, so that a failing test can be understood from its message
    private async Task<ZplPrinterException> ExplainAsync(
        JsonObject details, string? text, string? barcode, CancellationToken cancellationToken)
    {
        var timeout = Read<TimeoutData>(details);
        var lines = new List<string> { timeout.Error };
        var wanted = new List<string>();
        if (text is not null) wanted.Add($"text {Quote(text)}");
        if (barcode is not null) wanted.Add($"barcode {Quote(barcode)}");
        if (wanted.Count > 0) lines.Add($"Expected: {string.Join(" and ", wanted)}");
        if (timeout.Reason != "")
        {
            lines.Add($"The printer does not print: {timeout.Reason}. Labels waiting: {timeout.Waiting}");
        }
        if (timeout.RenderErrors.Length > 0) lines.Add($"Not rendered: {string.Join("; ", timeout.RenderErrors)}");
        IReadOnlyList<Label> printed = [];
        try
        {
            printed = await GetLabelsAsync(cancellationToken: cancellationToken).ConfigureAwait(false);
        }
        catch (ZplPrinterException)
        {
        }
        lines.Add(printed.Count > 0 ? "Printed:" : "Nothing was printed");
        lines.AddRange(printed.Select(label => $"- {label}"));
        return new(string.Join('\n', lines), HttpStatusCode.RequestTimeout, details);
    }

    private Task<JsonNode?> RequestAsync(
        HttpMethod method,
        string path,
        HttpContent? content = null,
        TimeSpan? timeout = null,
        CancellationToken cancellationToken = default)
    {
        var start = PrinterId is null ? "/api" : $"/api/printers/{Uri.EscapeDataString(PrinterId)}";
        return CallAsync(method, start + path, content, timeout, cancellationToken);
    }

    private async Task<JsonNode?> CallAsync(
        HttpMethod method,
        string path,
        HttpContent? content = null,
        TimeSpan? timeout = null,
        CancellationToken cancellationToken = default)
    {
        using var request = new HttpRequestMessage(method, Url.AbsoluteUri.TrimEnd('/') + path) { Content = content };
        if (!string.IsNullOrEmpty(password))
        {
            // Unlike a bearer token, this can hold any character
            var credentials = Convert.ToBase64String(Encoding.UTF8.GetBytes($":{password}"));
            request.Headers.Authorization = new AuthenticationHeaderValue("Basic", credentials);
        }

        var (status, body) = await SendAsync(request, timeout ?? RequestTimeout, cancellationToken).ConfigureAwait(false);
        JsonNode? answer;
        try
        {
            answer = JsonNode.Parse(body);
        }
        catch (JsonException error)
        {
            throw NoEmulator($"{method} {path} returned {(int)status}", status, error);
        }
        if ((int)status < 400) return answer;

        var details = answer as JsonObject;
        if (status == HttpStatusCode.Unauthorized)
        {
            var problem = string.IsNullOrEmpty(password)
                ? "needs a password. Pass it as the argument \"password\""
                : "refuses the password";
            throw new ZplPrinterException($"The ZPL printer emulator at {Url} {problem}", status, details);
        }
        var reason = details?["error"]?.ToString() ?? $"{method} {path} returned {(int)status}";
        throw new ZplPrinterException(reason, status, details);
    }

    private async Task<(HttpStatusCode Status, byte[] Body)> SendAsync(
        HttpRequestMessage request, TimeSpan timeout, CancellationToken cancellationToken)
    {
        using var limit = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        limit.CancelAfter(timeout);
        try
        {
            using var response = await http.SendAsync(request, limit.Token).ConfigureAwait(false);
            return (response.StatusCode, await response.Content.ReadAsByteArrayAsync(limit.Token).ConfigureAwait(false));
        }
        catch (Exception error) when (error is HttpRequestException or IOException or OperationCanceledException)
        {
            cancellationToken.ThrowIfCancellationRequested();
            // The HttpClient can have a shorter timeout of its own
            var passed = limit.IsCancellationRequested ? timeout : http.Timeout;
            var reason = error is OperationCanceledException
                ? FormattableString.Invariant($"no answer after {passed.TotalSeconds:0.###} s")
                : error.Message;
            throw new ZplPrinterException(
                $"Cannot reach the ZPL printer emulator at {Url}: {reason}", inner: error);
        }
    }

    private T Read<T>(JsonNode? answer)
    {
        try
        {
            return answer.Deserialize<T>(Json) ?? throw new JsonException("The answer is empty");
        }
        catch (JsonException error)
        {
            throw NoEmulator(error.Message, null, error);
        }
    }

    private ZplPrinterException NoEmulator(string reason, HttpStatusCode? status, Exception error) =>
        new($"{Url} is not a ZPL printer emulator, or an old version ({reason})", status, inner: error);

    private sealed record Added(AddedPrinter Printer);
    private sealed record AddedPrinter(string Id);
    private sealed record Printed(string Response);
    private sealed record Checked(Problem[] Problems);
    private sealed record Configured(PrinterSettings Configs);
    private sealed record TimeoutData(string Error, string Reason, int Waiting, string[] RenderErrors);
    private sealed record ComparisonData(
        bool Match, string Size, string ExpectedSize, int? DifferentPixels, double? DifferentPercent, string? Diff);
}
