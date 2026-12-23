using System.Text.Json;
using DeLong.Web.Common.Security;
using DeLong.Web.Features.Bookings;
using DeLong.Web.Features.Rooms;
using DeLong.Web.Features.Operations;
using DeLong.Web.Common.Operations;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.RazorPages;

namespace DeLong.Web.Pages.Admin.Bookings;

public sealed class IndexModel(
    BookingService bookingService,
    RoomService roomService,
    CurrentPropertyService currentPropertyService,
    StoragePaths storagePaths) : PageModel
{
    public Guid PropertyId { get; private set; }
    public string PageDataJson { get; private set; } = "{}";

    public bool IsAllScope { get; private set; }
    public IReadOnlyList<CurrentPropertyDto> Properties { get; private set; } = [];

    /// <summary>Days of history the list loads by default (plus every booking that still owes money).</summary>
    public const int RecentDays = 60;
    public DateTime? LoadedSinceUtc { get; private set; }

    public async Task<IActionResult> OnGetAsync(Guid? propertyId, string? scope, string? history, CancellationToken cancellationToken)
    {
        var property = await currentPropertyService.ResolveAsync(User, propertyId, cancellationToken);
        if (property is null) return Forbid();

        PropertyId = property.Id;
        // "Tất cả chi nhánh": list the bookings of every branch this account is assigned to. Each booking
        // keeps its own propertyId, so the detail and payment dialogs act on the booking's own branch.
        var accessible = await currentPropertyService.GetAccessibleAsync(User, cancellationToken);
        var effectiveScope = AdminBranchView.EffectiveScope(HttpContext, scope, PropertyId);
        IsAllScope = string.Equals(effectiveScope, AdminBranchView.All, StringComparison.OrdinalIgnoreCase) && accessible.Count > 1;
        AdminBranchView.Mark(this, IsAllScope);
        IReadOnlyList<CurrentPropertyDto> targets = IsAllScope ? accessible : [property];
        Properties = targets;

        // Default: the last RecentDays days + anything still owing; ?history=all loads everything.
        var loadAll = string.Equals(history, "all", StringComparison.OrdinalIgnoreCase);
        LoadedSinceUtc = loadAll ? null : DateTime.UtcNow.Date.AddDays(-RecentDays);
        var bookings = new List<BookingDto>();
        var rooms = new List<RoomDto>();
        foreach (var target in targets)
        {
            bookings.AddRange(LoadedSinceUtc is { } since
                ? await bookingService.GetRecentAndOutstandingAsync(target.Id, since, cancellationToken)
                : await bookingService.GetAllAsync(target.Id, null, null, cancellationToken));
            rooms.AddRange(await roomService.GetAllAsync(target.Id, cancellationToken));
        }
        if (IsAllScope) bookings = bookings.OrderBy(x => x.CheckInUtc).ToList();
        var colors = await new BookingCalendarDisplaySettingsStore(storagePaths).GetAsync(PropertyId, cancellationToken);
        ViewData["BookingDisplayColors"] = BookingDisplayColors.ForSettings(colors);
        PageDataJson = JsonSerializer.Serialize(
            new
            {
                propertyId = PropertyId,
                propertyName = property.Name,
                timeZoneId = property.TimeZoneId,
                isAllScope = IsAllScope,
                loadedSinceUtc = LoadedSinceUtc,
                properties = targets.Select(x => new { x.Id, x.Code, x.Name }),
                bookings,
                rooms
            },
            new JsonSerializerOptions(JsonSerializerDefaults.Web));
        return Page();
    }
}
