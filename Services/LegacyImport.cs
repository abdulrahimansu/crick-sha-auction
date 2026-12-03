using System.Text.Json;
using CrickSha.Models;
using MongoDB.Bson;
using MongoDB.Driver;

namespace CrickSha.Services;

/// <summary>
/// One-time import of the old file storage (App_Data: <id>.json auctions, accounts.json, admin-audit.log)
/// into MongoDB. Set Mongo:ImportFrom to the App_Data folder, start the app once, then remove the setting.
/// Existing MongoDB documents are never overwritten, so running it again is harmless.
/// </summary>
public static class LegacyImport
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public static void Run(CrickDatabase database, string folder)
    {
        if (!Directory.Exists(folder)) throw new DirectoryNotFoundException($"Import folder not found: {folder}");

        int auctions = 0, accounts = 0, audit = 0;

        foreach (var file in Directory.GetFiles(folder, "*.json"))
        {
            var id = Path.GetFileNameWithoutExtension(file);
            if (!Guid.TryParseExact(id, "N", out _)) continue; // accounts.json and anything else that is not an auction
            var document = BsonDocument.Parse(File.ReadAllText(file));
            document.Remove("_id");
            if (InsertIfMissing(database.Auctions, id, document)) auctions++;
        }

        var accountsFile = Path.Combine(folder, "accounts.json");
        if (File.Exists(accountsFile))
        {
            var list = JsonSerializer.Deserialize<List<Account>>(File.ReadAllText(accountsFile), Json) ?? [];
            foreach (var account in list)
                if (InsertIfMissing(database.Accounts, account.Id, CrickDatabase.ToDocument(account.Id, account)))
                    accounts++;
        }

        var auditFile = Path.Combine(folder, "admin-audit.log");
        if (File.Exists(auditFile) && database.Audit.CountDocuments(Builders<BsonDocument>.Filter.Empty) == 0)
        {
            // Lines look like: "2026-12-03 10:00:00Z  owner  signed in  127.0.0.1"
            foreach (var line in File.ReadLines(auditFile))
            {
                var parts = line.Split("  ", 4);
                if (parts.Length < 4) continue;
                database.Audit.InsertOne(new BsonDocument
                {
                    { "at", parts[0].TrimEnd('Z') }, { "actor", parts[1] }, { "action", parts[2] }, { "target", parts[3] }
                });
                audit++;
            }
        }

        Console.WriteLine($"Import from {folder}: {auctions} auctions, {accounts} accounts, {audit} audit lines added to MongoDB.");
    }

    private static bool InsertIfMissing(IMongoCollection<BsonDocument> collection, string id, BsonDocument document)
    {
        if (collection.CountDocuments(CrickDatabase.IdFilter(id)) > 0) return false;
        document["_id"] = id;
        collection.InsertOne(document);
        return true;
    }
}
