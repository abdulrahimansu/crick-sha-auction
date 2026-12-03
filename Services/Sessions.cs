using System.Security.Claims;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;

namespace CrickSha.Services;

/// <summary>Helpers for the cookie session used by the owner (admin) and customer accounts.</summary>
public static class Sessions
{
    public const string Owner = "owner";
    public const string Customer = "customer";

    public static Task SignIn(HttpContext http, string role, string id, string name)
    {
        var identity = new ClaimsIdentity(new[]
        {
            new Claim(ClaimTypes.NameIdentifier, id),
            new Claim(ClaimTypes.Name, name),
            new Claim(ClaimTypes.Role, role)
        }, CookieAuthenticationDefaults.AuthenticationScheme);
        return http.SignInAsync(CookieAuthenticationDefaults.AuthenticationScheme,
            new ClaimsPrincipal(identity), new AuthenticationProperties { IsPersistent = false });
    }

    public static string? Role(ClaimsPrincipal user) =>
        user.Identity?.IsAuthenticated == true ? user.FindFirst(ClaimTypes.Role)?.Value : null;

    public static string? Id(ClaimsPrincipal user) =>
        user.Identity?.IsAuthenticated == true ? user.FindFirst(ClaimTypes.NameIdentifier)?.Value : null;
}

/// <summary>In-memory "N requests per window" limiter, used for the public registration form.</summary>
public sealed class RateLimiter
{
    private readonly object gate = new();
    private readonly Dictionary<string, List<DateTimeOffset>> hits = new();

    public bool Allow(string key, int limit, TimeSpan window)
    {
        lock (gate)
        {
            var now = DateTimeOffset.UtcNow;
            if (hits.Count > 5000)
                foreach (var stale in hits.Where(item => item.Value.Count == 0 || item.Value[^1] < now - window).Select(item => item.Key).ToList())
                    hits.Remove(stale);
            if (!hits.TryGetValue(key, out var list)) hits[key] = list = [];
            list.RemoveAll(time => time < now - window);
            if (list.Count >= limit) return false;
            list.Add(now);
            return true;
        }
    }
}

/// <summary>Simple in-memory brake on repeated failed sign-ins.</summary>
public sealed class LoginThrottle
{
    private readonly object gate = new();
    private readonly Dictionary<string, (int Fails, DateTimeOffset Until)> entries = new();

    public bool Blocked(string key)
    {
        lock (gate) return entries.TryGetValue(key, out var entry) && entry.Until > DateTimeOffset.UtcNow;
    }

    public void Fail(string key, int limit)
    {
        lock (gate)
        {
            var now = DateTimeOffset.UtcNow;
            if (entries.Count > 5000)
                foreach (var stale in entries.Where(item => item.Value.Until < now && item.Value.Fails == 0).Select(item => item.Key).ToList())
                    entries.Remove(stale);
            entries.TryGetValue(key, out var entry);
            int fails = entry.Fails + 1;
            entries[key] = fails >= limit ? (0, now.AddMinutes(5)) : (fails, entry.Until);
        }
    }

    public void Reset(string key)
    {
        lock (gate) entries.Remove(key);
    }
}
