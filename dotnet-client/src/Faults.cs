namespace ZplPrinterClient;

/// <summary>Faults to set (true) or to clear (false). Those that are null stay as they are.</summary>
public sealed record Faults
{
    internal static readonly Faults AllCleared = new()
    {
        Paused = false,
        PaperOut = false,
        HeadOpen = false,
        RibbonOut = false,
        HeadTooHot = false,
        MotorTooHot = false,
        CutterFault = false,
        PaperJam = false,
        RewindFault = false,
        Delay = TimeSpan.Zero,
        NoReply = false,
        DropAfter = 0,
    };

    public bool? Paused { get; init; }
    public bool? PaperOut { get; init; }
    public bool? HeadOpen { get; init; }
    public bool? RibbonOut { get; init; }
    public bool? HeadTooHot { get; init; }
    public bool? MotorTooHot { get; init; }
    public bool? CutterFault { get; init; }
    public bool? PaperJam { get; init; }
    public bool? RewindFault { get; init; }

    /// <summary>
    /// How long the printer waits before it handles what it received over TCP, at most 60 seconds. Zero is off.
    /// </summary>
    public TimeSpan? Delay { get; init; }

    /// <summary>Take what arrives over TCP, but never answer.</summary>
    public bool? NoReply { get; init; }

    /// <summary>Reset each TCP connection after this many bytes. 0 is off.</summary>
    public int? DropAfter { get; init; }

    // Some faults are reported by both ~HS and ~HQES
    internal Dictionary<string, object> ToSettings()
    {
        var settings = new Dictionary<string, object>();
        void Set(object? value, params string[] names)
        {
            if (value is null) return;
            foreach (var name in names) settings[name] = value;
        }

        Set(Paused, "zplPrinterPaused");
        Set(PaperOut, "zplPaperOut", "hqesMediaOut");
        Set(HeadOpen, "zplHeadOpen", "hqesHeadOpen");
        Set(RibbonOut, "zplRibbonOut", "hqesRibbonOut");
        Set(HeadTooHot, "zplHeadTooHot", "hqesPrintheadOverTemp");
        Set(MotorTooHot, "zplMotorOverheat", "hqesMotorOverTemp");
        Set(CutterFault, "zplCutterFault", "hqesCutterFault");
        Set(PaperJam, "zplPaperJam");
        Set(RewindFault, "zplRewindFault");
        Set(NoReply, "tcpNoReply");
        if (Delay is { } delay) Set(Math.Round(delay.TotalMilliseconds), "tcpDelay");
        Set(DropAfter, "tcpDropAfter");
        return settings;
    }
}
