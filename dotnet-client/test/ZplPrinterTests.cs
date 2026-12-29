using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace ZplPrinterClient.Tests;

/// <summary>Runs the client against the real server, with labels rendered offline.</summary>
public sealed class ZplPrinterTests(SharedServer server) : IClassFixture<SharedServer>, IAsyncLifetime
{
    private static readonly TimeSpan Short = TimeSpan.FromMilliseconds(50);

    private readonly ZplPrinter printer = server.Printer;

    public async Task InitializeAsync()
    {
        await printer.ClearFaultsAsync();
        await printer.ClearAsync();
    }

    public Task DisposeAsync() => Task.CompletedTask;

    private static string Order(int id) => $"^XA^FO20,20^A0N,40,40^FDOrder {id}^FS^FO20,80^BCN,60,N^FD{id}^FS^XZ";

    private static PrinterSettings Own(string? name = null) =>
        new() { Name = name, Host = "127.0.0.1", Port = Server.FreePort(), KeepTcpSocket = false };

    private Task<ZplPrinter> CreateAsync() => ZplPrinter.CreateAsync(server.Http, Own(), server.Url);

    private async Task<int> CountPrintersAsync() =>
        JsonNode.Parse(await server.Http.GetStringAsync(new Uri(server.Url, "/api/printers")))!["printers"]!.AsArray().Count;

    // Returns the reply. The printer closes the connection when it has handled the job.
    private static async Task<string> SendTcpAsync(int port, string zpl)
    {
        using var client = new TcpClient();
        await client.ConnectAsync(IPAddress.Loopback, port);
        var stream = client.GetStream();
        await stream.WriteAsync(Encoding.UTF8.GetBytes(zpl));
        return await new StreamReader(stream).ReadToEndAsync();
    }

    private static async Task<ZplPrinterException> FailsAsync(string message, Func<Task> action)
    {
        var error = await Assert.ThrowsAsync<ZplPrinterException>(action);
        Assert.Contains(message, error.Message);
        return error;
    }

    [Fact]
    public async Task Labels_sent_over_tcp_can_be_awaited_and_read()
    {
        var waiting = printer.WaitForLabelsAsync(2, text: "Order");
        await SendTcpAsync(await printer.GetPortAsync(), Order(1) + Order(2));
        var labels = await waiting;
        Assert.Equal(["Order 1", "Order 2"], labels.SelectMany(label => label.Texts));

        var newest = await printer.WaitForLabelAsync(text: "Order");
        Assert.Equal(["2"], newest.Barcodes);
        Assert.Equal((2, 1), (newest.Width, newest.Height));
        Assert.Equal(new LabelField("text", "Order 2", 20, 20), newest.Fields[0]);
        Assert.Equal(Order(2), newest.Zpl);
        Assert.Equal("\x89PNG", Encoding.Latin1.GetString(newest.Png, 0, 4));
        Assert.InRange(newest.Timestamp, DateTimeOffset.UtcNow.AddMinutes(-5), DateTimeOffset.UtcNow.AddMinutes(5));
        Assert.Equal("text \"Order 2\", code128 \"2\"", newest.ToString());
        Assert.Equal(labels[0].Id, Assert.Single(await printer.GetLabelsAsync(barcode: "1")).Id);
    }

    [Fact]
    public async Task A_timeout_says_what_was_expected_and_what_was_printed()
    {
        await printer.PrintAsync(Order(7) + "^XA^FO1,1^FDx^FS");
        var error = await Assert.ThrowsAsync<ZplPrinterException>(
            () => printer.WaitForLabelAsync(text: "Zoë", barcode: "8", timeout: Short));
        Assert.Equal(
            """
            0 of 1 matching labels after 50 ms
            Expected: text "Zoë" and barcode "8"
            Not rendered: A label without ^XZ at its end is not printed
            Printed:
            - text "Order 7", code128 "7"
            """.ReplaceLineEndings("\n"),
            error.Message);
        Assert.Equal(HttpStatusCode.RequestTimeout, error.Status);
        Assert.Equal(1, (int)error.Details!["printed"]!);
    }

