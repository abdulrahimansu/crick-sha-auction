using CrickSha.Models;
using CrickSha.Services;
using Microsoft.AspNetCore.Mvc;

namespace CrickSha.Controllers;

[ApiController]
[Route("api/auctions")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
public sealed class AuctionController(AuctionStore store, AccountStore accounts) : ControllerBase
{
    private string? Token => Request.Headers["X-Auction-Key"].FirstOrDefault();

    /// <summary>
    /// Customers create their auction from a signed-in account (one auction per approval).
    /// Sample auctions are for the owner only.
    /// </summary>
    [HttpPost]
    public IActionResult Create([FromQuery] bool demo = false)
    {
        var role = Sessions.Role(User);
        try
        {
            if (demo)
            {
                if (role != Sessions.Owner)
                    return StatusCode(403, new { error = "Only the owner can create sample auctions." });
                return Ok(store.Create(true));
            }
            if (role != Sessions.Customer)
                return Unauthorized(new { error = "Please sign in with your account to create an auction." });
            return Ok(accounts.StartAuction(Sessions.Id(User)!));
        }
        catch (KeyNotFoundException ex) { return NotFound(new { error = ex.Message }); }
        catch (InvalidOperationException ex) { return Conflict(new { error = ex.Message }); }
    }

    [HttpGet("{id}")]
    public IActionResult Read(string id, [FromQuery] long? since) => Run(() => store.Read(id, Token, since));

    [HttpPost("{id}/commands")]
    public IActionResult Command(string id, AuctionCommand command) =>
        Run(() => store.Change(id, Token, command));

    private IActionResult Run(Func<object?> action)
    {
        try
        {
            var result = action();
            return result is null ? NoContent() : Ok(result);
        }
        catch (KeyNotFoundException ex) { return NotFound(new { error = ex.Message }); }
        catch (UnauthorizedAccessException) { return StatusCode(403, new { error = "Your access link does not allow this action." }); }
        catch (InvalidOperationException ex) { return Conflict(new { error = ex.Message }); }
    }
}
