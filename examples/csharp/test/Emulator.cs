using System.Net.Http.Json;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json.Nodes;

namespace SampleLabels.Tests;

public sealed record Field(string Type, string Data);

public sealed record Label(string Id, string Zpl, string Image, Field[] Fields)
{
    public IEnumerable<string> Texts => Fields.Where(item => item.Type == "text").Select(item => item.Data);
    public IEnumerable<string> Barcodes => Fields.Where(item => item.Type != "text").Select(item => item.Data);
}

/// <summary>The parts of the emulator's HTTP API that the tests need, for a printer of their own.</summary>
public sealed class Emulator : IAsyncLifetime
{
    private readonly HttpClient client = new() { BaseAddress = new Uri("http://localhost:4000/api/printers/") };
    private string id = "";

    public int Port { get; private set; }

    public async Task InitializeAsync()
    {
        var added = await CallAsync(HttpMethod.Post, "/api/printers", JsonContent.Create(new { name = "Samples" }));
        id = (string)added["printer"]!["id"]!;
        Port = int.Parse(added["printer"]!["port"]!.ToString());
        await ConfigureAsync(new { width = 50, height = 25, unit = "3", density = "12" });
        await CallAsync(HttpMethod.Post, $"{id}/tcp/start");
    }

    public async Task DisposeAsync()
    {
        await CallAsync(HttpMethod.Delete, id);
        client.Dispose();
    }

    public Task ConfigureAsync(object settings) => CallAsync(HttpMethod.Post, $"{id}/config", JsonContent.Create(settings));

    public Task ClearAsync() => CallAsync(HttpMethod.Delete, $"{id}/labels");

    /// <summary>The printed labels, oldest first. Waits up to 10 seconds until there are enough.</summary>
    public async Task<Label[]> WaitForLabelsAsync(int count)
    {
        var labels = await client.GetFromJsonAsync<Label[]>($"{id}/labels/wait?count={count}");
        return labels!.Reverse().ToArray();
    }

    public async Task<int> CountLabelsAsync() => (await CallAsync(HttpMethod.Get, $"{id}/labels")).AsArray().Count;

    /// <summary>What is wrong with the ZPL, such as a text that is cut off.</summary>
    public async Task<string> CheckAsync(string zpl)
    {
        var result = await CallAsync(HttpMethod.Post, $"{id}/check", new StringContent(zpl, Encoding.UTF8, "text/plain"));
        return string.Join('\n', result["problems"]!.AsArray().Select(problem => problem!["message"]));
    }

    /// <summary>Compares with an image in the folder labels, or replaces it if UPDATE_LABELS is set.</summary>
    public async Task AssertLooksLikeAsync(Label label, string name, [CallerFilePath] string caller = "")
    {
        var file = Path.Combine(Path.GetDirectoryName(caller)!, "labels", name);
        var image = Decode(label.Image);
        if (Environment.GetEnvironmentVariable("UPDATE_LABELS") is not null)
        {
            await File.WriteAllBytesAsync(file, image);
            return;
        }
        var reference = new ByteArrayContent(await File.ReadAllBytesAsync(file));
        reference.Headers.ContentType = new("image/png");
        var result = await CallAsync(HttpMethod.Post, $"{id}/labels/{label.Id}/compare", reference);
        if ((bool)result["match"]!) return;

        await File.WriteAllBytesAsync(Path.ChangeExtension(file, ".actual.png"), image);
        if (result["diff"] is { } diff) await File.WriteAllBytesAsync(Path.ChangeExtension(file, ".diff.png"), Decode((string)diff!));
        Assert.Fail($"The label does not look like {file}");
    }

    private static byte[] Decode(string dataUrl) => Convert.FromBase64String(dataUrl[(dataUrl.IndexOf(',') + 1)..]);

    private async Task<JsonNode> CallAsync(HttpMethod method, string path, HttpContent? content = null)
    {
        using var response = await client.SendAsync(new HttpRequestMessage(method, path) { Content = content });
        var answer = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, $"{method} {path}: {answer}");
        return JsonNode.Parse(answer)!;
    }
}
