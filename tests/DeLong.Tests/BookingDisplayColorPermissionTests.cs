using Xunit;
using System.Security.Claims;
using DeLong.Web.Features.Bookings;

namespace DeLong.Tests;

public sealed class BookingDisplayColorPermissionTests
{
    private static ClaimsPrincipal User(params string[] roles) =>
        new(new ClaimsIdentity(roles.Select(role => new Claim(ClaimTypes.Role, role)), "test"));

    [Fact]
    public void Only_admin_and_manager_choose_a_manual_calendar_colour()
    {
        Assert.True(BookingDisplayColors.CanChoose(User("Admin")));
        Assert.True(BookingDisplayColors.CanChoose(User("Manager")));
        Assert.False(BookingDisplayColors.CanChoose(User("Staff")));
        Assert.False(BookingDisplayColors.CanChoose(User("Viewer")));
    }

    [Fact]
    public void Staff_requests_drop_the_manual_colour_and_the_form_hides_it()
    {
        var root = FindRoot();
        var endpoints = File.ReadAllText(Path.Combine(root, "src/DeLong.Web/Features/Bookings/BookingEndpoints.cs"));
        Assert.Contains("if (!BookingDisplayColors.CanChoose(user)) request.DisplayColor = null;", endpoints, StringComparison.Ordinal);
        Assert.Contains("if (!BookingDisplayColors.CanChoose(user)) request.UpdateDisplayColor = false;", endpoints, StringComparison.Ordinal);
        var partial = File.ReadAllText(Path.Combine(root, "src/DeLong.Web/Pages/Shared/_BookingDisplayColor.cshtml"));
        Assert.Contains("BookingDisplayColors.CanChoose(User)", partial, StringComparison.Ordinal);
    }

    private static string FindRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "src", "DeLong.Web"))) dir = dir.Parent;
        return dir?.FullName ?? throw new DirectoryNotFoundException("repo root");
    }
}
