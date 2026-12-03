using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using CrickSha.Models;
using MongoDB.Bson;
using MongoDB.Driver;

namespace CrickSha.Services;

public sealed record CreatedAuction(string Id, string Token, object State);

public sealed record AuctionSummary(
    string Id, string Name, string Sport, bool Demo, bool Completed, bool Locked,
    DateTimeOffset? CreatedAt, DateTimeOffset? ExpiresAt, DateTimeOffset? CompletedAt, string HostToken);

public sealed class AuctionStore(CrickDatabase database)
{
    private readonly object gate = new();
    private static readonly string[] Colors = ["#8b5cf6", "#22c8f6", "#f5aa4d", "#f16c96", "#50d6a1", "#8296ff"];

    public CreatedAuction Create(bool demo, string? accountId = null, int validityDays = 0)
    {
        lock (gate)
        {
            var now = DateTimeOffset.UtcNow;
            var room = new Auction
            {
                Demo = demo, AccountId = accountId, CreatedAt = now,
                RegistrationToken = Guid.NewGuid().ToString("N")
            };
            if (!demo && validityDays > 0) room.ExpiresAt = now.AddDays(validityDays);
            if (demo)
            {
                string[] names = ["Muscat Mavericks", "Sohar Strikers", "Seeb Super Kings", "Nizwa Titans"];
                room.Teams.AddRange(names.Select((name, i) => new Team { Name = name, Color = Colors[i] }));
                room.Players.AddRange(new[]
                {
                    new Player { Name = "Arjun Menon", Club = "Muscat XI", BattingStyle = "Right-hand bat", BowlingStyle = "Right-arm off spin", Icon = true },
                    new Player { Name = "Omar Al Lawati", Club = "Coastal XI", BattingStyle = "Right-hand bat", BowlingStyle = "Right-arm fast" },
                    new Player { Name = "Rizwan Ahmed", Club = "Capital XI", BattingStyle = "Left-hand bat", BowlingStyle = "Does not bowl" },
                    new Player { Name = "Sameer Khan", Club = "Sohar XI", BattingStyle = "Right-hand bat", BowlingStyle = "Does not bowl" },
                    new Player { Name = "Fahad Al Harthy", Club = "Nizwa XI", BattingStyle = "Left-hand bat", BowlingStyle = "Left-arm orthodox" },
                    new Player { Name = "Nikhil Thomas", Club = "Seeb XI", BattingStyle = "Right-hand bat", BowlingStyle = "Right-arm medium" }
                });
                room.ActivePlayer = room.Players[0].Id;
            }
            else
            {
                room.Settings = new Settings { Name = "New Tournament", Sport = "", Presenter = "", Place = "", Currency = "OMR" };
            }
            Save(room);
            return new CreatedAuction(room.Id, room.HostToken, View(room, room.HostToken));
        }
    }

    /// <summary>Lightweight description of an auction for account dashboards. Null if it no longer exists.</summary>
    public AuctionSummary? Summary(string id)
    {
        lock (gate)
        {
            try
            {
                var room = Load(id);
                return new AuctionSummary(room.Id, room.Settings.Name, room.Settings.Sport, room.Demo,
                    room.Completed, IsLocked(room), room.CreatedAt, room.ExpiresAt, room.CompletedAt, room.HostToken);
            }
            catch (KeyNotFoundException) { return null; }
        }
    }

    /// <summary>An auction is read-only once it is finished or its time window has ended.</summary>
    private static bool IsLocked(Auction room) =>
        room.Completed || (room.ExpiresAt is { } end && DateTimeOffset.UtcNow > end);

    public object? Read(string id, string? token, long? since)
    {
        lock (gate)
        {
            // Polling clients usually have the latest revision already, so check it without loading the whole auction.
            if (since is { } known && RevisionOf(id) == known) return null;
            return View(Load(id), token);
        }
    }