    [Fact]
    public async Task A_held_label_explains_a_timeout_and_is_printed_after_recovery()
    {
        await printer.SetFaultsAsync(new() { PaperOut = true });
        await SendTcpAsync(await printer.GetPortAsync(), Order(1));
        await FailsAsync(
            "The printer does not print: paper out. Labels waiting: 1\nNothing was printed",
            () => printer.WaitForLabelAsync(timeout: Short));
        var status = await printer.GetStatusAsync();
        Assert.Equal((1, "paper out"), (status.Waiting, status.Reason));
        Assert.Equal(["zplPaperOut", "hqesMediaOut"], status.HeldBy);

        var waiting = printer.WaitForLabelAsync(text: "Order 1");
        await printer.SetFaultsAsync(new() { PaperOut = false });
        await waiting;
        Assert.Equal(0, (await printer.GetStatusAsync()).Waiting);
    }

    public static TheoryData<Faults> HoldingFaults => new()
    {
        new Faults { Paused = true },
        new Faults { PaperOut = true },
        new Faults { HeadOpen = true },
        new Faults { RibbonOut = true },
        new Faults { HeadTooHot = true },
        new Faults { MotorTooHot = true },
        new Faults { CutterFault = true },
        new Faults { PaperJam = true },
        new Faults { RewindFault = true },
    };

    [Theory]
    [MemberData(nameof(HoldingFaults))]
    public async Task Every_fault_stops_the_printer_until_it_is_cleared(Faults faults)
    {
        await printer.SetFaultsAsync(faults);
        Assert.NotEqual("", (await printer.GetStatusAsync()).Reason);
        await printer.ClearFaultsAsync();
        Assert.Equal("", (await printer.GetStatusAsync()).Reason);
    }

    [Fact]
    public async Task A_bad_connection_only_affects_tcp()
    {
        async Task<(int, bool, int)> ReadAsync()
        {
            var other = (await printer.GetConfigAsync()).Other!;
            var (delay, noReply, dropAfter) = (other["tcpDelay"], other["tcpNoReply"], other["tcpDropAfter"]);
            return (((JsonElement)delay).GetInt32(), ((JsonElement)noReply).GetBoolean(), ((JsonElement)dropAfter).GetInt32());
        }

        await printer.SetFaultsAsync(new() { Delay = TimeSpan.FromSeconds(1.5), NoReply = true });
        await printer.SetFaultsAsync(new() { DropAfter = 10 });
        Assert.Equal((1500, true, 10), await ReadAsync());
        Assert.StartsWith("\u0002030,", await printer.PrintAsync("~HS"));
        var port = await printer.GetPortAsync();
        await Assert.ThrowsAnyAsync<IOException>(() => SendTcpAsync(port, Order(1)));
        var error = await FailsAsync(
            "tcpDelay must be a whole number",
            () => printer.SetFaultsAsync(new() { Delay = TimeSpan.FromSeconds(-1) }));
        Assert.Equal(HttpStatusCode.BadRequest, error.Status);

        await printer.ClearFaultsAsync();
        Assert.Equal((0, false, 0), await ReadAsync());
        Assert.StartsWith("\u0002030,", await SendTcpAsync(port, "~HS"));
    }

    [Fact]
    public async Task Two_printers_do_not_share_labels_or_faults()
    {
        await using var first = await CreateAsync();
        await using var second = await CreateAsync();
        await first.SetFaultsAsync(new() { PaperOut = true });
        await Task.WhenAll(
            SendTcpAsync(await first.GetPortAsync(), Order(1)),
            SendTcpAsync(await second.GetPortAsync(), Order(2)));

        Assert.Equal(["Order 2"], (await second.WaitForLabelAsync()).Texts);
        Assert.Empty(await first.GetLabelsAsync());
        await first.ClearFaultsAsync();
        Assert.Equal(["Order 1"], (await first.WaitForLabelAsync()).Texts);
        Assert.Single(await second.GetLabelsAsync());
        Assert.Empty(await printer.GetLabelsAsync());
    }

