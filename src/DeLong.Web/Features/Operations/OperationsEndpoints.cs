using System.Text.Json;
using DeLong.Web.Common.Operations;
using DeLong.Web.Common.Security;
using DeLong.Web.Data;
using DeLong.Web.Domain.Enums;
using DeLong.Web.Features.Bookings;
using DeLong.Web.Features.PublicBooking;
using DeLong.Web.Features.Site;
using DeLong.Web.Features.Pricing;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace DeLong.Web.Features.Operations;

public sealed record PublicAvailabilityRealtimeEvent(
    string Type,
    Guid RoomId,
    DateTime OccurredAtUtc);

public static class OperationsEndpoints
{
    public static IEndpointRouteBuilder MapOperationsEndpoints(this IEndpointRouteBuilder app)
    {
        // The stream itself is operational metadata only and is shared by Calendar/Bookings/Housekeeping.
        // AdminArea includes the Housekeeping role; the availability endpoint below remains ViewOperations-only.
        var admin = app.MapGroup("/api/admin/properties/{propertyId:guid}/operations")
            .RequireAuthorization("AdminArea")
            .AddEndpointFilter<PropertyAccessFilter>()
            .WithTags("Operations");

        admin.MapGet("/stream", StreamAsync);

        admin.MapGet("/booking-time-suggestions/rooms/{roomId:guid}", async (
            Guid propertyId, Guid roomId, string date, AppDbContext db, HttpContext context, CancellationToken ct) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            if (!DateOnly.TryParseExact(date, "yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.None, out var day) || day.Year is < 1900 or > 9998)
                return Results.Problem(detail: "Ngày gợi ý không hợp lệ.", statusCode: 400);
            try
            {
                var result = await new BookingTimeSuggestionService(db).GetAsync(propertyId, roomId, day, ct);
                return result is null ? Results.NotFound() : Results.Ok(result);
            }
            catch (ArgumentException)
            {
                return Results.Problem(detail: "Ngày giờ không hợp lệ trong múi giờ chi nhánh.", statusCode: 400);
            }
        }).RequireAuthorization("ViewOperations");

        // Price for the booking form: counts every ca the stay touches, the same way the guest website does.
        admin.MapGet("/booking-price-quote/rooms/{roomId:guid}", async (
            Guid propertyId, Guid roomId, DateTimeOffset from, DateTimeOffset to, Guid? rateId,
            AppDbContext db, PricingService pricingService, HttpContext context, CancellationToken ct) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            var (quote, error) = await new StaffBookingQuoteService(db, pricingService)
                .QuoteAsync(propertyId, roomId, rateId, from.UtcDateTime, to.UtcDateTime, ct);
            if (error is not null) return Results.Problem(detail: error, statusCode: 400);
            return quote is null ? Results.NoContent() : Results.Ok(quote);
        }).RequireAuthorization("ViewOperations");

        // Read-only check used by the booking form while staff pick times: which stays or room locks
        // overlap [from, to) for this room. It mirrors the save-time conflict rule (Held, Confirmed,
        // CheckedIn, Completed bookings and active room locks) so the warning appears before saving.
        admin.MapGet("/booking-conflicts/rooms/{roomId:guid}", async (
            Guid propertyId, Guid roomId, DateTimeOffset from, DateTimeOffset to, Guid? excludeBookingId,
            AppDbContext db, HttpContext context, CancellationToken ct) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            var fromUtc = from.UtcDateTime; var toUtc = to.UtcDateTime;
            if (toUtc <= fromUtc || toUtc - fromUtc > TimeSpan.FromDays(62))
                return Results.Problem(detail: "Khoảng thời gian không hợp lệ.", statusCode: 400);
            var bookings = await db.Bookings.AsNoTracking()
                .Where(x => x.PropertyId == propertyId && x.RoomId == roomId &&
                            DeLong.Web.Features.Bookings.BookingRules.OccupyingStatuses.Contains(x.Status) &&
                            (!excludeBookingId.HasValue || x.Id != excludeBookingId.Value) &&
                            x.CheckInUtc < toUtc && fromUtc < x.CheckOutUtc)
                .OrderBy(x => x.CheckInUtc)
                .Select(x => new BookingConflictDto(x.Id, x.Code, x.Customer.Name, x.CheckInUtc, x.CheckOutUtc, false, null))
                .Take(10).ToListAsync(ct);
            var locks = await db.RoomBookingBlocks.AsNoTracking()
                .Where(x => x.PropertyId == propertyId && x.RoomId == roomId && x.CancelledAtUtc == null && x.StartUtc < toUtc && fromUtc < x.EndUtc)
                .OrderBy(x => x.StartUtc)
                .Select(x => new BookingConflictDto(null, null, null, x.StartUtc, x.EndUtc, true, x.Reason))
                .Take(10).ToListAsync(ct);
            return Results.Ok(bookings.Concat(locks).OrderBy(x => x.StartUtc).ToList());
        }).RequireAuthorization("ViewOperations");

