using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Runtime.CompilerServices;

namespace ZplPrinterClient.Tests;

/// <summary>The real emulator, with its settings in a new folder.</summary>
public sealed class Server : IAsyncDisposable
{
    private readonly string folder = Directory.CreateTempSubdirectory("zpl-client-").FullName;
    private readonly Process process;

    public Server(string password = "")
    {
        var port = FreePort();
        Url = new($"http://127.0.0.1:{port}");
        var start = new ProcessStartInfo("node", [Path.Combine(Root(), "web", "server", "index.js")])
        {
            RedirectStandardOutput = true,
        };
        start.Environment["PORT"] = port.ToString();
        start.Environment["CONFIG_DIR"] = folder;
        start.Environment["PASSWORD"] = password;
        start.Environment["LABELARY_URL"] = "";
        process = Process.Start(start)!;
        process.BeginOutputReadLine();
    }

    public Uri Url { get; }

    public static int FreePort()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        return ((IPEndPoint)listener.LocalEndpoint).Port;
    }

    public async ValueTask DisposeAsync()
    {
        process.Kill();
        await process.WaitForExitAsync();
        process.Dispose();
        Directory.Delete(folder, recursive: true);
    }

    private static string Root([CallerFilePath] string file = "") =>
        Path.GetFullPath(Path.Combine(Path.GetDirectoryName(file)!, "..", ".."));
}

/// <summary>A server that all tests share, and its first printer.</summary>
public sealed class SharedServer : IAsyncLifetime
{
    private readonly Server server = new();

    public HttpClient Http { get; } = new();

    public Uri Url => server.Url;

    public ZplPrinter Printer { get; private set; } = null!;

    public async Task InitializeAsync()
    {
        Printer = new(Http, Url);
        await Printer.ReadyAsync();
        await Printer.ConfigureAsync(
            new() { Host = "127.0.0.1", Port = Server.FreePort(), Width = 2, Height = 1, KeepTcpSocket = false });
        await Printer.StartAsync();
    }

    public async Task DisposeAsync()
    {
        Http.Dispose();
        await server.DisposeAsync();
    }
}

/// <summary>Answers requests without a server.</summary>
public sealed class StubHandler(Func<HttpRequestMessage, CancellationToken, Task<HttpResponseMessage>> answer)
    : HttpMessageHandler
{
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token) =>
        answer(request, token);
}

/// <summary>Calls something before each request is sent to the server.</summary>
public sealed class SpyHandler(Action<HttpRequestMessage> before) : DelegatingHandler(new SocketsHttpHandler())
{
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
    {
        before(request);
        return base.SendAsync(request, token);
    }
}