    [Fact]
    public async Task Settings_that_are_not_given_stay_as_they_are()
    {
        await using var own = await ZplPrinter.CreateAsync(server.Http, Own("Samples"), server.Url);
        await own.ConfigureAsync(new() { Width = 50.5, Unit = LabelUnit.Millimeters });
        var settings = await own.ConfigureAsync(
            new() { Density = 12, Other = new() { ["hqesMediaNearEnd"] = true } });
        Assert.Equal(
            ("Samples", 50.5, 6, LabelUnit.Millimeters, 12),
            (settings.Name, settings.Width, settings.Height, settings.Unit, settings.Density));
        Assert.True(((JsonElement)settings.Other!["hqesMediaNearEnd"]).GetBoolean());
        await own.PrintAsync("^XA^FO1,1^GB9,9,9^FS^XZ");
        Assert.Equal(50.5 / 25.4, (await own.WaitForLabelAsync()).Width, 0.01);
    }

    [Fact]
    public async Task A_stopped_printer_refuses_connections()
    {
        await using var own = await CreateAsync();
        var port = await own.GetPortAsync();
        await own.StopAsync();
        await Assert.ThrowsAsync<SocketException>(() => SendTcpAsync(port, "~HS"));
        await own.StartAsync();
        Assert.StartsWith("\u0002030,", await SendTcpAsync(port, "~HS"));
    }

    [Fact]
    public async Task Only_a_created_printer_is_removed_when_it_is_disposed()
    {
        var own = await CreateAsync();
        await using (var same = new ZplPrinter(server.Http, server.Url, own.PrinterId)) await same.ClearAsync();
        await using (var first = new ZplPrinter(server.Http, server.Url)) await first.ClearAsync();
        Assert.Equal(2, await CountPrintersAsync());

        await own.DisposeAsync();
        await own.DisposeAsync();
        Assert.Equal(1, await CountPrintersAsync());
        var error = await FailsAsync("Printer not found", () => own.GetLabelsAsync());
        Assert.Equal(HttpStatusCode.NotFound, error.Status);
        Assert.Equal("Printer not found", (string?)error.Details!["error"]);
        await Assert.ThrowsAsync<InvalidOperationException>(() => printer.RemoveAsync());
    }

    [Fact]
    public async Task A_printer_that_cannot_start_is_not_left_behind()
    {
        var settings = new PrinterSettings { Host = "127.0.0.1", Port = await printer.GetPortAsync() };
        await FailsAsync("EADDRINUSE", () => ZplPrinter.CreateAsync(server.Http, settings, server.Url));
        Assert.Equal(1, await CountPrintersAsync());
    }

    [Theory]
    [InlineData("/api/printers")]
    [InlineData("/config")]
    [InlineData("/tcp/start")]
    public async Task A_printer_whose_creation_is_cancelled_is_not_left_behind(string path)
    {
        using var cancellation = new CancellationTokenSource();
        using var http = new HttpClient(new SpyHandler(request =>
        {
            if (request.RequestUri!.AbsolutePath.EndsWith(path)) cancellation.Cancel();
        }));
        await Assert.ThrowsAnyAsync<OperationCanceledException>(
            () => ZplPrinter.CreateAsync(http, Own(), server.Url, cancellationToken: cancellation.Token));
        Assert.Equal(1, await CountPrintersAsync());
    }