        admin.MapGet("/availability/rooms/{roomId:guid}", async (
            Guid propertyId,
            Guid roomId,
            [FromQuery] string from,
            [FromQuery] int? days,
            AppDbContext db,
            PublicPropertyResolver resolver,
            StoragePaths storagePaths,
            PricingService pricingService,
            CancellationToken cancellationToken) =>
        {
            if (!DateOnly.TryParse(from, out var startDate))
                return Results.ValidationProblem(new Dictionary<string, string[]>
                {
                    ["from"] = ["Ngày bắt đầu không hợp lệ."]
                });

            var service = new AvailabilityIntervalService(db, resolver, storagePaths, pricingService);
            var result = await service.GetAdminAsync(
                propertyId,
                roomId,
                startDate,
                Math.Clamp(days ?? 10, 1, 31),
                cancellationToken);
            return result is null ? Results.NotFound() : Results.Ok(result);
        }).RequireAuthorization("ViewOperations");

        admin.MapGet("/booking-calendar-settings", async (
            Guid propertyId,
            StoragePaths paths,
            CancellationToken cancellationToken) =>
            Results.Ok(await new BookingCalendarDisplaySettingsStore(paths).GetAsync(propertyId, cancellationToken)))
            .RequireAuthorization("ViewOperations");

        admin.MapPut("/booking-calendar-settings", async (
            Guid propertyId,
            UpdateBookingCalendarDisplaySettingsRequest request,
            StoragePaths paths,
            CancellationToken cancellationToken) =>
        {
            var (settings, error) = await new BookingCalendarDisplaySettingsStore(paths)
                .SaveAsync(propertyId, request, cancellationToken);
            return error is null
                ? Results.Ok(settings)
                : Results.ValidationProblem(new Dictionary<string, string[]> { ["colors"] = [error] });
        }).RequireAuthorization("ManageRooms").AddEndpointFilter<ApiAntiforgeryFilter>();

        admin.MapPut("/residence-declaration-link", async (
            Guid propertyId,
            UpdateResidenceDeclarationLinkRequest request,
            StoragePaths paths,
            CancellationToken cancellationToken) =>
        {
            var (link, error) = await new ResidenceDeclarationLinkStore(paths).SaveAsync(propertyId, request, cancellationToken);
            return error is null
                ? Results.Ok(link)
                : Results.ValidationProblem(new Dictionary<string, string[]> { ["url"] = [error] });
        }).RequireAuthorization("ManageRooms").AddEndpointFilter<ApiAntiforgeryFilter>();

        app.MapGet("/api/public/room-availability", async (
            [FromQuery] Guid? roomId,
            [FromQuery] string? room,
            [FromQuery] string from,
            [FromQuery] int? days,
            [FromQuery] string? siteSlug,
            AppDbContext db,
            PublicPropertyResolver resolver,
            StoragePaths storagePaths,
            PricingService pricingService,
            CancellationToken cancellationToken) =>
        {
            if (!DateOnly.TryParse(from, out var startDate))
                return Results.ValidationProblem(new Dictionary<string, string[]>
                {
                    ["from"] = ["Ngày bắt đầu không hợp lệ."]
                });

            var resolved = await ResolvePublicRoomAsync(roomId, room, siteSlug, db, resolver, cancellationToken);
            if (resolved is null)
            {
                if ((!roomId.HasValue || roomId.Value == Guid.Empty) && string.IsNullOrWhiteSpace(room))
                    return Results.ValidationProblem(new Dictionary<string, string[]>
                    {
                        ["room"] = ["Phòng không hợp lệ."]
                    });
                return Results.NotFound();
            }

            var service = new AvailabilityIntervalService(db, resolver, storagePaths, pricingService);
            var result = await service.GetPublicAsync(
                siteSlug,
                resolved.Value.RoomId,
                startDate,
                Math.Clamp(days ?? 10, 1, 14),
                cancellationToken);
            return result is null ? Results.NotFound() : Results.Ok(result);
        }).AllowAnonymous().WithTags("Public Availability");