    public object Change(string id, string? token, AuctionCommand command)
    {
        lock (gate)
        {
            var room = Load(id);
            bool host = token == room.HostToken;
            var ownTeam = room.Teams.Find(team => team.Token == token);
            if (!host && (ownTeam is null || command.Action != "bid"))
                throw new UnauthorizedAccessException();
            Require(!IsLocked(room), room.Completed
                ? "This auction has finished and is read-only. Please contact admin to run a new auction."
                : "This auction's time window has ended and it is read-only. Please contact admin to run a new auction.");
            Require(command.Revision == room.Revision, "The auction changed. Check the updated state and try again.");
            if (command.Action == "bid")
                PlaceBid(room, host ? command.TeamId : ownTeam!.Id, command.PlayerId, command.Amount);
            else
                ApplyHostCommand(room, command);
            room.Revision++;
            Save(room);
            return View(room, token);
        }
    }

    private static void ApplyHostCommand(Auction room, AuctionCommand command)
    {
        var settings = room.Settings;
        switch (command.Action)
        {
            case "settings":
                var next = command.Settings ?? throw new InvalidOperationException("Settings are required.");
                ValidateSettings(room, next);
                room.Settings = next;
                break;
            case "team":
                var draftTeam = command.Team ?? throw new InvalidOperationException("Enter team details.");
                var team = room.Teams.Find(item => item.Id == draftTeam.Id);
                if (team is null)
                {
                    Require(room.Teams.Count < settings.TeamCount, "The configured team limit has been reached.");
                    team = new Team();
                    room.Teams.Add(team);
                }
                team.Name = Clean(draftTeam.Name, 70, true);
                var color = draftTeam.Color ?? "";
                Require(Regex.IsMatch(color, "^#[0-9a-fA-F]{6}$"), "Choose a valid team color.");
                team.Color = color;
                break;
            case "deleteTeam":
                Require(!room.Players.Any(player => player.SoldTo == command.TeamId)
                    && !room.Bids.Any(bid => bid.TeamId == command.TeamId), "Teams with auction activity cannot be removed.");
                room.Teams.RemoveAll(team => team.Id == command.TeamId);
                break;
            case "player":
                var draftPlayer = command.Player ?? throw new InvalidOperationException("Enter player details.");
                var player = room.Players.Find(item => item.Id == draftPlayer.Id);
                if (player is null)
                {
                    Require(room.Players.Count < settings.PlayerCount, "The configured player limit has been reached.");
                    player = new Player();
                    room.Players.Add(player);
                }
                Require(player.Status != "Sold" && player.Id != room.ActivePlayer,
                    "Finish the current lot before editing it. Sold profiles preserve the auction record.");
                Require(!draftPlayer.Icon || room.Players.Count(item => item.Icon && item.Id != player.Id) < settings.IconCount,
                    "The configured icon player limit has been reached.");
                player.Name = Clean(draftPlayer.Name, 80, true);
                player.Club = Clean(draftPlayer.Club, 80, false);
                player.Place = Clean(draftPlayer.Place, 80, false);
                player.BattingStyle = Clean(draftPlayer.BattingStyle, 60, false);
                player.BowlingStyle = Clean(draftPlayer.BowlingStyle, 60, false);
                player.Phone = CleanPhone(room, draftPlayer.Phone, player.Id, false);
                player.Photo = Image(draftPlayer.Photo);
                player.Icon = draftPlayer.Icon;
                break;
            case "deletePlayer":
                // Host correction tool: a player can be removed even after being sold (the team gets the budget and place back).
                Require(room.ActivePlayer != command.PlayerId, "Close the live lot before removing this player.");
                room.Players.RemoveAll(player => player.Id == command.PlayerId);
                room.Registrations.RemoveAll(item => item.PlayerId == command.PlayerId);
                room.Results.RemoveAll(result => result.PlayerId == command.PlayerId);
                room.Bids.RemoveAll(bid => bid.PlayerId == command.PlayerId);
                break;
            case "resetPlayer":
                // Host correction tool: make a sold, held or unsold player "unbid" again, as if never auctioned.
                Require(room.ActivePlayer != command.PlayerId, "Close the live lot before resetting this player.");
                var resetting = room.Players.Find(item => item.Id == command.PlayerId)
                    ?? throw new InvalidOperationException("That player no longer exists.");
                resetting.Status = "Available";
                resetting.SoldTo = null;
                resetting.SoldFor = 0;
                room.Results.RemoveAll(result => result.PlayerId == resetting.Id);
                room.Bids.RemoveAll(bid => bid.PlayerId == resetting.Id);
                break;
            case "registration":
                room.RegistrationOpen = command.Open ?? throw new InvalidOperationException("Choose whether registration is open.");
                break;
            case "start":
                Require(room.ActivePlayer is null, "Finish or hold the current lot first.");
                var queued = room.Players.Find(item => item.Id == command.PlayerId && item.Status != "Sold");
                Require(queued is not null, "Choose an available, held, or unsold player.");
                queued!.Status = "Available";
                room.ActivePlayer = queued.Id;
                break;
            case "hold":
            case "unsold":
            case "sold":
                CloseLot(room, command.PlayerId, command.Action);
                break;
            case "finish":
                Require(room.ActivePlayer is null, "Sell, hold, or close the current lot before finishing the auction.");
                room.Completed = true;
                room.CompletedAt = DateTimeOffset.UtcNow;
                break;
            default:
                throw new InvalidOperationException("Unknown auction action.");
        }
    }

