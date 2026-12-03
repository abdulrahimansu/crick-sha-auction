using System.Security.Cryptography;
using System.Text.RegularExpressions;
using CrickSha.Models;
using MongoDB.Bson;
using MongoDB.Driver;

namespace CrickSha.Services;

/// <summary>
/// Customer accounts issued by the owner. Accounts and the audit log live in MongoDB (see CrickDatabase).
/// Passwords are stored as salted PBKDF2 hashes.
/// </summary>
public sealed class AccountStore(AuctionStore auctions, CrickDatabase database)
{
    private readonly object gate = new();
    private const string PasswordAlphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private const int Iterations = 120_000;
    private static readonly string DummyHash = Hash("not-a-real-password");

    // ---- Customer sign-in -------------------------------------------------------------------

    /// <summary>Returns the account when the credentials are right, otherwise null.</summary>
    public Account? Authenticate(string username, string password)
    {
        lock (gate)
        {
            var account = LoadAll().Find(item => item.Username.Equals(username, StringComparison.OrdinalIgnoreCase));
            bool valid = Verify(account?.PasswordHash ?? DummyHash, password);
            return valid ? account : null;
        }
    }

    public Account? Get(string id)
    {
        lock (gate) return LoadAll().Find(item => item.Id == id);
    }

    /// <summary>Creates the customer's one-and-only auction, if their account still has one available.</summary>
    public CreatedAuction StartAuction(string accountId)
    {
        lock (gate)
        {
            var list = LoadAll();
            var account = list.Find(item => item.Id == accountId)
                ?? throw new KeyNotFoundException("This account no longer exists.");
            Require(!account.Disabled, "This account is disabled. Please contact admin.");
            Require(account.Credits > 0, "Your account has no auction available. Please contact admin to renew.");
            var created = auctions.Create(false, account.Id, account.ValidityDays);
            account.Credits--;
            account.Auctions.Add(created.Id);
            SaveAll(list);
            Audit(account.Username, "created auction", created.Id);
            return created;
        }
    }

    // ---- Owner (admin) operations -----------------------------------------------------------

    public object ListForAdmin()
    {
        lock (gate) return LoadAll().OrderByDescending(item => item.CreatedAt).Select(Describe).ToArray();
    }

    public object Create(string? displayName, string? phone, string? username, int? validityDays, int? credits)
    {
        lock (gate)
        {
            var list = LoadAll();
            var name = (displayName ?? "").Trim();
            Require(name.Length is > 0 and <= 80, "Enter the customer name (up to 80 characters).");
            var contact = (phone ?? "").Trim();
            Require(contact.Length <= 30, "The phone number is too long.");
            var login = (username ?? "").Trim().ToLowerInvariant();
            if (login.Length == 0)
            {
                do login = "cust" + RandomNumberGenerator.GetInt32(10000, 99999);
                while (list.Any(item => item.Username == login));
            }
            Require(Regex.IsMatch(login, "^[a-z0-9._-]{3,30}$"), "Username must be 3–30 letters, numbers, dots, dashes or underscores.");
            Require(!list.Any(item => item.Username == login), "That username is already taken.");
            int days = validityDays ?? 3;
            int allowed = credits ?? 1;
            Require(days is >= 1 and <= 60, "The auction window must be between 1 and 60 days.");
            Require(allowed is >= 1 and <= 20, "Allowed auctions must be between 1 and 20.");

            string password = NewPassword();
            var account = new Account
            {
                Username = login, DisplayName = name, Phone = contact,
                PasswordHash = Hash(password), ValidityDays = days, Credits = allowed
            };
            list.Add(account);
            SaveAll(list);
            Audit("owner", "created account", account.Username);
            return new { account = Describe(account), password };
        }
    }

    /// <summary>Approve a renewal: gives the account another auction (and optionally a new window).</summary>
    public object Renew(string id, int? validityDays)
    {
        lock (gate)
        {
            var list = LoadAll();
            var account = Find(list, id);
            if (validityDays is { } days)
            {
                Require(days is >= 1 and <= 60, "The auction window must be between 1 and 60 days.");
                account.ValidityDays = days;
            }
            Require(account.Credits < 20, "This account already has the maximum number of auctions available.");
            account.Credits++;
            SaveAll(list);
            Audit("owner", "renewed account (+1 auction)", account.Username);
            return Describe(account);
        }
    }

    public object SetDisabled(string id, bool disabled)
    {
        lock (gate)
        {
            var list = LoadAll();
            var account = Find(list, id);
            account.Disabled = disabled;
            SaveAll(list);
            Audit("owner", disabled ? "disabled account" : "enabled account", account.Username);
            return Describe(account);
        }
    }

