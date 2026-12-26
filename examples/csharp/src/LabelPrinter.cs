using System.Net.Sockets;
using System.Text;

namespace SampleLabels;

public sealed class PrinterException(string message, Exception? inner = null) : Exception(message, inner);

/// <summary>Sends labels to a Zebra printer in the network, and waits until they are printed.</summary>
public sealed class LabelPrinter(string host, int port)
{
    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(5);
    private static readonly TimeSpan PollInterval = TimeSpan.FromMilliseconds(100);

    /// <summary>
    /// Returns once every label is out of the printer, because nobody may leave with a tube that has none.
    /// Throws if that takes longer than <paramref name="patience"/>. The printer keeps the rest and prints it later.
    /// </summary>
    public async Task PrintAsync(string zpl, TimeSpan patience)
    {
        try
        {
            using var client = new TcpClient();
            using var connecting = new CancellationTokenSource(Timeout);
            await client.ConnectAsync(host, port, connecting.Token);
            var stream = client.GetStream();
            await stream.WriteAsync(Encoding.UTF8.GetBytes(zpl));

            var end = DateTime.UtcNow + patience;
            while (true)
            {
                var status = await ReadStatusAsync(stream);
                if (status.IsIdle) return;
                if (DateTime.UtcNow > end)
                {
                    throw new PrinterException($"Not everything is printed yet: {status.Problem ?? "still printing"}");
                }
                await Task.Delay(PollInterval);
            }
        }
        catch (Exception error) when (error is IOException or SocketException or OperationCanceledException)
        {
            throw new PrinterException($"The connection to the printer failed: {error.Message}", error);
        }
    }

    private sealed record Status(bool IsIdle, string? Problem);

    // The reply to ~HS has three lines, each between STX and ETX
    private static async Task<Status> ReadStatusAsync(NetworkStream stream)
    {
        await stream.WriteAsync("~HS"u8.ToArray());
        using var waiting = new CancellationTokenSource(Timeout);
        var reply = new StringBuilder();
        var buffer = new byte[256];
        while (reply.ToString().Count(character => character == '\x03') < 3)
        {
            var length = await stream.ReadAsync(buffer, waiting.Token);
            if (length == 0) throw new IOException("the printer closed it");
            reply.Append(Encoding.ASCII.GetString(buffer, 0, length));
        }

        var lines = reply.ToString().Split('\x03').Select(line => line.Trim('\r', '\n', '\x02').Split(',')).ToArray();
        var (first, second) = (lines[0], lines[1]);
        var problem = first[1] == "1" ? "no paper"
            : first[2] == "1" ? "paused"
            : second[2] == "1" ? "head open"
            : second[3] == "1" ? "no ribbon"
            : null;
        // Formats that wait, and labels that are left of the current one
        return new Status(int.Parse(first[4]) == 0 && int.Parse(second[8]) == 0, problem);
    }
}
