using CrickSha.Services;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Mvc;

namespace CrickSha.Controllers;

/// <summary>Customer sign-in and the customer's own dashboard data.</summary>
[ApiController]
[Route("api/account")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class AccountController(AccountStore accounts, LoginThrottle throttle, IConfiguration configuration) : ControllerBase
{
    public sealed record LoginRequest(string? Username, string? Password);

    private string WhatsApp => new((configuration["Admin:WhatsApp"] ?? "").Where(char.IsDigit).ToArray());

    [HttpGet("me")]
    public IActionResult Me()
    {
        var role = Sessions.Role(User);
        if (role == Sessions.Owner)
            return Ok(new { signedIn = true, role = "owner", whatsapp = WhatsApp });
        var account = role == Sessions.Customer ? accounts.Get(Sessions.Id(User) ?? "") : null;
        if (account is null || account.Disabled)
            return Ok(new { signedIn = false, disabled = account?.Disabled == true, whatsapp = WhatsApp });
        return Ok(new { signedIn = true, role = "customer", whatsapp = WhatsApp, account = accounts.Describe(account) });
    }

    [HttpPost("login")]
    public async Task<IActionResult> Login(LoginRequest request)
    {
        var username = (request.Username ?? "").Trim().ToLowerInvariant();
        var ip = HttpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown";
        string userKey = ip + "|" + username;
        if (throttle.Blocked(userKey) || throttle.Blocked(ip))
            return StatusCode(429, new { error = "Too many sign-in attempts. Please wait a few minutes and try again." });

        var account = accounts.Authenticate(username, request.Password ?? "");
        if (account is null)
        {
            throttle.Fail(userKey, 5);
            throttle.Fail(ip, 20);
            return Unauthorized(new { error = "Incorrect username or password." });
        }
        if (account.Disabled)
            return StatusCode(403, new { error = "This account is disabled. Please contact admin." });

        throttle.Reset(userKey);
        await Sessions.SignIn(HttpContext, Sessions.Customer, account.Id, account.DisplayName);
        return Ok(new { signedIn = true });
    }

    [HttpPost("logout")]
    public async Task<IActionResult> Logout()
    {
        await HttpContext.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
        return Ok(new { signedIn = false });
    }
}