    [Fact]
    public async Task Waiting_can_be_cancelled()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        using var http = new HttpClient { BaseAddress = new($"http://{listener.LocalEndpoint}") };
        using var cancellation = new CancellationTokenSource();
        var waiting = new ZplPrinter(http).WaitForLabelAsync(cancellationToken: cancellation.Token);
        using var connection = await listener.AcceptTcpClientAsync();
        cancellation.Cancel();
        var error = await Assert.ThrowsAnyAsync<OperationCanceledException>(() => waiting);
        Assert.Equal(cancellation.Token, error.CancellationToken);
    }

    [Fact]
    public async Task A_shorter_timeout_of_the_http_client_is_reported()
    {
        using var http = new HttpClient(new StubHandler(async (_, token) =>
        {
            await Task.Delay(Timeout.Infinite, token);
            throw new InvalidOperationException();
        }))
        { Timeout = TimeSpan.FromMilliseconds(100) };
        var error = await FailsAsync("no answer after 0.1 s", () => new ZplPrinter(http).WaitForLabelAsync());
        Assert.Null(error.Status);
    }

    [Fact]
    public async Task An_emulator_that_is_not_there_is_reported_by_its_address()
    {
        var url = new Uri($"http://127.0.0.1:{Server.FreePort()}");
        await FailsAsync(
            $"Cannot reach the ZPL printer emulator at {url}",
            () => new ZplPrinter(server.Http, url).ReadyAsync(TimeSpan.Zero));
        Assert.Throws<ArgumentException>(() => new ZplPrinter(server.Http, new Uri("localhost:4000")));
    }

    [Fact]
    public async Task Waiting_until_the_emulator_is_ready_survives_refused_connections()
    {
        var requests = 0;
        using var http = new HttpClient(new StubHandler((_, _) => ++requests < 3
            ? throw new HttpRequestException("Connection refused")
            : Task.FromResult(new HttpResponseMessage { Content = new StringContent("{}") })));
        await new ZplPrinter(http).ReadyAsync();
        Assert.Equal(3, requests);
    }

    [Fact]
    public async Task An_emulator_that_stays_silent_is_given_up_when_the_time_is_over()
    {
        using var http = new HttpClient(new StubHandler(async (_, token) =>
        {
            await Task.Delay(Timeout.Infinite, token);
            return new();
        }));
        var waiting = Stopwatch.StartNew();
        await FailsAsync("no answer after 0.", () => new ZplPrinter(http).ReadyAsync(TimeSpan.FromSeconds(0.4)));
        Assert.True(waiting.Elapsed < TimeSpan.FromSeconds(3), $"It took {waiting.Elapsed}");
    }

    [Fact]
    public async Task Another_server_than_the_emulator_is_reported()
    {
        using var http = new HttpClient(new StubHandler((_, _) => Task.FromResult(
            new HttpResponseMessage(HttpStatusCode.BadGateway) { Content = new StringContent("<h1>Bad gateway</h1>") })));
        var error = await FailsAsync("is not a ZPL printer emulator", () => new ZplPrinter(http).ReadyAsync());
        Assert.Equal(HttpStatusCode.BadGateway, error.Status);
    }

    [Fact]
    public async Task Waiting_only_explains_a_timeout()
    {
        var error = await Assert.ThrowsAsync<ZplPrinterException>(() => printer.WaitForLabelsAsync(0));
        Assert.StartsWith("count must be a whole number", error.Message);
        Assert.Equal(HttpStatusCode.BadRequest, error.Status);
    }

    [Fact]
    public async Task A_label_is_checked_against_a_reference_image()
    {
        var folder = Directory.CreateTempSubdirectory("zpl-client-");
        var before = new[] { "CI", "UPDATE_LABELS" }.Select(name => (name, Environment.GetEnvironmentVariable(name)));
        var variables = before.ToArray();
        try
        {
            var file = Path.Combine(folder.FullName, "references", "order.png");
            string[] Files() =>
                Directory.GetFiles(Path.GetDirectoryName(file)!).Select(item => Path.GetFileName(item)).Order().ToArray();
            await printer.PrintAsync(Order(1) + Order(2));
            var labels = await printer.GetLabelsAsync();
            var (one, two) = (labels[0], labels[1]);

            Environment.SetEnvironmentVariable("UPDATE_LABELS", null);
            Environment.SetEnvironmentVariable("CI", "true");
            await FailsAsync("There is no reference image", () => one.MatchReferenceAsync(file));
            Environment.SetEnvironmentVariable("CI", null);
            await one.MatchReferenceAsync("references/order.png", caller: Path.Combine(folder.FullName, "Test.cs"));
            Assert.Equal(one.Png, File.ReadAllBytes(file));
            await one.MatchReferenceAsync(file);

            var error = await Assert.ThrowsAsync<ZplPrinterException>(() => two.MatchReferenceAsync(file));
            Assert.Matches(@"pixels \(\d+\.\d{3}%\) differ, see .*order\.diff\.png$", error.Message);
            Assert.Equal(["order.actual.png", "order.diff.png", "order.png"], Files());
            await two.MatchReferenceAsync(file, tolerance: 50);
            Assert.Equal(["order.png"], Files());

            Environment.SetEnvironmentVariable("UPDATE_LABELS", "1");
            await two.MatchReferenceAsync(file);
            Environment.SetEnvironmentVariable("UPDATE_LABELS", null);
            Assert.Null((await two.CompareAsync(File.ReadAllBytes(file))).Diff);

            await using var own = await CreateAsync();
            await own.PrintAsync(Order(2));
            var other = await own.WaitForLabelAsync();
            await FailsAsync("it is 812x1218 pixels instead of 406x203", () => other.MatchReferenceAsync(file));
        }
        finally
        {
            foreach (var (name, value) in variables) Environment.SetEnvironmentVariable(name, value);
            folder.Delete(recursive: true);
        }
    }

    [Fact]
    public async Task Barcodes_are_read_from_the_zpl_and_the_check_finds_those_that_cannot_be_scanned()
    {
        const string covered = "^XA^FO50,50^BY2^BCN,80,N^FDPACK-42^FS^FO110,40^GB20,100,20^FS^XZ";
        Assert.Empty(await printer.CheckAsync(Order(1)));
        var problem = Assert.Single(await printer.CheckAsync(covered));
        Assert.Equal(("warning", "^BC", 1), (problem.Severity, problem.Command, problem.Line));
        Assert.EndsWith("^FDPACK-42", covered[problem.Start..problem.End]);
        Assert.Empty(await printer.GetLabelsAsync());

        await printer.PrintAsync(covered);
        Assert.Equal(["PACK-42"], (await printer.WaitForLabelAsync(barcode: "PACK-42")).Barcodes);
    }

    [Fact]
    public async Task Text_with_accents_is_sent_as_utf_8()
    {
        await printer.PrintAsync("^XA^CI28^FO9,9^FDCrème & €^FS^XZ");
        await printer.WaitForLabelAsync(text: "Crème & €");
    }

    [Fact]
    public async Task An_emulator_with_a_password_only_answers_a_client_that_has_it()
    {
        const string password = "pässword: 1 €";
        await using var secured = new Server(password);
        await new ZplPrinter(server.Http, secured.Url, password: password).ReadyAsync();
        await using var own = await ZplPrinter.CreateAsync(server.Http, Own(), secured.Url, password);
        Assert.StartsWith("\u0002030,", await own.PrintAsync("~HS"));
        Assert.Null(server.Http.DefaultRequestHeaders.Authorization);

        foreach (var (wrong, message) in new[] { ("wrong", "refuses the password"), (null, "needs a password") })
        {
            var error = await FailsAsync(
                message, () => new ZplPrinter(server.Http, secured.Url, password: wrong).ReadyAsync());
            Assert.Equal(HttpStatusCode.Unauthorized, error.Status);
        }
    }
}
