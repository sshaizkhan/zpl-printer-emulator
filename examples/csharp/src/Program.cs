using SampleLabels;

// Usage: dotnet run --project src [tubes] [host] [port]
var tubes = args.Length > 0 ? int.Parse(args[0]) : 2;
var printer = new LabelPrinter(args.ElementAtOrDefault(1) ?? "localhost", int.Parse(args.ElementAtOrDefault(2) ?? "9100"));
var sample = new Sample("S26-004711", "Zoë Lindström", new DateOnly(1984, 3, 9), DateTime.Now, "BLOOD COUNT", tubes);
try
{
    await printer.PrintAsync(SampleLabel.Create(sample), patience: TimeSpan.FromSeconds(10));
    Console.WriteLine($"{tubes} labels printed");
    return 0;
}
catch (Exception error) when (error is PrinterException or ArgumentException)
{
    Console.Error.WriteLine(error.Message);
    return 1;
}
