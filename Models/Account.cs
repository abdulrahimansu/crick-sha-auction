namespace CrickSha.Models;

/// <summary>
/// A customer account issued by the owner. Each account may run a limited number of auctions
/// (Credits). When the auction is finished, or its time window ends, the account is "Expired"
/// until the owner renews it from the admin panel.
/// </summary>
public sealed class Account
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string Username { get; set; } = "";
    public string DisplayName { get; set; } = "";
    public string Phone { get; set; } = "";
    public string PasswordHash { get; set; } = "";
    public bool Disabled { get; set; }
    /// <summary>How many more auctions this account is allowed to create.</summary>
    public int Credits { get; set; } = 1;
    /// <summary>How many days an auction created by this account stays open before it locks.</summary>
    public int ValidityDays { get; set; } = 3;
    public List<string> Auctions { get; set; } = [];
    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;
}
