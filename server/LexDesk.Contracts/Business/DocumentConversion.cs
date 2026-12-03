namespace LexDesk.Contracts.Business;

public sealed record DocumentConversion(Guid Id, string SourceName, string ResultName, DateTime CreatedAt, string? Error);
