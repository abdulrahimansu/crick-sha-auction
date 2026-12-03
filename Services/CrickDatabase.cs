using System.Text.Json;
using MongoDB.Bson;
using MongoDB.Bson.IO;
using MongoDB.Driver;

namespace CrickSha.Services;

/// <summary>
/// The MongoDB database that holds auctions, customer accounts and the owner's audit log.
/// Each auction, account and audit line is one document. The model classes are converted
/// to and from documents with the same JSON shape the app always used, so the rules stay the same.
/// </summary>
public sealed class CrickDatabase
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static readonly JsonWriterSettings RelaxedJson = new() { OutputMode = JsonOutputMode.RelaxedExtendedJson };

    public CrickDatabase(IConfiguration configuration)
    {
        var connection = configuration["Mongo:ConnectionString"];
        if (string.IsNullOrWhiteSpace(connection))
            throw new InvalidOperationException("Set Mongo:ConnectionString (environment variable Mongo__ConnectionString) to your MongoDB connection string.");
        var database = new MongoClient(connection).GetDatabase(configuration["Mongo:Database"] ?? "crickSha");
        Auctions = database.GetCollection<BsonDocument>("auctions");
        Accounts = database.GetCollection<BsonDocument>("accounts");
        Audit = database.GetCollection<BsonDocument>("audit");
    }

    public IMongoCollection<BsonDocument> Auctions { get; }
    public IMongoCollection<BsonDocument> Accounts { get; }
    public IMongoCollection<BsonDocument> Audit { get; }

    public static FilterDefinition<BsonDocument> IdFilter(string id) =>
        Builders<BsonDocument>.Filter.Eq("_id", id);

    /// <summary>Converts a model object to a document whose _id is the object's own id.</summary>
    public static BsonDocument ToDocument<T>(string id, T value)
    {
        var document = BsonDocument.Parse(JsonSerializer.Serialize(value, Json));
        document["_id"] = id;
        return document;
    }

    /// <summary>Converts a stored document back to the model object (the _id field is not part of the model).</summary>
    public static T FromDocument<T>(BsonDocument document)
    {
        document.Remove("_id");
        return JsonSerializer.Deserialize<T>(document.ToJson(RelaxedJson), Json)!;
    }
}
