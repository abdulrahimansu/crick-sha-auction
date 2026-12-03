using System.Security.Cryptography;
using System.Text;
using CrickSha.Services;
using Microsoft.AspNetCore.Mvc;

namespace CrickSha.Controllers;

/// <summary>Owner-only API: issue customer accounts, renew them, disable them, and review activity.</summary>
[ApiController]
[Route("api/admin")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class AdminController(AccountStore accounts, LoginThrottle throttle, IConfiguration configuration) : ControllerBase
{
    public sealed record LoginRequest(string? Username, string? Password);
    public sealed record CreateRequest(string? DisplayName, string? Phone, string? Username, int? ValidityDays, int? Credits);
    public sealed record RenewRequest(int? ValidityDays);
    public sealed record DisabledRequest(bool Disabled);

    private bool IsOwner => Sessions.Role(User) == Sessions.Owner;

    [HttpPost("login")]
    public async Task<IActionResult> Login(LoginRequest request)
    {
        string? expectedUser = configuration["Admin:Username"];
        string? expectedPassword = configuration["Admin:Password"];
        if (string.IsNullOrEmpty(expectedUser) || string.IsNullOrEmpty(expectedPassword))
            return StatusCode(503, new { error = "The owner account is not set up. Set Admin:Username and Admin:Password on the server." });

        var ip = HttpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown";
        string key = "admin|" + ip;
        if (throttle.Blocked(key))
            return StatusCode(429, new { error = "Too many sign-in attempts. Please wait a few minutes and try again." });

        bool valid = Same(expectedUser, request.Username) & Same(expectedPassword, request.Password);
        if (!valid)
        {
            throttle.Fail(key, 5);
            return Unauthorized(new { error = "Incorrect owner username or password." });
        }

        throttle.Reset(key);
        await Sessions.SignIn(HttpContext, Sessions.Owner, "owner", "Owner");
        accounts.Audit("owner", "signed in", ip);
        return Ok(new { signedIn = true });
    }

    [HttpGet("me")]
    public IActionResult Me() => Ok(new { signedIn = IsOwner });

    [HttpGet("accounts")]
    public IActionResult List() => Run(accounts.ListForAdmin);

    [HttpGet("audit")]
    public IActionResult Audit() => Run(() => accounts.RecentAudit(40));

    [HttpPost("accounts")]
    public IActionResult Create(CreateRequest request) =>
        Run(() => accounts.Create(request.DisplayName, request.Phone, request.Username, request.ValidityDays, request.Credits));

    [HttpPost("accounts/{id}/renew")]
    public IActionResult Renew(string id, RenewRequest request) => Run(() => accounts.Renew(id, request.ValidityDays));

    [HttpPost("accounts/{id}/disabled")]
    public IActionResult Disabled(string id, DisabledRequest request) => Run(() => accounts.SetDisabled(id, request.Disabled));

    [HttpPost("accounts/{id}/password")]
    public IActionResult ResetPassword(string id) => Run(() => accounts.ResetPassword(id));

    [HttpDelete("accounts/{id}")]
    public IActionResult Delete(string id) => Run(() => { accounts.Delete(id); return new { deleted = true }; });

    private IActionResult Run(Func<object> action)
    {
        if (!IsOwner) return Unauthorized(new { error = "Owner sign-in required." });
        try { return Ok(action()); }
        catch (KeyNotFoundException ex) { return NotFound(new { error = ex.Message }); }
        catch (InvalidOperationException ex) { return Conflict(new { error = ex.Message }); }
    }

    private static bool Same(string expected, string? actual) => CryptographicOperations.FixedTimeEquals(
        SHA256.HashData(Encoding.UTF8.GetBytes(expected)), SHA256.HashData(Encoding.UTF8.GetBytes(actual ?? "")));
}
