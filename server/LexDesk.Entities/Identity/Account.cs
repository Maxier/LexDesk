namespace LexDesk.Entities.Identity;

public sealed class Account
{
    public Guid Id { get; set; }
    public Guid FirmId { get; set; }
    public string Username { get; set; } = "";
    public string DisplayName { get; set; } = "";
    public string PasswordHash { get; set; } = "";
    public Guid SecurityStamp { get; set; }
    public bool Enabled { get; set; }
}
