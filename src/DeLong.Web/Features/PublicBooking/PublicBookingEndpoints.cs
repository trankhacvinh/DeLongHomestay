using DeLong.Web.Common.Auditing;
using DeLong.Web.Features.Cancellations;
using DeLong.Web.Features.Operations;
using DeLong.Web.Common.Operations;
using DeLong.Web.Common.Security;
using DeLong.Web.Data;
using DeLong.Web.Features.Bookings;
using DeLong.Web.Features.Site;
using DeLong.Web.Features.CustomerAccounts;
using DeLong.Web.Features.Payments;
using DeLong.Web.Features.Notifications;
using DeLong.Web.Domain.Enums;
using DeLong.Web.Features.Vouchers;
using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace DeLong.Web.Features.PublicBooking;

public static class PublicBookingEndpoints
{
    public static IEndpointRouteBuilder MapPublicBookingEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/public").WithTags("Public booking");
        group.MapGet("/rooms", async ([FromQuery] string? siteSlug, PublicBookingService service, CancellationToken ct) =>
        {
            var catalog = await service.GetCatalogAsync(siteSlug, null, ct);
            return catalog is null ? Results.NotFound() : Results.Ok(catalog);
        });
        group.MapGet("/availability", async (
            [FromQuery] string date,
            [FromQuery] string? siteSlug,
            PublicBookingService service,
            CancellationToken ct) =>
        {
            if (!DateOnly.TryParse(date, out var stayDate)) return Results.ValidationProblem(new Dictionary<string, string[]> { ["date"] = ["Ngày không hợp lệ."] });
            var availability = await service.GetAvailabilityAsync(siteSlug, stayDate, ct);
            return availability is null ? Results.NotFound() : Results.Ok(availability);
        });
        group.MapGet("/stay-availability", async (
            [FromQuery] string checkIn,
            [FromQuery] string checkOut,
            [FromQuery] string? siteSlug,
            PublicBookingService service,
            PublicPropertyResolver resolver,
            StoragePaths paths,
            IConfiguration configuration,
            CancellationToken ct) =>
        {
            if (!DateOnly.TryParse(checkIn, out var arrival) || !DateOnly.TryParse(checkOut, out var departure))
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["dates"] = ["Ngày nhận hoặc ngày trả không hợp lệ."] });
            var property = await resolver.ResolveAsync(siteSlug, ct);
            if (property is null) return Results.NotFound();
            var policy = await new BookingPolicyStore(paths, configuration).GetAsync(property.Id, ct);
            var nights = departure.DayNumber - arrival.DayNumber;
            if (nights > policy.PublicMaxNights)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["dates"] = [$"Khách đặt online tối đa {policy.PublicMaxNights} đêm mỗi lượt."] });
            var (availability, error) = await service.GetStayAvailabilityAsync(siteSlug, arrival, departure, ct);
            return error is not null ? Results.ValidationProblem(new Dictionary<string, string[]> { ["dates"] = [error.Message] }) : availability is null ? Results.NotFound() : Results.Ok(availability);
        });
        group.MapPost("/booking-requests", async (
            IdentityDocumentStorage identityStorage,
            HttpContext http,
            [FromQuery] string? siteSlug,
            PublicBookingRequest request,
            PublicBookingService service,
            AppDbContext db,
            PublicPropertyResolver resolver,
            StoragePaths paths,
            IConfiguration configuration,
            CustomerAccountService customerAccountService,
            Pay2SService pay2SService,
            BookingGuestGuideEmailService guestEmailService,
            ILoggerFactory loggerFactory,
            VoucherService voucherService,
            CancellationToken ct) =>
        {
            var watch = System.Diagnostics.Stopwatch.StartNew();
            var logger = loggerFactory.CreateLogger("PublicBookingSubmit");
            var idempotencyKey = http.Request.Headers["Idempotency-Key"].FirstOrDefault();
            var userIdValue = http.User.FindFirstValue(ClaimTypes.NameIdentifier);
            var customerUserId = Guid.TryParse(userIdValue, out var parsedUserId) && http.User.IsInRole(CustomerAccountService.CustomerRole)
                ? parsedUserId
                : (Guid?)null;
            var core = new PublicBookingCoreV2Service(db, resolver, service, voucherService, paths, configuration);
            var (result, error) = await core.CreateRequestAsync(siteSlug, request, idempotencyKey, customerUserId, ct);
            logger.LogInformation("Booking submit: phase=create elapsedMs={ElapsedMs} success={Success} trace={TraceId}", watch.ElapsedMilliseconds, result is not null, http.TraceIdentifier);
            if (result is not null)
            {
                // Resolve the property once for the account link and payment steps.
                var paymentProperty = await resolver.ResolveAsync(siteSlug, ct);
                if (paymentProperty is null) return Results.NotFound();
                if (customerUserId.HasValue)
                {
                    await customerAccountService.LinkBookingCustomerAsync(customerUserId.Value, paymentProperty.Id, result.BookingId, ct);
                    await customerAccountService.CopySavedIdentityDocumentsToBookingAsync(
                        customerUserId.Value, paymentProperty.Id, result.BookingId, identityStorage, ct);
                }
                logger.LogInformation("Booking submit: phase=account elapsedMs={ElapsedMs} trace={TraceId}", watch.ElapsedMilliseconds, http.TraceIdentifier);
                if (!string.IsNullOrWhiteSpace(request.IdentityStagingKey) && request.IdentityStagedSides.Count > 0)
                {
                    // Attach the photos staged while the guest filled the form now, inside the submit,
                    // so they do not depend on the guest keeping the next page open.
                    IReadOnlyList<string> claimed = [];
                    try
                    {
                        claimed = await identityStorage.ClaimStagedAsync(paymentProperty.Id, request.IdentityStagingKey,
                            result.BookingId, request.IdentityStagedSides.Take(4), ct);
                        if (customerUserId.HasValue)
                            foreach (var side in claimed.Where(side => side is "front" or "back"))
                                await identityStorage.CopyAsync(paymentProperty.Id, result.BookingId, customerUserId.Value, side, ct);
                    }
                    catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or System.Security.Cryptography.CryptographicException)
                    {
                        // The page still holds the photos and uploads any side that was not attached here.
                        logger.LogWarning(ex, "Booking submit: staged identity claim failed trace={TraceId}", http.TraceIdentifier);
                    }
                    result = result with { IdentitySides = claimed };
                    logger.LogInformation("Booking submit: phase=identity claimed={Claimed} elapsedMs={ElapsedMs} trace={TraceId}", string.Join(',', claimed), watch.ElapsedMilliseconds, http.TraceIdentifier);
                }
                var prefix = PublicPropertyResolver.ScopePrefix(siteSlug);
                if (!result.PaymentRequired)
                {
                    if (!request.CompleteAfterIdentityUpload)
                        await guestEmailService.QueueAutomaticAsync(paymentProperty.Id, result.BookingId, ct);
                    return Results.Created($"{prefix}/booking/success?code={Uri.EscapeDataString(result.Code)}", result);
                }
                var (intent, paymentError) = await pay2SService.CreateIntentAsync(
                    paymentProperty.Id,
                    result.BookingId,
                    cancelBookingOnExpiry: true,
                    // The booking is already committed and holds the room. Finish this step even if the
                    // guest's browser disconnects, otherwise the hold would have no payment session.
                    CancellationToken.None,
                    siteSlug,
                    useSettlementGrace: true);
                logger.LogInformation("Booking submit: phase=payment elapsedMs={ElapsedMs} success={Success} trace={TraceId}", watch.ElapsedMilliseconds, intent is not null, http.TraceIdentifier);
                if (intent is null)
                {
                    var booking = await db.Bookings.SingleAsync(x => x.Id == result.BookingId, CancellationToken.None);
                    var cancelled = await CancellationRecorder.ApplyAutomaticAsync(db, new AuditService(db), booking,
                        "Không khởi tạo được thanh toán online, hệ thống tự hủy.", "PaymentInitFailed", CancellationToken.None);
                    if (cancelled is not null)
                        await voucherService.ReleaseReservedAsync(result.BookingId, "Booking bị hủy vì không thể khởi tạo thanh toán online.", CancellationToken.None);
                    await db.SaveChangesAsync(CancellationToken.None);
                    OperationsRealtimeBroker.Shared.Publish(OperationsRealtimeEvent.Create(
                        booking.PropertyId, OperationsEventTypes.BookingStatusChanged, booking.Id, booking.RoomId));
                    return Results.Problem(statusCode: 503, title: "Chưa thể tạo thanh toán", detail: paymentError?.Message, type: "pay2s_unavailable");
                }
                result = result with { HoldExpiresAtUtc = intent.ExpiresAtUtc, PaymentOrderId = intent.OrderId, PaymentUrl = intent.PayUrl };
                return Results.Created($"{prefix}/booking/success?code={Uri.EscapeDataString(result.Code)}", result);
            }
            if (error is null)
                return Results.ValidationProblem(new Dictionary<string, string[]> { ["request"] = ["Thông tin đặt phòng chưa hợp lệ."] });

            return error.Code switch
            {
                "customer_name_invalid" => Results.ValidationProblem(
                    new Dictionary<string, string[]> { ["customerName"] = [error.Message] },
                    extensions: new Dictionary<string, object?> { ["code"] = error.Code }),
                "customer_phone_invalid" or "customer_inactive" => Results.ValidationProblem(
                    new Dictionary<string, string[]> { ["customerPhone"] = [error.Message] },
                    extensions: new Dictionary<string, object?> { ["code"] = error.Code }),
                "booking_conflict" => Results.Conflict(new ProblemDetails { Status = 409, Title = "Phòng vừa hết chỗ", Detail = error.Message, Type = "booking_conflict" }),
                "stay_extension_unavailable" => Results.Conflict(new ProblemDetails { Status = 409, Title = "Giờ nhận sớm/trả muộn vừa thay đổi", Detail = error.Message, Type = "booking_conflict" }),
                "policy_changed" => Results.Conflict(new ProblemDetails { Status = 409, Title = "Nội quy vừa được cập nhật", Detail = error.Message, Type = "policy_changed" }),
                "identity_storage_unavailable" => Results.Problem(statusCode: 503, title: "Chưa thể nhận CCCD", detail: error.Message, type: "identity_storage_unavailable"),
                "voucher_usage_exhausted" or "voucher_customer_limit_reached" => Results.Conflict(new ProblemDetails { Status = 409, Title = "Voucher vừa hết lượt", Detail = error.Message, Type = error.Code }),
                var code when code.StartsWith("voucher_", StringComparison.Ordinal) => Results.BadRequest(new ProblemDetails { Status = 400, Title = "Không thể áp dụng voucher", Detail = error.Message, Type = error.Code }),
                "spam" => Results.BadRequest(new ProblemDetails { Status = 400, Title = "Không thể gửi yêu cầu", Detail = error.Message, Type = "spam" }),
                _ => Results.ValidationProblem(new Dictionary<string, string[]> { ["request"] = [error.Message] })
            };
        }).AddEndpointFilter<ApiAntiforgeryFilter>().RequireRateLimiting("public-booking")
            .WithMetadata(new RequestSizeLimitAttribute(1024 * 1024));

        app.MapBookingCoreV2Endpoints();
        return app;
    }
}