    public object ResetPassword(string id)
    {
        lock (gate)
        {
            var list = LoadAll();
            var account = Find(list, id);
            string password = NewPassword();
            account.PasswordHash = Hash(password);
            SaveAll(list);
            Audit("owner", "reset password", account.Username);
            return new { account = Describe(account), password };
        }
    }

    public void Delete(string id)
    {
        lock (gate)
        {
            var list = LoadAll();
            var account = Find(list, id);
            Require(account.Auctions.Count == 0, "Accounts that have created an auction are kept for the record. Disable the account instead.");
            list.Remove(account);
            SaveAll(list);
            Audit("owner", "deleted account", account.Username);
        }
    }

    /// <summary>The most recent audit lines, newest first.</summary>
    public string[] RecentAudit(int count)
    {
        lock (gate)
        {
            return database.Audit.Find(Builders<BsonDocument>.Filter.Empty)
                .Sort(Builders<BsonDocument>.Sort.Descending("_id"))
                .Limit(count)
                .ToList()
                .Select(line => $"{line["at"].AsString}Z  {line["actor"].AsString}  {line["action"].AsString}  {line["target"].AsString}")
                .ToArray();
        }
    }

    public void Audit(string actor, string action, string target)
    {
        static string Clean(string value) => value.ReplaceLineEndings(" ");
        lock (gate)
        {
            database.Audit.InsertOne(new BsonDocument
            {
                { "at", DateTimeOffset.UtcNow.ToString("yyyy-MM-dd HH:mm:ss") },
                { "actor", Clean(actor) },
                { "action", Clean(action) },
                { "target", Clean(target) }
            });
        }
    }

    // ---- Views ------------------------------------------------------------------------------

    /// <summary>Account details for the customer dashboard and the admin list (includes host tokens for the account's own auctions).</summary>
    public object Describe(Account account)
    {
        var summaries = account.Auctions.Select(auctions.Summary).OfType<AuctionSummary>().ToList();
        return new
        {
            account.Id, account.Username, account.DisplayName, account.Phone,
            account.Credits, account.ValidityDays, account.Disabled, account.CreatedAt,
            status = StatusOf(account, summaries),
            canCreate = !account.Disabled && account.Credits > 0,
            auctions = summaries
        };
    }

    private static string StatusOf(Account account, List<AuctionSummary> summaries)
    {
        if (account.Disabled) return "Disabled";
        if (account.Credits > 0) return "Ready";
        return summaries.Any(item => !item.Locked) ? "In progress" : "Expired";
    }

    // ---- Storage and helpers ----------------------------------------------------------------

    private List<Account> LoadAll() =>
        database.Accounts.Find(Builders<BsonDocument>.Filter.Empty).ToList()
            .Select(CrickDatabase.FromDocument<Account>)
            .ToList();

    /// <summary>Saves the given accounts and removes any stored account that is no longer in the list.</summary>
    private void SaveAll(List<Account> list)
    {
        foreach (var account in list)
            database.Accounts.ReplaceOne(CrickDatabase.IdFilter(account.Id), CrickDatabase.ToDocument(account.Id, account),
                new ReplaceOptions { IsUpsert = true });
        database.Accounts.DeleteMany(Builders<BsonDocument>.Filter.Nin("_id", list.Select(account => account.Id).ToList()));
    }

    private static Account Find(List<Account> list, string id) =>
        list.Find(item => item.Id == id) ?? throw new KeyNotFoundException("Account not found.");

    private static void Require(bool condition, string message)
    {
        if (!condition) throw new InvalidOperationException(message);
    }

    private static string NewPassword()
    {
        var chars = new char[10];
        for (int i = 0; i < chars.Length; i++) chars[i] = PasswordAlphabet[RandomNumberGenerator.GetInt32(PasswordAlphabet.Length)];
        return new string(chars);
    }

    private static string Hash(string password)
    {
        var salt = RandomNumberGenerator.GetBytes(16);
        var hash = Rfc2898DeriveBytes.Pbkdf2(password, salt, Iterations, HashAlgorithmName.SHA256, 32);
        return $"v1.{Iterations}.{Convert.ToBase64String(salt)}.{Convert.ToBase64String(hash)}";
    }

    private static bool Verify(string stored, string password)
    {
        var parts = stored.Split('.');
        if (parts.Length != 4 || parts[0] != "v1" || !int.TryParse(parts[1], out int iterations)) return false;
        var salt = Convert.FromBase64String(parts[2]);
        var expected = Convert.FromBase64String(parts[3]);
        var actual = Rfc2898DeriveBytes.Pbkdf2(password, salt, iterations, HashAlgorithmName.SHA256, expected.Length);
        return CryptographicOperations.FixedTimeEquals(actual, expected);
    }
}
