using System.Security.Claims;
using DeLong.Web.Common.Security;
using DeLong.Web.Features.Operations;
using DeLong.Web.Features.Reports;
using DeLong.Web.Data;

namespace DeLong.Web.Features.Bookings;

public static class BookingEndpoints
{
    public static IEndpointRouteBuilder MapBookingEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/admin/properties/{propertyId:guid}/bookings")
            .RequireAuthorization("ViewOperations")
            .AddEndpointFilter<PropertyAccessFilter>()
            .WithTags("Bookings");

        group.MapGet("/daily-summary", async (Guid propertyId, DateOnly from, int days, AppDbContext db, CancellationToken ct) =>
        {
            if (days is < 1 or > 62 || from.Year is < 2000 or > 2100)
                return Results.BadRequest(new { message = "Khoảng ngày không hợp lệ (tối đa 62 ngày)." });
            var report = await BookingDailyReport.GetAsync(db, propertyId, from, days, ct);
            return report is null ? Results.NotFound() : Results.Ok(report.Select(x => x.Summary));
        });
        group.MapGet("/daily-summary/{date}", async (Guid propertyId, DateOnly date, AppDbContext db, CancellationToken ct) =>
        {
            if (date.Year is < 2000 or > 2100) return Results.BadRequest(new { message = "Ngày không hợp lệ." });
            var report = await BookingDailyReport.GetAsync(db, propertyId, date, 1, ct);
            return report is null ? Results.NotFound() : Results.Ok(report[0]);
        });

        group.MapGet("/", async (
            Guid propertyId,
            DateTimeOffset? from,
            DateTimeOffset? to,
            BookingService service,
            CancellationToken cancellationToken) =>
            Results.Ok(await service.GetAllAsync(propertyId, from, to, cancellationToken)));

        group.MapGet("/{bookingId:guid}", async (
            Guid propertyId,
            Guid bookingId,
            BookingService service,
            CancellationToken cancellationToken) =>
        {
            var booking = await service.GetAsync(propertyId, bookingId, cancellationToken);
            return booking is null ? Results.NotFound() : Results.Ok(booking);
        });

        group.MapPost("/", async (
            Guid propertyId,
            CreateBookingRequest request,
            ClaimsPrincipal user,
            BookingService service,
            CancellationToken cancellationToken) =>
        {
            if (!BookingDisplayColors.CanChoose(user)) request.DisplayColor = null;
            var (booking, error) = await service.CreateAsync(
                propertyId, request, GetUserId(user), cancellationToken);
            if (error is not null) return ToProblem(error);
            if (booking is null) return MissingBookingResult();
            Publish(propertyId, OperationsEventTypes.BookingCreated, booking);
            return Results.Created($"/api/admin/properties/{propertyId}/bookings/{booking.Id}", booking);
        })
        .RequireAuthorization("ManageBookings")
        .AddEndpointFilter<ApiAntiforgeryFilter>();

        group.MapPut("/{bookingId:guid}", async (
            Guid propertyId,
            Guid bookingId,
            UpdateBookingRequest request,
            ClaimsPrincipal user,
            BookingService service,
            CancellationToken cancellationToken) =>
        {
            if (!BookingDisplayColors.CanChoose(user)) request.UpdateDisplayColor = false;
            var (booking, error) = await service.UpdateAsync(
                propertyId, bookingId, request, GetUserId(user), cancellationToken);
            if (error is not null) return ToProblem(error);
            Publish(propertyId, OperationsEventTypes.BookingUpdated, booking!);
            return Results.Ok(booking);
        })
        .RequireAuthorization("ManageBookings")
        .AddEndpointFilter<ApiAntiforgeryFilter>();

        group.MapPost("/{bookingId:guid}/move", async (
            Guid propertyId,
            Guid bookingId,
            MoveBookingRequest request,
            ClaimsPrincipal user,
            BookingMoveService service,
            CancellationToken cancellationToken) =>
        {
            var (booking, error) = await service.MoveAsync(
                propertyId, bookingId, request, GetUserId(user), cancellationToken);
            if (error is not null) return ToProblem(error);
            Publish(propertyId, OperationsEventTypes.BookingMoved, booking!);
            return Results.Ok(booking);
        })
        .RequireAuthorization("ManageBookings")
        .AddEndpointFilter<ApiAntiforgeryFilter>();

        group.MapPost("/{bookingId:guid}/status", async (
            Guid propertyId,
            Guid bookingId,
            ChangeBookingStatusRequest request,
            ClaimsPrincipal user,
            BookingService service,
            CancellationToken cancellationToken) =>
        {
            var (booking, error) = await service.ChangeStatusAsync(
                propertyId, bookingId, request.Status, GetUserId(user), cancellationToken,
                request.Status == Domain.Enums.BookingStatus.Cancelled ? new Cancellations.CancelDetails(request.Reason, request.Refund) : null);
            if (error is not null) return ToProblem(error);
            Publish(propertyId, OperationsEventTypes.BookingStatusChanged, booking!);
            return Results.Ok(booking);
        })
        .RequireAuthorization("ManageBookings")
        .AddEndpointFilter<ApiAntiforgeryFilter>();

        app.MapOperationsEndpoints();
        return app;
    }

    private static void Publish(Guid propertyId, string type, BookingDto booking) =>
        OperationsRealtimeBroker.Shared.Publish(OperationsRealtimeEvent.Create(
            propertyId,
            type,
            booking.Id,
            booking.RoomId));

    private static Guid? GetUserId(ClaimsPrincipal user)
    {
        var value = user.FindFirstValue(ClaimTypes.NameIdentifier);
        return Guid.TryParse(value, out var userId) ? userId : null;
    }

    private static IResult ToProblem(BookingOperationError error)
    {
        var status = error.Code switch
        {
            "not_found" => 404,
            "booking_conflict" => 409,
            "invalid_transition" => 409,
            "booking_locked" => 409,
            "already_cancelled" => 409,
            "booking_move_not_allowed" => 409,
            _ => 400
        };

        return Results.Problem(
            type: $"https://delong.local/problems/{error.Code}",
            title: error.Code == "booking_conflict" ? "Phòng đã được đặt" : "Không thể xử lý lượt đặt",
            detail: error.Message,
            statusCode: status,
            extensions: new Dictionary<string, object?> { ["code"] = error.Code });
    }

    private static IResult MissingBookingResult() => Results.Problem(
        type: "https://delong.local/problems/booking_result_missing",
        title: "Không thể xử lý lượt đặt",
        detail: "Dịch vụ không trả về dữ liệu lượt đặt sau khi tạo.",
        statusCode: StatusCodes.Status500InternalServerError,
        extensions: new Dictionary<string, object?> { ["code"] = "booking_result_missing" });
}
