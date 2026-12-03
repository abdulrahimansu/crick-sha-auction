using CrickSha.Services;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.HttpOverrides;

var builder = WebApplication.CreateBuilder(args);
// Behind a cloud host (Azure App Service etc.) the visitor's real IP arrives in X-Forwarded-For.
// Trust that header from the platform's proxy (the last entry, ForwardLimit 1) so rate limits are per visitor.
builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    options.ForwardLimit = 1;
    options.KnownNetworks.Clear();
    options.KnownProxies.Clear();
});
builder.Services.AddControllersWithViews();
builder.Services.AddSingleton<CrickDatabase>();
builder.Services.AddSingleton<AuctionStore>();
builder.Services.AddSingleton<AccountStore>();
builder.Services.AddSingleton<LoginThrottle>();
builder.Services.AddSingleton<RateLimiter>();
builder.Services
    .AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)
    .AddCookie(options =>
    {
        options.Cookie.Name = "cricksha.session";
        options.Cookie.HttpOnly = true;
        options.Cookie.SameSite = SameSiteMode.Lax;
        options.Cookie.SecurePolicy = CookieSecurePolicy.SameAsRequest;
        options.ExpireTimeSpan = TimeSpan.FromHours(12);
        options.SlidingExpiration = true;
    });
builder.WebHost.ConfigureKestrel(options => options.Limits.MaxRequestBodySize = 1_000_000);
var app = builder.Build();

// Fails fast when the MongoDB connection string is missing. Optionally imports the old App_Data files once.
var database = app.Services.GetRequiredService<CrickDatabase>();
var importFrom = builder.Configuration["Mongo:ImportFrom"];
if (!string.IsNullOrWhiteSpace(importFrom))
    LegacyImport.Run(database, Path.GetFullPath(importFrom));

app.UseForwardedHeaders();
app.UseStaticFiles();
app.UseAuthentication();
app.MapControllerRoute("default", "{controller=Home}/{action=Index}/{id?}");
app.Run();