    private static void PlaceBid(Auction room, string? teamId, string? playerId, long amount)
    {
        var player = Active(room, playerId);
        var team = room.Teams.Find(item => item.Id == teamId);
        Require(team is not null, "Select a team.");
        var top = CurrentBid(room, player.Id);
        var settings = room.Settings;
        var opening = player.BasePrice ?? (player.Icon ? settings.IconBasePrice : settings.BasePrice);
        long minimum = top is null ? opening : top.Amount + settings.Increment;
        Require(top?.TeamId != teamId, "This team is already leading.");
        Require(amount >= minimum && amount <= 1_000_000_000, $"The minimum bid is {minimum:N0}.");
        var roster = room.Players.Where(item => item.SoldTo == teamId).ToArray();
        Require(roster.Length < settings.RosterSize, "This team's roster is full.");
        Require(!player.Icon || roster.Count(item => item.Icon) < settings.IconLimit, "This team has reached its icon limit.");
        Require(amount <= settings.Budget - roster.Sum(item => item.SoldFor), "This bid exceeds the remaining team budget.");
        room.Bids.Add(new Bid(player.Id, team!.Id, amount, DateTimeOffset.UtcNow));
    }

    private static Bid? CurrentBid(Auction room, string playerId)
    {
        var lastResult = room.Results.FindLast(result => result.PlayerId == playerId);
        return room.Bids.FindLast(bid => bid.PlayerId == playerId && (lastResult is null || bid.At > lastResult.At));
    }

    private static Player Active(Auction room, string? playerId)
    {
        Require(room.ActivePlayer is not null && room.ActivePlayer == playerId, "This lot is no longer active.");
        return room.Players.Single(player => player.Id == playerId);
    }

    private static void CloseLot(Auction room, string? playerId, string action)
    {
        var player = Active(room, playerId);
        var bid = CurrentBid(room, player.Id);
        if (action == "sold")
        {
            Require(bid is not null, "A player needs a valid bid before being sold.");
            player.SoldTo = bid!.TeamId;
            player.SoldFor = bid.Amount;
        }
        if (action == "unsold") Require(bid is null, "Hold the lot first to clear its active bids.");
        player.Status = action switch { "sold" => "Sold", "hold" => "Held", _ => "Unsold" };
        room.Results.Add(new Result(player.Id, player.Status, player.SoldTo, player.SoldFor, DateTimeOffset.UtcNow));
        room.ActivePlayer = null;
    }

