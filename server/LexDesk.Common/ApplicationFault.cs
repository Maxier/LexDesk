namespace LexDesk.Common;

public enum FaultKind
{
    InvalidInput,
    Forbidden,
    NotFound,
    Unavailable,
    Conflict
}

public sealed class ApplicationFault(FaultKind kind, string message) : Exception(message)
{
    public FaultKind Kind { get; } = kind;
}
