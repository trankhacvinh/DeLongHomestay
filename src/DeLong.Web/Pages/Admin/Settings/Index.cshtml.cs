using System.Security.Claims;
using System.Text.Json;
using DeLong.Web.Common.Security;
using DeLong.Web.Common.Operations;
using DeLong.Web.Features.Notifications;
using DeLong.Web.Features.Operations;
using DeLong.Web.Features.Housekeeping;
using DeLong.Web.Features.Rooms;
using DeLong.Web.Features.CustomerAccounts;
using DeLong.Web.Features.Payments;
using DeLong.Web.Features.Messenger;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.RazorPages;

namespace DeLong.Web.Pages.Admin.Settings;

[Authorize(Policy = "ManageRooms")]
public sealed class IndexModel(
    RoomService roomService,
    HousekeepingService housekeepingService,
    NotificationSettingsService notificationSettingsService,
    CustomerAccountSettingsService customerAccountSettingsService,
    Pay2SSettingsService pay2SSettingsService,
    SePaySettingsService sePaySettingsService,
    CurrentPropertyService currentPropertyService,
    MessengerSettingsService messengerSettingsService,
    StoragePaths storagePaths) : PageModel
{
    public Guid PropertyId { get; private set; }
    public string PageDataJson { get; private set; } = "{}";

    public async Task<IActionResult> OnGetAsync(Guid? propertyId, CancellationToken cancellationToken)
    {
        var property = await currentPropertyService.ResolveAsync(User, propertyId, cancellationToken);
        if (property is null) return Forbid();

        PropertyId = property.Id;
        var rooms = await roomService.GetAllAsync(PropertyId, cancellationToken);
        var housekeepingSettings = await housekeepingService.GetSettingsAsync(PropertyId, cancellationToken);
        var notificationSettings = await notificationSettingsService.GetAsync(PropertyId, cancellationToken);
        var customerAccountSettings = await customerAccountSettingsService.GetAsync(PropertyId, cancellationToken);
        var pay2SSettings = await pay2SSettingsService.GetAsync(PropertyId, cancellationToken);
        IReadOnlyList<SePayBranchSummary> sePayBranches = Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var userId)
            ? await sePaySettingsService.ListBranchesAsync(userId, cancellationToken)
            : [];
        PageDataJson = JsonSerializer.Serialize(
            new
            {
                propertyId = PropertyId,
                propertyName = property.Name,
                rooms,
                housekeepingSettings,
                notificationSettings,
                customerAccountSettings
                ,pay2SSettings
                ,sePaySettings = await sePaySettingsService.GetAsync(PropertyId, cancellationToken)
                ,sePayBranches
                ,residenceDeclarationLink = await new ResidenceDeclarationLinkStore(storagePaths).GetAsync(PropertyId, cancellationToken)
                ,messengerSettings = await messengerSettingsService.GetAsync(PropertyId, cancellationToken)
            },
            new JsonSerializerOptions(JsonSerializerDefaults.Web));
        return Page();
    }
}