    private static void ValidateSettings(Auction room, Settings settings)
    {
        settings.Name = Clean(settings.Name, 90, true);
        settings.Sport = Clean(settings.Sport, 55, false);
        settings.Presenter = Clean(settings.Presenter, 80, false);
        settings.Place = Clean(settings.Place, 100, false);
        settings.Date = Clean(settings.Date, 30, false);
        Require(settings.Date.Length == 0 || DateTime.TryParseExact(settings.Date, "yyyy-MM-dd'T'HH:mm",
            CultureInfo.InvariantCulture, DateTimeStyles.None, out _), "Enter a valid event date and time.");
        settings.Currency = Clean(settings.Currency, 8, true);
        settings.Logo = Image(settings.Logo);
        Require(settings.TeamCount >= room.Teams.Count && settings.TeamCount is >= 1 and <= 64, "Team count must be 1–64 and cover the teams already registered.");
        Require(settings.PlayerCount >= room.Players.Count && settings.PlayerCount is >= 1 and <= 500, "Player count must be 1–500 and cover registered players.");
        Require(settings.IconCount >= room.Players.Count(player => player.Icon) && settings.IconCount <= settings.PlayerCount, "Icon count must cover registered icons and fit within the player count.");
        Require(settings.RosterSize is >= 1 and <= 500 && settings.IconLimit >= 0 && settings.IconLimit <= settings.RosterSize, "Check the roster size and icon limit.");
        Require(new[] { settings.BasePrice, settings.IconBasePrice, settings.Budget, settings.Increment }
            .All(amount => amount is > 0 and <= 1_000_000_000), "Prices, budget, and increment must be positive whole numbers.");
        Require(settings.BasePrice <= settings.Budget && settings.IconBasePrice <= settings.Budget, "Base prices must fit within the team budget.");
        foreach (var team in room.Teams)
        {
            var roster = room.Players.Where(player => player.SoldTo == team.Id).ToArray();
            var lead = room.ActivePlayer is null ? null : CurrentBid(room, room.ActivePlayer);
            var leading = lead?.TeamId == team.Id;
            Require(roster.Length + (leading ? 1 : 0) <= settings.RosterSize &&
                roster.Count(player => player.Icon) + (leading && room.Players.Any(player => player.Id == room.ActivePlayer && player.Icon) ? 1 : 0) <= settings.IconLimit &&
                roster.Sum(player => player.SoldFor) + (leading ? lead!.Amount : 0) <= settings.Budget,
                "New limits must cover completed sales and the leading bid.");
        }
    }

    private static object View(Auction room, string? token)
    {
        bool host = token == room.HostToken;
        var teamId = room.Teams.Find(team => team.Token == token)?.Id;
        return new
        {
            room.Id, room.Demo, room.Revision, room.Settings,
            players = host ? room.Players : room.Players.Select(player => player.WithoutContact()).ToList(),
            room.ActivePlayer, room.Results,
            room.Completed, room.CompletedAt, room.ExpiresAt, locked = IsLocked(room),
            registration = host ? new
            {
                open = room.RegistrationOpen, token = room.RegistrationToken,
                count = room.Registrations.Count, status = RegistrationStatus(room)
            } : null,
            role = host ? "host" : teamId is null ? "spectator" : "team",
            teamId,
            teams = room.Teams.Select(team => new { team.Id, team.Name, team.Color, token = host ? team.Token : null }),
            currentBid = room.ActivePlayer is null ? null : CurrentBid(room, room.ActivePlayer),
            bids = room.ActivePlayer is null ? [] : room.Bids.Where(bid =>
            {
                var last = room.Results.FindLast(result => result.PlayerId == room.ActivePlayer);
                return bid.PlayerId == room.ActivePlayer && (last is null || bid.At > last.At);
            }).TakeLast(12).Reverse().ToArray()
        };
    }

    /// <summary>Why public player registration is closed right now, or null when it is open.</summary>
    private static string? RegistrationStatus(Auction room)
    {
        if (IsLocked(room)) return "This tournament has finished, so registration is closed.";
        if (!room.RegistrationOpen) return "Registration is closed by the organizer.";
        if (room.ActivePlayer is not null || room.Results.Count > 0)
            return "Registration closed because the auction has started.";
        if (room.Players.Count >= room.Settings.PlayerCount)
            return "Registration is full. All player places have been taken.";
        return null;
    }

    private static Auction RegistrationRoom(Auction room, string? key)
    {
        var expected = room.RegistrationToken ?? "";
        if (expected.Length == 0 || !CryptographicOperations.FixedTimeEquals(
                Encoding.UTF8.GetBytes(expected), Encoding.UTF8.GetBytes(key ?? "")))
            throw new KeyNotFoundException("This registration link is not valid.");
        return room;
    }

