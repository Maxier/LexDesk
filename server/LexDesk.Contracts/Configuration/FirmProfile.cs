namespace LexDesk.Contracts.Configuration;

public sealed class EditFirmProfile
{
    public int? Revision { get; init; }
    public string? Name { get; init; }
    public string? ShortName { get; init; }
    public string? Province { get; init; }
    public string? City { get; init; }
    public string? Address { get; init; }
    public string? NumberPrefix { get; init; }
    public string? AidCourt { get; init; }
    public string? CalculatorRegion { get; init; }
    public string[] Reset { get; init; } = [];
}

public sealed record FirmTemplate(string Key, string Filename, byte[] Content);
