using DeLong.Web.Common.Auditing;
using System.Net.Mail;
using System.Text.RegularExpressions;
using DeLong.Web.Common.Operations;
using DeLong.Web.Common.Security;
using DeLong.Web.Data;
using DeLong.Web.Domain.Entities;
using DeLong.Web.Domain.Enums;
using DeLong.Web.Features.Site;
using DeLong.Web.Features.CustomerAccounts;
using DeLong.Web.Features.Notifications;
using System.Security.Claims;
using Microsoft.EntityFrameworkCore;

namespace DeLong.Web.Features.PublicBooking;

public static class BookingCoreV2Endpoints
{
    // Phones compress CCCD photos to ~100 KB before upload; 16 MB still covers an uncompressed photo.
    private const long PublicIdentityMaxRequestBytes = 16L * 1024 * 1024;

    private const string IdentityStorageUnavailable = "Kho CCCD không thể đọc hoặc tạo khóa mã hóa trong DataRoot. Hãy kiểm tra quyền DataRoot/security hoặc khôi phục DataRoot đầy đủ từ bản sao lưu.";

    public static void MapBookingCoreV2Endpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/public/booking-policy", async (
            string? siteSlug,
            PublicPropertyResolver resolver,
            StoragePaths paths,
            IConfiguration configuration,
            CustomerAccountService customerAccountService,
            CancellationToken cancellationToken) =>
        {
            var property = await resolver.ResolveAsync(siteSlug, cancellationToken);
            if (property is null) return Results.NotFound();
            var policy = await new BookingPolicyStore(paths, configuration).GetAsync(property.Id, cancellationToken);
            return Results.Ok(policy);
        }).AllowAnonymous().WithTags("Public Booking");

        app.MapPost("/api/public/booking-requests/{bookingId:guid}/identity-documents/{side}", async (
            IdentityDocumentStorage identityStorage,
            Guid bookingId,
            string side,
            string? siteSlug,
            HttpRequest httpRequest,
            AppDbContext db,
            PublicPropertyResolver resolver,
            StoragePaths paths,
            IConfiguration configuration,
            ILoggerFactory loggerFactory,
            CancellationToken cancellationToken) =>
        {
            var totalWatch = System.Diagnostics.Stopwatch.StartNew();
            var property = await resolver.ResolveAsync(siteSlug, cancellationToken);
            if (property is null) return Results.NotFound();
            var requestKey = httpRequest.Headers["Idempotency-Key"].FirstOrDefault()?.Trim();
            if (string.IsNullOrWhiteSpace(requestKey) || requestKey.Length > 100)
                return Problem("request_key_required", "Thiếu khóa xác nhận của lượt đặt.", StatusCodes.Status400BadRequest);

            var booking = await db.Bookings.AsNoTracking().SingleOrDefaultAsync(
                x => x.PropertyId == property.Id && x.Id == bookingId &&
                     x.Source == "Website" && x.PublicRequestKey == requestKey,
                cancellationToken);
            if (booking is null) return Results.NotFound();
            if (booking.Status is BookingStatus.Completed or BookingStatus.Cancelled or BookingStatus.NoShow)
                return Problem("booking_locked", "Lượt đặt đã kết thúc nên không thể cập nhật CCCD.", StatusCodes.Status409Conflict);
            if (!httpRequest.HasFormContentType)
                return Problem("invalid_upload", "Yêu cầu tải ảnh không hợp lệ.", StatusCodes.Status400BadRequest);

            var form = await httpRequest.ReadFormAsync(cancellationToken);
            var file = form.Files.GetFile("file");
            if (file is null) return Problem("invalid_upload", "Vui lòng chọn ảnh CCCD.", StatusCodes.Status400BadRequest);

            var storage = identityStorage;
            if (!storage.IsConfigured)
                return Problem("identity_storage_unavailable", IdentityStorageUnavailable, StatusCodes.Status503ServiceUnavailable);
            var saveWatch = System.Diagnostics.Stopwatch.StartNew();
            var (document, error) = await storage.SaveAsync(property.Id, bookingId, side, file, cancellationToken);
            var saveMs = saveWatch.ElapsedMilliseconds;
            if (error is null)
            {
                var userIdValue = httpRequest.HttpContext.User.FindFirstValue(ClaimTypes.NameIdentifier);
                if (side is "front" or "back" && Guid.TryParse(userIdValue, out var userId) && httpRequest.HttpContext.User.IsInRole(CustomerAccountService.CustomerRole))
                {
                    var accountCopy = await storage.CopyAsync(property.Id, bookingId, userId, side, cancellationToken);
                    if (accountCopy is null)
                        return Problem("identity_account_copy_failed", "Không thể lưu CCCD vào hồ sơ tài khoản.", StatusCodes.Status500InternalServerError);
                }
            }
            loggerFactory.CreateLogger("BookingIdentityUpload").LogInformation(
                "Identity upload: bytes={SourceBytes}, saveMs={SaveMs}, totalMs={TotalMs}, success={Success}, trace={TraceId}",
                file.Length, saveMs, totalWatch.ElapsedMilliseconds, error is null, httpRequest.HttpContext.TraceIdentifier);
            return error is null
                ? Results.Ok(document)
                : Problem("invalid_identity_document", error, StatusCodes.Status400BadRequest);
        })
        .AllowAnonymous()
        .AddEndpointFilter<ApiAntiforgeryFilter>()
        .RequireRateLimiting("public-booking-identity")
        .WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(PublicIdentityMaxRequestBytes))
        .WithTags("Public Booking");

        // Photos uploaded while the guest is still filling the form (before the booking exists).
        app.MapPost("/api/public/identity-staging/{side}", async (
            IdentityDocumentStorage identityStorage,
            string side,
            string? siteSlug,
            HttpRequest httpRequest,
            PublicPropertyResolver resolver,
            ILoggerFactory loggerFactory,
            CancellationToken cancellationToken) =>
        {
            var totalWatch = System.Diagnostics.Stopwatch.StartNew();
            var property = await resolver.ResolveAsync(siteSlug, cancellationToken);
            if (property is null) return Results.NotFound();
            var stagingKey = httpRequest.Headers["X-Identity-Staging-Key"].FirstOrDefault()?.Trim();
            if (!IdentityDocumentStorage.IsValidStagingKey(stagingKey))
                return Problem("staging_key_required", "Thiếu khóa tải ảnh tạm.", StatusCodes.Status400BadRequest);
            if (!httpRequest.HasFormContentType)
                return Problem("invalid_upload", "Yêu cầu tải ảnh không hợp lệ.", StatusCodes.Status400BadRequest);
            if (!identityStorage.IsConfigured)
                return Problem("identity_storage_unavailable", IdentityStorageUnavailable, StatusCodes.Status503ServiceUnavailable);

            var form = await httpRequest.ReadFormAsync(cancellationToken);
            var file = form.Files.GetFile("file");
            if (file is null) return Problem("invalid_upload", "Vui lòng chọn ảnh CCCD.", StatusCodes.Status400BadRequest);
            var (document, error) = await identityStorage.SaveStagedAsync(property.Id, stagingKey!, side, file, cancellationToken);
            loggerFactory.CreateLogger("BookingIdentityUpload").LogInformation(
                "Identity staged upload: bytes={SourceBytes}, totalMs={TotalMs}, success={Success}, trace={TraceId}",
                file.Length, totalWatch.ElapsedMilliseconds, error is null, httpRequest.HttpContext.TraceIdentifier);
            return error is null
                ? Results.Ok(document)
                : Problem("invalid_identity_document", error, StatusCodes.Status400BadRequest);
        })
        .AllowAnonymous()
        .AddEndpointFilter<ApiAntiforgeryFilter>()
        .RequireRateLimiting("public-booking-identity")
        .WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(PublicIdentityMaxRequestBytes))
        .WithTags("Public Booking");

        app.MapPost("/api/public/booking-requests/{bookingId:guid}/identity-staging/claim", async (
            IdentityDocumentStorage identityStorage,
            Guid bookingId,
            string? siteSlug,
            ClaimStagedIdentityRequest body,
            HttpRequest httpRequest,
            AppDbContext db,
            PublicPropertyResolver resolver,
            CancellationToken cancellationToken) =>
        {
            var property = await resolver.ResolveAsync(siteSlug, cancellationToken);
            if (property is null) return Results.NotFound();
            var requestKey = httpRequest.Headers["Idempotency-Key"].FirstOrDefault()?.Trim();
            if (string.IsNullOrWhiteSpace(requestKey) || requestKey.Length > 100)
                return Problem("request_key_required", "Thiếu khóa xác nhận của lượt đặt.", StatusCodes.Status400BadRequest);
            var booking = await db.Bookings.AsNoTracking().SingleOrDefaultAsync(
                x => x.PropertyId == property.Id && x.Id == bookingId &&
                     x.Source == "Website" && x.PublicRequestKey == requestKey,
                cancellationToken);
            if (booking is null) return Results.NotFound();
            if (booking.Status is BookingStatus.Completed or BookingStatus.Cancelled or BookingStatus.NoShow)
                return Problem("booking_locked", "Lượt đặt đã kết thúc nên không thể cập nhật CCCD.", StatusCodes.Status409Conflict);
            if (!identityStorage.IsConfigured)
                return Problem("identity_storage_unavailable", IdentityStorageUnavailable, StatusCodes.Status503ServiceUnavailable);

            var claimed = await identityStorage.ClaimStagedAsync(
                property.Id, body.StagingKey ?? string.Empty, bookingId, body.Sides ?? [], cancellationToken);
            var userIdValue = httpRequest.HttpContext.User.FindFirstValue(ClaimTypes.NameIdentifier);
            if (Guid.TryParse(userIdValue, out var userId) && httpRequest.HttpContext.User.IsInRole(CustomerAccountService.CustomerRole))
            {
                foreach (var side in claimed.Where(side => side is "front" or "back"))
                {
                    if (await identityStorage.CopyAsync(property.Id, bookingId, userId, side, cancellationToken) is null)
                        return Problem("identity_account_copy_failed", "Không thể lưu CCCD vào hồ sơ tài khoản.", StatusCodes.Status500InternalServerError);
                }
            }
            return Results.Ok(new { sides = claimed });
        })
        .AllowAnonymous()
        .AddEndpointFilter<ApiAntiforgeryFilter>()
        .RequireRateLimiting("public-booking-identity")
        .WithMetadata(new Microsoft.AspNetCore.Mvc.RequestSizeLimitAttribute(PublicIdentityMaxRequestBytes))
        .WithTags("Public Booking");

        app.MapPost("/api/public/booking-requests/{bookingId:guid}/complete", async (
            IdentityDocumentStorage identityStorage,
            Guid bookingId,
            string? siteSlug,
            HttpRequest request,
            AppDbContext db,
            PublicPropertyResolver resolver,
            StoragePaths paths,
            IConfiguration configuration,
            BookingGuestGuideEmailService guestEmailService,
            CancellationToken cancellationToken) =>
        {
            var property = await resolver.ResolveAsync(siteSlug, cancellationToken);
            if (property is null) return Results.NotFound();
            var key = request.Headers["Idempotency-Key"].FirstOrDefault()?.Trim();
            if (string.IsNullOrWhiteSpace(key) || key.Length > 100)
                return Problem("request_key_required", "Thiếu khóa xác nhận của lượt đặt.", StatusCodes.Status400BadRequest);
            var booking = await db.Bookings.AsNoTracking().SingleOrDefaultAsync(x =>
                x.PropertyId == property.Id && x.Id == bookingId && x.Source == "Website" &&
                x.PublicRequestKey == key, cancellationToken);
            if (booking is null) return Results.NotFound();
            if (booking.Status is BookingStatus.Cancelled or BookingStatus.NoShow or BookingStatus.Completed)
                return Problem("booking_locked", "Lượt đặt đã kết thúc. Vui lòng kiểm tra lại.", StatusCodes.Status409Conflict);
            var details = await new BookingGuestDetailsStore(paths).GetAsync(property.Id, bookingId, cancellationToken);
            var error = await BookingCompletionValidation.ValidateAsync(
                identityStorage, property.Id, bookingId, details, cancellationToken);
            if (error is not null)
                return Problem("booking_incomplete", error, StatusCodes.Status409Conflict);
            if (booking.Status == BookingStatus.Confirmed)
                await guestEmailService.QueueAutomaticAsync(property.Id, bookingId, cancellationToken);
            return Results.Ok(new { complete = true });
        }).AllowAnonymous()
            .AddEndpointFilter<ApiAntiforgeryFilter>()
            .RequireRateLimiting("public-booking-completion")
            .WithTags("Public Booking");

        var policyGroup = app.MapGroup("/api/admin/properties/{propertyId:guid}/booking-policy")
            .RequireAuthorization("ManageRooms")
            .AddEndpointFilter<PropertyAccessFilter>()
            .WithTags("Booking Policy");

        policyGroup.MapGet("/stay-extension", async (Guid propertyId, AppDbContext db, StoragePaths paths, CancellationToken ct) =>
        {
            var settings = await new StayExtensionSettingsStore(paths).GetAsync(propertyId, ct);
            var rooms = await db.Rooms.AsNoTracking()
                .Where(x => x.PropertyId == propertyId && x.IsActive)
                .OrderBy(x => x.SortOrder).ThenBy(x => x.Name)
                .Select(x => new { x.Id, x.Name, x.IsPublished })
                .ToListAsync(ct);
            return Results.Ok(new { settings, rooms });
        });
        policyGroup.MapPut("/stay-extension", async (Guid propertyId, UpdateStayExtensionSettingsRequest request, AppDbContext db, StoragePaths paths, CancellationToken ct) =>
        {
            var roomIds = (request.Rooms ?? []).Select(x => x.RoomId).Distinct().ToList();
            if (roomIds.Count > 0 && await db.Rooms.CountAsync(x => x.PropertyId == propertyId && roomIds.Contains(x.Id), ct) != roomIds.Count)
                return Problem("room_not_found", "Một phòng trong danh sách không thuộc cơ sở này.", StatusCodes.Status400BadRequest);
            var (settings, error) = await new StayExtensionSettingsStore(paths).SaveAsync(propertyId, request, ct);
            return error is null ? Results.Ok(settings) : Problem("invalid_stay_extension", error, StatusCodes.Status400BadRequest);
        }).AddEndpointFilter<ApiAntiforgeryFilter>();
        policyGroup.MapGet("/slot-overlap-lock", async (Guid propertyId, StoragePaths paths, CancellationToken ct) =>
            Results.Ok(await new SlotOverlapLockSettingsStore(paths).GetAsync(propertyId, ct)));
        policyGroup.MapPut("/slot-overlap-lock", async (Guid propertyId, UpdateSlotOverlapLockRequest request, AppDbContext db, StoragePaths paths, CancellationToken ct) =>
        {
            if (!await db.Properties.AnyAsync(x => x.Id == propertyId, ct)) return Results.NotFound();
            var (settings, error) = await new SlotOverlapLockSettingsStore(paths).SaveAsync(propertyId, request, ct);
            return error is null ? Results.Ok(settings) : Problem("invalid_slot_overlap_lock", error, StatusCodes.Status400BadRequest);
        }).AddEndpointFilter<ApiAntiforgeryFilter>();
        policyGroup.MapGet("/calendar-layout", async (Guid propertyId, AppDbContext db, CancellationToken ct) =>
        {
            var value = await db.Properties.AsNoTracking().Where(x => x.Id == propertyId)
                .Select(x => new PublicCalendarLayoutRequest(x.PublicCalendarMobileAllRooms, x.PublicMinimumRemainingMinutes, x.PublicCalendarDayRolloverMinutes)).SingleOrDefaultAsync(ct);
            return value is null ? Results.NotFound() : Results.Ok(value);
        });
        policyGroup.MapPut("/calendar-layout", async (Guid propertyId, PublicCalendarLayoutRequest request, AppDbContext db, CancellationToken ct) =>
        {
            var property = await db.Properties.SingleOrDefaultAsync(x => x.Id == propertyId, ct);
            if (property is null) return Results.NotFound();
            if (request.MinimumRemainingMinutes is < 0 or > 720)
                return Problem("invalid_remaining_minutes", "Ngưỡng thời gian còn lại phải từ 0 đến 720 phút.", StatusCodes.Status400BadRequest);
            if (request.DayRolloverMinutes is < 0 or > PublicCalendarDay.MaxRolloverMinutes)
                return Problem("invalid_day_rollover", "Giờ ẩn ngày hôm qua phải từ 00:00 đến 12:00.", StatusCodes.Status400BadRequest);
            property.PublicCalendarMobileAllRooms = request.AllRoomsOnMobile;
            if (request.MinimumRemainingMinutes.HasValue) property.PublicMinimumRemainingMinutes = request.MinimumRemainingMinutes.Value;
            if (request.DayRolloverMinutes.HasValue) property.PublicCalendarDayRolloverMinutes = request.DayRolloverMinutes.Value;
            await db.SaveChangesAsync(ct);
            return Results.Ok(new PublicCalendarLayoutRequest(property.PublicCalendarMobileAllRooms, property.PublicMinimumRemainingMinutes, property.PublicCalendarDayRolloverMinutes));
        }).AddEndpointFilter<ApiAntiforgeryFilter>();

        policyGroup.MapGet("/", async (
            Guid propertyId,
            StoragePaths paths,
            IConfiguration configuration,
            CancellationToken cancellationToken) =>
            Results.Ok(await new BookingPolicyStore(paths, configuration).GetAsync(propertyId, cancellationToken)));

        policyGroup.MapPut("/", async (
            Guid propertyId,
            UpdateBookingPolicyRequest request,
            StoragePaths paths,
            IConfiguration configuration,
            CancellationToken cancellationToken) =>
        {
            var (policy, error) = await new BookingPolicyStore(paths, configuration).SaveAsync(propertyId, request, cancellationToken);
            return error is null ? Results.Ok(policy) : Problem("booking_policy_invalid", error, StatusCodes.Status400BadRequest);
        }).AddEndpointFilter<ApiAntiforgeryFilter>();

        var bookingDetailsGroup = app.MapGroup("/api/admin/properties/{propertyId:guid}/bookings/{bookingId:guid}/guest-details")
            .RequireAuthorization("ManageBookings")
            .AddEndpointFilter<PropertyAccessFilter>()
            .WithTags("Booking Guest Details");

        bookingDetailsGroup.MapGet("/", async (
            IdentityDocumentStorage identityStorage,
            Guid propertyId,
            Guid bookingId,
            AppDbContext db,
            StoragePaths paths,
            IConfiguration configuration,
            BookingGuestGuideEmailService guestGuideEmailService,
            CancellationToken cancellationToken) =>
        {
            var booking = await db.Bookings
                .Include(x => x.Customer)
                .Include(x => x.Room)
                .SingleOrDefaultAsync(x => x.PropertyId == propertyId && x.Id == bookingId, cancellationToken);
            if (booking is null) return Results.NotFound();

            var (details, cleanNote) = await LoadOrMigrateGuestDetailsAsync(db, paths, booking, cancellationToken);
            var storage = identityStorage;
            IReadOnlyList<IdentityDocumentInfo> documents = [];
            if (storage.IsConfigured)
            {
                try
                {
                    documents = await storage.ListAsync(propertyId, bookingId, cancellationToken);
                }
                catch (System.Security.Cryptography.CryptographicException)
                {
                    return Problem("identity_document_corrupt", "Không thể giải mã ảnh CCCD. Vui lòng kiểm tra file lưu trữ và master key trong DataRoot/security.", StatusCodes.Status500InternalServerError);
                }
            }

            var checkInEmail = await guestGuideEmailService.GetStatusAsync(propertyId, bookingId, cancellationToken);
            return Results.Ok(new
            {
                customerEmail = booking.ContactEmail ?? booking.Customer.Email ?? string.Empty,
                guestCount = details.GuestCount,
                maxGuests = booking.Room.Capacity,
                policyAccepted = details.PolicyAccepted,
                policyVersion = details.PolicyVersion,
                policyAcceptedAtUtc = details.PolicyAcceptedAtUtc,
                note = cleanNote,
                identityConfigured = storage.IsConfigured,
                documents,
                checkInEmail
            });
        });

        bookingDetailsGroup.MapPost("/check-in-email", async (
            Guid propertyId,
            Guid bookingId,
            ClaimsPrincipal user,
            BookingGuestGuideEmailService service,
            CancellationToken cancellationToken) =>
        {
            var rawUserId = user.FindFirstValue(ClaimTypes.NameIdentifier);
            var userId = Guid.TryParse(rawUserId, out var parsedUserId) ? parsedUserId : (Guid?)null;
            var (status, error) = await service.ResendAsync(propertyId, bookingId, userId, cancellationToken);
            return error is null ? Results.Ok(status) : Problem(error.Code, error.Message, StatusCodes.Status400BadRequest);
        }).AddEndpointFilter<ApiAntiforgeryFilter>();

        bookingDetailsGroup.MapPut("/", async (
            Guid propertyId,
            Guid bookingId,
            UpdateAdminBookingGuestDetailsRequest request,
            AppDbContext db,
            ClaimsPrincipal user,
            AuditService audit,
            StoragePaths paths,
            BookingGuestGuideEmailService guestGuideEmailService,
            CancellationToken cancellationToken) =>
        {
            var booking = await db.Bookings
                .Include(x => x.Customer)
                .Include(x => x.Room)
                .SingleOrDefaultAsync(x => x.PropertyId == propertyId && x.Id == bookingId, cancellationToken);
            if (booking is null) return Results.NotFound();
            if (request.GuestCount < 1 || request.GuestCount > booking.Room.Capacity)
                return Problem("guest_limit", $"Phòng này tối đa {booking.Room.Capacity} khách.", StatusCodes.Status400BadRequest);

            var email = CleanEmail(request.CustomerEmail);
            if (email is not null && !IsValidEmail(email))
                return Problem("email_invalid", "Email khách không hợp lệ.", StatusCodes.Status400BadRequest);

            var (current, cleanNote) = await LoadOrMigrateGuestDetailsAsync(db, paths, booking, cancellationToken);
            var emailChanged = !string.Equals(booking.ContactEmail ?? booking.Customer.Email, email, StringComparison.OrdinalIgnoreCase);
            booking.ContactEmail = email;
            if (email is not null && string.IsNullOrWhiteSpace(booking.Customer.Email)) booking.Customer.Email = email;
            booking.Note = cleanNote;
            await db.SaveChangesAsync(cancellationToken);

            var updated = current with { GuestCount = request.GuestCount };
            await new BookingGuestDetailsStore(paths).SaveAsync(propertyId, bookingId, updated, cancellationToken);
            if (current.GuestCount != updated.GuestCount || emailChanged)
            {
                var actor = Guid.TryParse(user.FindFirstValue(ClaimTypes.NameIdentifier), out var parsed) ? parsed : (Guid?)null;
                audit.Add(propertyId, "Booking", bookingId, "GuestDetailsUpdated", actor,
                    new { current.GuestCount, EmailUpdated = false }, new { updated.GuestCount, EmailUpdated = emailChanged });
                await db.SaveChangesAsync(cancellationToken);
            }
            if (booking.Status == BookingStatus.Confirmed && email is not null)
                await guestGuideEmailService.QueueAutomaticAsync(propertyId, bookingId, cancellationToken);
            return Results.Ok(new
            {
                customerEmail = booking.ContactEmail ?? booking.Customer.Email ?? string.Empty,
                guestCount = updated.GuestCount,
                maxGuests = booking.Room.Capacity,
                policyAccepted = updated.PolicyAccepted,
                policyVersion = updated.PolicyVersion,
                policyAcceptedAtUtc = updated.PolicyAcceptedAtUtc,
                note = booking.Note
            });
        }).AddEndpointFilter<ApiAntiforgeryFilter>();

        var identityGroup = app.MapGroup("/api/admin/properties/{propertyId:guid}/bookings/{bookingId:guid}/identity-documents")
            .RequireAuthorization("ManageBookings")
            .AddEndpointFilter<PropertyAccessFilter>()
            .WithTags("Booking Identity Documents");

        identityGroup.MapGet("/", async (
            IdentityDocumentStorage identityStorage,
            Guid propertyId,
            Guid bookingId,
            AppDbContext db,
            StoragePaths paths,
            IConfiguration configuration,
            CancellationToken cancellationToken) =>
        {
            if (!await db.Bookings.AsNoTracking().AnyAsync(x => x.PropertyId == propertyId && x.Id == bookingId, cancellationToken))
                return Results.NotFound();
            var storage = identityStorage;
            if (!storage.IsConfigured)
                return Problem("identity_storage_unavailable", IdentityStorageUnavailable, StatusCodes.Status503ServiceUnavailable);
            try
            {
                var documents = await storage.ListAsync(propertyId, bookingId, cancellationToken);
                return Results.Ok(new { configured = true, documents });
            }
            catch (System.Security.Cryptography.CryptographicException)
            {
                return Problem("identity_document_corrupt", "Không thể giải mã ảnh CCCD. Vui lòng kiểm tra file lưu trữ và master key trong DataRoot/security.", StatusCodes.Status500InternalServerError);
            }
        });

        identityGroup.MapGet("/{side}", async (
            IdentityDocumentStorage identityStorage,
            Guid propertyId,
            Guid bookingId,
            string side,
            HttpContext httpContext,
            AppDbContext db,
            StoragePaths paths,
            IConfiguration configuration,
            CancellationToken cancellationToken) =>
        {
            if (!await db.Bookings.AsNoTracking().AnyAsync(x => x.PropertyId == propertyId && x.Id == bookingId, cancellationToken))
                return Results.NotFound();
            var storage = identityStorage;
            if (!storage.IsConfigured)
                return Problem("identity_storage_unavailable", IdentityStorageUnavailable, StatusCodes.Status503ServiceUnavailable);
            IdentityDocumentReadResult? document;
            try
            {
                document = await storage.ReadAsync(propertyId, bookingId, side, cancellationToken);
            }
            catch (System.Security.Cryptography.CryptographicException)
            {
                return Problem("identity_document_corrupt", "Không thể giải mã ảnh CCCD. Vui lòng kiểm tra file lưu trữ và master key trong DataRoot/security.", StatusCodes.Status500InternalServerError);
            }
            if (document is null) return Results.NotFound();
            // Viewing a CCCD is a personal-data access (Nghị định 13/2023): keep a trail of who looked.
            // One entry per user/booking/side per 10 minutes, since the viewer reloads the image.
            var viewer = Guid.TryParse(httpContext.User.FindFirstValue(ClaimTypes.NameIdentifier), out var viewerId) ? viewerId : (Guid?)null;
            await IdentityViewAudit.RecordAsync(db, propertyId, bookingId, viewer, side, DateTime.UtcNow, cancellationToken);
            httpContext.Response.Headers.CacheControl = "private,no-store,max-age=0";
            httpContext.Response.Headers.Pragma = "no-cache";
            return Results.File(document.Bytes, document.ContentType, enableRangeProcessing: false);
        });

        identityGroup.MapPost("/{side}", async (
            IdentityDocumentStorage identityStorage,
            Guid propertyId,
            Guid bookingId,
            string side,
            HttpRequest httpRequest,
            AppDbContext db,
            AuditService audit,
            StoragePaths paths,
            IConfiguration configuration,
            CancellationToken cancellationToken) =>
        {
            if (!await db.Bookings.AsNoTracking().AnyAsync(x => x.PropertyId == propertyId && x.Id == bookingId, cancellationToken))
                return Results.NotFound();
            if (!httpRequest.HasFormContentType)
                return Problem("invalid_upload", "Yêu cầu tải ảnh không hợp lệ.", StatusCodes.Status400BadRequest);
            var form = await httpRequest.ReadFormAsync(cancellationToken);
            var file = form.Files.GetFile("file");
            if (file is null) return Problem("invalid_upload", "Vui lòng chọn ảnh CCCD.", StatusCodes.Status400BadRequest);

            var storage = identityStorage;
            if (!storage.IsConfigured)
                return Problem("identity_storage_unavailable", IdentityStorageUnavailable, StatusCodes.Status503ServiceUnavailable);
            var (document, error) = await storage.SaveAsync(propertyId, bookingId, side, file, cancellationToken);
            if (error is null)
            {
                var actor = Guid.TryParse(httpRequest.HttpContext.User.FindFirstValue(ClaimTypes.NameIdentifier), out var parsed) ? parsed : (Guid?)null;
                audit.Add(propertyId, "Booking", bookingId, "IdentityUpdated", actor, after: new { Side = side });
                await db.SaveChangesAsync(cancellationToken);
            }
            return error is null
                ? Results.Ok(document)
                : Problem("invalid_identity_document", error, StatusCodes.Status400BadRequest);
        }).AddEndpointFilter<ApiAntiforgeryFilter>();

        identityGroup.MapDelete("/{side}", async (
            IdentityDocumentStorage identityStorage,
            Guid propertyId,
            Guid bookingId,
            string side,
            AppDbContext db,
            AuditService audit,
            ClaimsPrincipal user,
            StoragePaths paths,
            IConfiguration configuration,
            CancellationToken cancellationToken) =>
        {
            if (!await db.Bookings.AsNoTracking().AnyAsync(x => x.PropertyId == propertyId && x.Id == bookingId, cancellationToken))
                return Results.NotFound();
            var storage = identityStorage;
            if (!storage.IsConfigured)
                return Problem("identity_storage_unavailable", IdentityStorageUnavailable, StatusCodes.Status503ServiceUnavailable);
            try
            {
                var path = storage.GetEncryptedPathForDiagnostics(propertyId, bookingId, side);
                if (File.Exists(path))
                {
                    File.Delete(path);
                    var actor = Guid.TryParse(user.FindFirstValue(ClaimTypes.NameIdentifier), out var parsed) ? parsed : (Guid?)null;
                    audit.Add(propertyId, "Booking", bookingId, "IdentityRemoved", actor, after: new { Side = side });
                    await db.SaveChangesAsync(cancellationToken);
                }
                return Results.NoContent();
            }
            catch (ArgumentException)
            {
                return Problem("invalid_identity_side", "Mặt giấy tờ không hợp lệ.", StatusCodes.Status400BadRequest);
            }
        }).AddEndpointFilter<ApiAntiforgeryFilter>();
    }

    private static async Task<(BookingGuestDetailsDto Details, string? CleanNote)> LoadOrMigrateGuestDetailsAsync(
        AppDbContext db,
        StoragePaths paths,
        Booking booking,
        CancellationToken cancellationToken)
    {
        var store = new BookingGuestDetailsStore(paths);
        var stored = await store.GetAsync(booking.PropertyId, booking.Id, cancellationToken);
        if (stored is not null) return (stored, booking.Note);

        var legacy = string.Equals(booking.Source, "Website", StringComparison.OrdinalIgnoreCase)
            ? ParseLegacyWebNote(booking.Note)
            : null;
        if (legacy is not null)
        {
            var migrated = new BookingGuestDetailsDto(
                legacy.GuestCount,
                legacy.PolicyAccepted,
                legacy.PolicyVersion,
                legacy.PolicyAccepted ? booking.CreatedAtUtc : null);
            booking.Note = legacy.CleanNote;
            await db.SaveChangesAsync(cancellationToken);
            await store.SaveAsync(booking.PropertyId, booking.Id, migrated, cancellationToken);
            return (migrated, booking.Note);
        }

        return (new BookingGuestDetailsDto(1, false, null, null), booking.Note);
    }

    private static LegacyWebNote? ParseLegacyWebNote(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        var normalized = value.Replace("\r\n", "\n");
        var lines = normalized.Split('\n');
        var first = lines[0].Trim();
        if (!first.StartsWith("[Đặt web]", StringComparison.OrdinalIgnoreCase)) return null;

        var guestMatch = Regex.Match(first, @"\[Đặt web\]\s*(?<count>\d+)\s*khách", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        var versionMatch = Regex.Match(first, @"\bv(?<version>\d+)\s*$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        var guestCount = guestMatch.Success && int.TryParse(guestMatch.Groups["count"].Value, out var parsedCount) ? Math.Max(1, parsedCount) : 1;
        int? policyVersion = versionMatch.Success && int.TryParse(versionMatch.Groups["version"].Value, out var parsedVersion) ? Math.Max(1, parsedVersion) : null;
        var policyAccepted = first.Contains("đồng ý", StringComparison.OrdinalIgnoreCase);
        var cleanNote = string.Join(Environment.NewLine, lines.Skip(1)).Trim();
        return new LegacyWebNote(guestCount, policyAccepted, policyVersion, string.IsNullOrWhiteSpace(cleanNote) ? null : cleanNote);
    }

    private static string? CleanEmail(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private static bool IsValidEmail(string value)
    {
        if (value.Length > 254) return false;
        try
        {
            var address = new MailAddress(value);
            return string.Equals(address.Address, value, StringComparison.OrdinalIgnoreCase);
        }
        catch (FormatException)
        {
            return false;
        }
    }

    private static IResult Problem(string code, string detail, int status) => Results.Problem(
        type: $"https://delong.local/problems/{code}",
        title: status >= 500 ? "Không thể xử lý dữ liệu bảo mật" : "Không thể xử lý yêu cầu",
        detail: detail,
        statusCode: status,
        extensions: new Dictionary<string, object?> { ["code"] = code });

    private sealed record LegacyWebNote(int GuestCount, bool PolicyAccepted, int? PolicyVersion, string? CleanNote);
}

public sealed record ClaimStagedIdentityRequest(string? StagingKey, string[]? Sides);

public sealed record PublicCalendarLayoutRequest(bool AllRoomsOnMobile, int? MinimumRemainingMinutes = null, int? DayRolloverMinutes = null);