        // Multi-room public calendar: one request per property per batch of days.
        app.MapGet("/api/public/rooms-availability", async (
            [FromQuery] string? roomIds,
            [FromQuery] string from,
            [FromQuery] int? days,
            [FromQuery] string? siteSlug,
            AppDbContext db,
            PublicPropertyResolver resolver,
            StoragePaths storagePaths,
            PricingService pricingService,
            CancellationToken cancellationToken) =>
        {
            if (!DateOnly.TryParse(from, out var startDate))
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["from"] = ["Ngày bắt đầu không hợp lệ."] });
            var ids = (roomIds ?? string.Empty)
                .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .Select(value => Guid.TryParse(value, out var id) ? id : Guid.Empty)
                .Where(id => id != Guid.Empty)
                .Distinct()
                .ToList();
            if (ids.Count == 0 || ids.Count > AvailabilityIntervalService.MaxRoomsPerPublicBatch)
                return Results.ValidationProblem(new Dictionary<string, string[]>
                {
                    ["roomIds"] = [$"Cần từ 1 đến {AvailabilityIntervalService.MaxRoomsPerPublicBatch} phòng."]
                });

            var service = new AvailabilityIntervalService(db, resolver, storagePaths, pricingService);
            var result = await service.GetPublicManyAsync(siteSlug, ids, startDate, Math.Clamp(days ?? 10, 1, 14), cancellationToken);
            return result is null ? Results.NotFound() : Results.Ok(new { rooms = result });
        }).AllowAnonymous().WithTags("Public Availability");

        app.MapGet("/api/public/room-availability/stream", async (
            HttpContext context,
            [FromQuery] Guid? roomId,
            [FromQuery] string? room,
            [FromQuery] string? siteSlug,
            AppDbContext db,
            PublicPropertyResolver resolver,
            CancellationToken cancellationToken) =>
        {
            var resolved = await ResolvePublicRoomAsync(roomId, room, siteSlug, db, resolver, cancellationToken);
            if (resolved is null)
            {
                context.Response.StatusCode = StatusCodes.Status404NotFound;
                return;
            }

            await PublicAvailabilityStreamAsync(
                context,
                resolved.Value.PropertyId,
                resolved.Value.RoomId,
                cancellationToken);
        }).AllowAnonymous().WithTags("Public Availability");

        app.MapCalendarOverviewEndpoints();
        return app;
    }

    private static async Task<(Guid PropertyId, Guid RoomId)?> ResolvePublicRoomAsync(
        Guid? roomId,
        string? room,
        string? siteSlug,
        AppDbContext db,
        PublicPropertyResolver resolver,
        CancellationToken cancellationToken)
    {
        var property = await resolver.ResolveAsync(siteSlug, cancellationToken);
        if (property is null) return null;

        var query = db.Rooms.AsNoTracking()
            .Where(x => x.PropertyId == property.Id && x.IsActive && x.IsPublished);

        Guid? resolvedRoomId = null;
        if (roomId.HasValue && roomId.Value != Guid.Empty)
        {
            resolvedRoomId = await query
                .Where(x => x.Id == roomId.Value)
                .Select(x => (Guid?)x.Id)
                .SingleOrDefaultAsync(cancellationToken);
        }
        else if (!string.IsNullOrWhiteSpace(room))
        {
            var key = room.Trim();
            // Code is the stable booking-facing identifier and takes precedence over a slug.
            resolvedRoomId = await query
                .Where(x => x.Code == key)
                .Select(x => (Guid?)x.Id)
                .SingleOrDefaultAsync(cancellationToken);
            if (!resolvedRoomId.HasValue)
            {
                resolvedRoomId = await query
                    .Where(x => x.Slug == key)
                    .Select(x => (Guid?)x.Id)
                    .SingleOrDefaultAsync(cancellationToken);
            }
        }

        return resolvedRoomId.HasValue ? (property.Id, resolvedRoomId.Value) : null;
    }

    private static async Task StreamAsync(
        HttpContext context,
        Guid propertyId,
        IServiceScopeFactory scopeFactory,
        StoragePaths storagePaths,
        CancellationToken cancellationToken)
    {
        context.Response.StatusCode = StatusCodes.Status200OK;
        context.Response.ContentType = "text/event-stream";
        context.Response.Headers.CacheControl = "no-cache, no-store";
        context.Response.Headers.Append("X-Accel-Buffering", "no");
        await context.Response.WriteAsync("retry: 2000\n\n", cancellationToken);
        await context.Response.Body.FlushAsync(cancellationToken);

        using var subscription = OperationsRealtimeBroker.Shared.Subscribe(propertyId);
        var jsonOptions = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        while (!cancellationToken.IsCancellationRequested)
        {

            var waitForEvent = subscription.Reader.WaitToReadAsync(cancellationToken).AsTask();
            var heartbeat = Task.Delay(TimeSpan.FromSeconds(5), cancellationToken);
            var completed = await Task.WhenAny(waitForEvent, heartbeat);
            if (completed == heartbeat)
            {
                await context.Response.WriteAsync(": keep-alive\n\n", cancellationToken);
                await context.Response.Body.FlushAsync(cancellationToken);
                continue;
            }

            if (!await waitForEvent) break;
            while (subscription.Reader.TryRead(out var evt))
            {
                var json = JsonSerializer.Serialize(evt, jsonOptions);
                await context.Response.WriteAsync(
                    $"id: {evt.EventId}\nevent: operations\ndata: {json}\n\n",
                    cancellationToken);
            }
            await context.Response.Body.FlushAsync(cancellationToken);
        }
    }

    private static async Task PublicAvailabilityStreamAsync(
        HttpContext context,
        Guid propertyId,
        Guid roomId,
        CancellationToken cancellationToken)
    {
        context.Response.StatusCode = StatusCodes.Status200OK;
        context.Response.ContentType = "text/event-stream";
        context.Response.Headers.CacheControl = "no-cache, no-store";
        context.Response.Headers.Append("X-Accel-Buffering", "no");
        await context.Response.WriteAsync("retry: 3000\n\n", cancellationToken);
        await context.Response.Body.FlushAsync(cancellationToken);

        using var subscription = OperationsRealtimeBroker.Shared.Subscribe(propertyId);
        var jsonOptions = new JsonSerializerOptions(JsonSerializerDefaults.Web);

        while (!cancellationToken.IsCancellationRequested)
        {
            var waitForEvent = subscription.Reader.WaitToReadAsync(cancellationToken).AsTask();
            var heartbeat = Task.Delay(TimeSpan.FromSeconds(15), cancellationToken);
            var completed = await Task.WhenAny(waitForEvent, heartbeat);
            if (completed == heartbeat)
            {
                await context.Response.WriteAsync(": keep-alive\n\n", cancellationToken);
                await context.Response.Body.FlushAsync(cancellationToken);
                continue;
            }

            if (!await waitForEvent) break;
            while (subscription.Reader.TryRead(out var evt))
            {
                if (!evt.Type.StartsWith("booking.", StringComparison.Ordinal) && evt.Type != OperationsEventTypes.RoomBookingLockChanged) continue;
                if (evt.RoomId.HasValue && evt.RoomId.Value != roomId) continue;

                var payload = new PublicAvailabilityRealtimeEvent(evt.Type, roomId, evt.OccurredAtUtc);
                var json = JsonSerializer.Serialize(payload, jsonOptions);
                await context.Response.WriteAsync(
                    $"event: availability\ndata: {json}\n\n",
                    cancellationToken);
            }
            await context.Response.Body.FlushAsync(cancellationToken);
        }
    }
}

public sealed record BookingConflictDto(Guid? BookingId, string? Code, string? CustomerName, DateTime StartUtc, DateTime EndUtc, bool IsRoomBlock, string? Reason);
