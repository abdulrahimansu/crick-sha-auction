namespace CrickSha.Models;

public sealed class Settings
{
    public string Name { get; set; } = "Crick Sha Premier League";
    public string Sport { get; set; } = "Cricket";
    public string Presenter { get; set; } = "Crick Sha Sports Club";
    public string Date { get; set; } = "";
    public string Place { get; set; } = "Muscat, Oman";
    public string Logo { get; set; } = "";
    public string Currency { get; set; } = "OMR";
    public int TeamCount { get; set; } = 4;
    public int PlayerCount { get; set; } = 24;
    public int IconCount { get; set; } = 4;
    public int RosterSize { get; set; } = 6;
    public int IconLimit { get; set; } = 1;
    public long BasePrice { get; set; } = 100;
    public long IconBasePrice { get; set; } = 250;
    public long Budget { get; set; } = 5000;
    public long Increment { get; set; } = 50;
}

public sealed class Team
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string Name { get; set; } = "";
    public string Color { get; set; } = "#8b5cf6";
    public string Token { get; set; } = Guid.NewGuid().ToString("N");
}

public sealed class Player
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string Name { get; set; } = "";
    public string Club { get; set; } = "";
    public string Place { get; set; } = "";
    public string BattingStyle { get; set; } = "";
    public string BowlingStyle { get; set; } = "";
    /// <summary>Private contact number. Only the host ever receives it.</summary>
    public string Phone { get; set; } = "";
    public string Photo { get; set; } = "";
    public bool Icon { get; set; }
    public long? BasePrice { get; set; }
    public string Status { get; set; } = "Available";
    public string? SoldTo { get; set; }
    public long SoldFor { get; set; }

    /// <summary>A copy without the private contact number, for teams and spectators.</summary>
    public Player WithoutContact() { var copy = (Player)MemberwiseClone(); copy.Phone = ""; return copy; }
}

/// <summary>Private contact details for a player who registered through the public link (host-only).</summary>
public sealed class Registration
{
    public string PlayerId { get; set; } = "";
    public string Phone { get; set; } = "";
    public DateTimeOffset At { get; set; } = DateTimeOffset.UtcNow;
}

public sealed class RegistrationRequest
{
    public string? Name { get; set; }
    public string? Phone { get; set; }
    public string? Club { get; set; }
    public string? Place { get; set; }
    public string? BattingStyle { get; set; }
    public string? BowlingStyle { get; set; }
    public string? Photo { get; set; }
    public bool Consent { get; set; }
}

public sealed record Bid(string PlayerId, string TeamId, long Amount, DateTimeOffset At);
public sealed record Result(string PlayerId, string Status, string? TeamId, long Amount, DateTimeOffset At);

public sealed class Auction
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string HostToken { get; set; } = Guid.NewGuid().ToString("N");
    public long Revision { get; set; }
    public bool Demo { get; set; }
    public string? AccountId { get; set; }
    public DateTimeOffset? CreatedAt { get; set; }
    public DateTimeOffset? ExpiresAt { get; set; }
    public bool Completed { get; set; }
    public DateTimeOffset? CompletedAt { get; set; }
    public string? RegistrationToken { get; set; }
    public bool RegistrationOpen { get; set; } = true;
    public List<Registration> Registrations { get; set; } = [];
    public Settings Settings { get; set; } = new();
    public List<Team> Teams { get; set; } = [];
    public List<Player> Players { get; set; } = [];
    public string? ActivePlayer { get; set; }
    public List<Bid> Bids { get; set; } = [];
    public List<Result> Results { get; set; } = [];
}

public sealed class AuctionCommand
{
    public string Action { get; set; } = "";
    public string? PlayerId { get; set; }
    public string? TeamId { get; set; }
    public long Amount { get; set; }
    public long Revision { get; set; }
    public Settings? Settings { get; set; }
    public bool? Open { get; set; }
    public Player? Player { get; set; }
    public Team? Team { get; set; }
}
