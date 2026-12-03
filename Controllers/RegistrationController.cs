using CrickSha.Models;
using CrickSha.Services;
using Microsoft.AspNetCore.Mvc;

namespace CrickSha.Controllers;

/// <summary>
/// Public player registration. The link the organizer shares carries a private key that is
/// sent in the X-Registration-Key header; players do not need an account.
/// </summary>
[ApiController]
[Route("api/register")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class RegistrationController(AuctionStore store, RateLimiter limiter) : ControllerBase
{
    private string? Key => Request.Headers["X-Registration-Key"].FirstOrDefault();

    [HttpGet("{id}")]
    public IActionResult Info(string id) => Run(() => store.RegistrationInfo(id, Key));

    [HttpPost("{id}")]
    public IActionResult Register(string id, RegistrationRequest request)
    {
        var ip = HttpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown";
        if (!limiter.Allow("register|" + ip, 12, TimeSpan.FromHours(1)))
            return StatusCode(429, new { error = "Too many registrations from this connection. Please try again later." });
        return Run(() => store.Register(id, Key, request));
    }

    private IActionResult Run(Func<object> action)
    {
        try { return Ok(action()); }
        catch (KeyNotFoundException ex) { return NotFound(new { error = ex.Message }); }
        catch (InvalidOperationException ex) { return Conflict(new { error = ex.Message }); }
    }
}