    /// <summary>What the public registration page shows. The key must match the room's registration link.</summary>
    public object RegistrationInfo(string id, string? key)
    {
        lock (gate)
        {
            var room = RegistrationRoom(Load(id), key);
            var settings = room.Settings;
            var closed = RegistrationStatus(room);
            return new
            {
                settings.Name, settings.Sport, settings.Presenter, settings.Place, settings.Date, settings.Logo,
                open = closed is null, message = closed,
                spotsLeft = Math.Max(0, settings.PlayerCount - room.Players.Count)
            };
        }
    }

    /// <summary>A player registers themselves; they appear straight away in the tournament's player pool.</summary>
    public object Register(string id, string? key, RegistrationRequest request)
    {
        lock (gate)
        {
            var room = RegistrationRoom(Load(id), key);
            var closed = RegistrationStatus(room);
            Require(closed is null, closed ?? "");
            Require(request.Consent, "Please agree to the use of your details and photo in the auction.");
            var name = Clean(request.Name, 80, true);
            var phone = CleanPhone(room, request.Phone, null, true);
            var player = new Player
            {
                Name = name,
                Club = Clean(request.Club, 80, false),
                Place = Clean(request.Place, 80, false),
                BattingStyle = Clean(request.BattingStyle, 60, false),
                BowlingStyle = Clean(request.BowlingStyle, 60, false),
                Phone = phone,
                Photo = Image(request.Photo)
            };
            room.Players.Add(player);
            room.Registrations.Add(new Registration { PlayerId = player.Id, Phone = phone, At = DateTimeOffset.UtcNow });
            room.Revision++;
            Save(room);
            return new { registered = true, name = player.Name };
        }
    }

    private long RevisionOf(string id)
    {
        if (!Guid.TryParseExact(id, "N", out _)) throw new KeyNotFoundException("This auction link does not exist.");
        var document = database.Auctions.Find(CrickDatabase.IdFilter(id))
            .Project<BsonDocument>(Builders<BsonDocument>.Projection.Include("revision").Exclude("_id"))
            .FirstOrDefault() ?? throw new KeyNotFoundException("This auction link does not exist.");
        return document["revision"].ToInt64();
    }

    private Auction Load(string id)
    {
        if (!Guid.TryParseExact(id, "N", out _)) throw new KeyNotFoundException("This auction link does not exist.");
        var document = database.Auctions.Find(CrickDatabase.IdFilter(id)).FirstOrDefault()
            ?? throw new KeyNotFoundException("This auction link does not exist.");
        var room = CrickDatabase.FromDocument<Auction>(document);
        if (string.IsNullOrEmpty(room.RegistrationToken))
        {
            // Auctions created before player registration existed get their link the first time they are opened.
            room.RegistrationToken = Guid.NewGuid().ToString("N");
            Save(room);
        }
        return room;
    }

    private void Save(Auction room) =>
        database.Auctions.ReplaceOne(CrickDatabase.IdFilter(room.Id), CrickDatabase.ToDocument(room.Id, room),
            new ReplaceOptions { IsUpsert = true });

    private static void Require(bool condition, string message)
    {
        if (!condition) throw new InvalidOperationException(message);
    }

    /// <summary>Validates a contact number. A number can belong to only one player in a tournament.</summary>
    private static string CleanPhone(Auction room, string? value, string? exceptPlayerId, bool required)
    {
        var phone = (value ?? "").Trim();
        if (phone.Length == 0)
        {
            Require(!required, "Enter your contact number.");
            return "";
        }
        Require(Regex.IsMatch(phone, @"^\+?[0-9][0-9 \-()]{5,19}$"), "Enter a valid contact number (6–20 digits).");
        var digits = new string(phone.Where(char.IsDigit).ToArray());
        Require(!room.Players.Any(item => item.Id != exceptPlayerId && new string(item.Phone.Where(char.IsDigit).ToArray()) == digits),
            "This contact number is already used by another player.");
        return phone;
    }

    private static string Clean(string? value, int max, bool required)
    {
        var text = value?.Trim() ?? "";
        Require(text.Length <= max && (!required || text.Length > 0), $"Enter a value within {max} characters.");
        return text;
    }

    private static string Image(string? value)
    {
        var image = value ?? "";
        Require(image.Length <= 360_000 && (image.Length == 0 ||
            Regex.IsMatch(image, @"^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$")),
            "Choose a JPG, PNG, or WebP image within the upload limit.");
        return image;
    }
}
