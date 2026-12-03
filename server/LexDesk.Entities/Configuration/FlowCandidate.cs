namespace LexDesk.Entities.Configuration;

public sealed class FlowCandidate
{
    public Guid RoleId { get; set; }
    public Guid UserId { get; set; }
    public bool SameTeam { get; set; }
}
