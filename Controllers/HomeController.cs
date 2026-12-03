using Microsoft.AspNetCore.Mvc;

namespace CrickSha.Controllers;

public sealed class HomeController : Controller
{
    public IActionResult Index() => View();

    [HttpGet("/register")]
    public IActionResult Register() => View();

    [HttpGet("/admin")]
    public IActionResult Admin() => View();
}
