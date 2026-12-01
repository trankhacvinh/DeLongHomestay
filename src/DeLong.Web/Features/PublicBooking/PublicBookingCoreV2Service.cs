using System.Net.Mail;
using DeLong.Web.Common.Operations;
using DeLong.Web.Data;
using DeLong.Web.Domain.Enums;
using DeLong.Web.Features.Bookings;
using DeLong.Web.Features.Customers;
using DeLong.Web.Features.Operations;
using DeLong.Web.Features.Rooms;
using DeLong.Web.Features.Site;
using DeLong.Web.Features.Vouchers;
using Microsoft.EntityFrameworkCore;

namespace DeLong.Web.Features.PublicBooking;

public sealed class PublicBookingCoreV2Service(
    AppDbContext db,
    PublicPropertyResolver propertyResolver,
    PublicBookingService publicBookingService,
    VoucherService voucherService,
    StoragePaths storagePaths,
    IConfiguration configuration)
{
    public async Task<(PublicBookingResult? Result, PublicBookingError? Error)> CreateRequestAsync(
        string? siteSlug,
        PublicBookingRequest request,
        string? requestKey,
        Guid? customerUserId,
        CancellationToken cancellationToken = default) =>
        await CreateRequestAsync(siteSlug, request, requestKey, customerUserId, retriesLeft: 2, cancellationToken);

    private async Task<(PublicBookingResult? Result, PublicBookingError? Error)> CreateRequestAsync(
        string? siteSlug,
        PublicBookingRequest request,
        string? requestKey,
        Guid? customerUserId,
        int retriesLeft,
        CancellationToken cancellationToken)
    {
        var property = await propertyResolver.ResolveAsync(siteSlug, cancellationToken);
        if (property is null) return (null, new("property_not_found", "Không tìm thấy cơ sở."));

        var policyStore = new BookingPolicyStore(storagePaths, configuration);
        var guestDetailsStore = new BookingGuestDetailsStore(storagePaths);
        var policy = await policyStore.GetAsync(property.Id, cancellationToken);

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        await using var roomGuard = await RoomBookingGuard.AcquireAsync(db, property.Id, request.RoomId, cancellationToken);
        var validation = await ValidateAsync(property.Id, request, policy, cancellationToken);
        if (validation.Error is not null) return (null, validation.Error);

        var (result, error) = await publicBookingService.CreateRequestAsync(siteSlug, request, requestKey, policy, cancellationToken);
        if (error is not null || result is null)
        {
            await transaction.RollbackAsync(cancellationToken);
            // A duplicate submit races on the request key: retry so the second call replays the first
            // booking. Bound it, because the same error code covers every unique violation.
            if (error?.Code == "public_request_retry" && !string.IsNullOrWhiteSpace(requestKey) && retriesLeft > 0)
            {
                await transaction.DisposeAsync();
                db.ChangeTracker.Clear();
                return await CreateRequestAsync(siteSlug, request, requestKey, customerUserId, retriesLeft - 1, cancellationToken);
            }
            return (result, error);
        }

        var booking = await db.Bookings.Include(x => x.Customer)
            .SingleOrDefaultAsync(x => x.PropertyId == property.Id && x.Id == result.BookingId, cancellationToken);
        if (booking is null) return (null, new("booking_not_found", "Không tìm thấy lượt đặt vừa tạo."));

        // A replayed submit already set these on the first call; keep the early/late fee and note it saved.
        if (!result.IsReplay)
        {
            booking.ExtraAmount = validation.Surcharge + result.StayExtensionFee;
            booking.Note = string.Join(Environment.NewLine,
                new[] { CleanNote(request.Note), result.StayExtensionNote }.Where(x => !string.IsNullOrWhiteSpace(x)));
            if (booking.Note.Length == 0) booking.Note = null;
        }
        var contactEmail = request.CustomerEmail.Trim();
        booking.ContactEmail = contactEmail;
        booking.ContactName = request.CustomerName.Trim();
        // Fill an empty profile, never overwrite one: the profile belongs to the phone's owner.
        if (string.IsNullOrWhiteSpace(booking.Customer.Email)) booking.Customer.Email = contactEmail;
        VoucherApplicationResult? voucher = null;
        if (!string.IsNullOrWhiteSpace(request.VoucherCode))
        {
            var reserved = await voucherService.ReserveForBookingAsync(
                property.Id, booking.Id, request.VoucherCode, customerUserId, cancellationToken);
            voucher = reserved.Result;
            if (reserved.Error is not null)
            {
                await transaction.RollbackAsync(cancellationToken);
                return (null, new(reserved.Error.Code, reserved.Error.Message));
            }
        }
        if (booking.TotalAmount == 0)
        {
            booking.Status = BookingStatus.Confirmed;
            await voucherService.MarkRedeemedAsync(booking.Id, cancellationToken);
        }
        await db.SaveChangesAsync(cancellationToken);
        await guestDetailsStore.SaveAsync(
            property.Id,
            booking.Id,
            new BookingGuestDetailsDto(
                request.GuestCount,
                true,
                policy.PolicyVersion,
                DateTime.UtcNow),
            cancellationToken);
        await RefreshNotificationTotalAsync(property.Id, booking.Id, booking.TotalAmount, request.CustomerEmail, request.GuestCount, cancellationToken);
        await transaction.CommitAsync(cancellationToken);

        OperationsRealtimeBroker.Shared.Publish(OperationsRealtimeEvent.Create(
            property.Id,
            OperationsEventTypes.BookingCreated,
            booking.Id,
            booking.RoomId));

        return (result with
        {
            TotalAmount = booking.TotalAmount,
            VoucherCode = voucher?.Code,
            VoucherDiscountPercent = voucher?.DiscountPercent,
            VoucherDiscountAmount = voucher?.DiscountAmount ?? 0,
            PriceBeforeVoucher = voucher is null ? null : booking.RoomAmount + booking.SpecialSurchargeAmount + booking.ExtraAmount,
            PaymentRequired = booking.TotalAmount > 0
        }, null);
    }

    private async Task<(PublicBookingError? Error, decimal Surcharge, int IncludedGuests)> ValidateAsync(
        Guid propertyId,
        PublicBookingRequest request,
        BookingPolicyDto policy,
        CancellationToken cancellationToken)
    {
        if (!IsValidEmail(request.CustomerEmail))
            return (new("validation", "Vui lòng nhập email hợp lệ."), 0m, 0);
        var normalizedPhone = CustomerService.NormalizePhone(request.CustomerPhone);
        var cleanEmail = request.CustomerEmail.Trim();
        if (await db.Customers.AsNoTracking().AnyAsync(x =>
                x.PropertyId == propertyId && x.IsBlocked &&
                (x.NormalizedPhone == normalizedPhone ||
                 (x.Email != null && EF.Functions.ILike(x.Email, cleanEmail))),
                cancellationToken))
            return (new("customer_blocked", "Thông tin liên hệ này không thể gửi yêu cầu đặt phòng. Vui lòng liên hệ trực tiếp cơ sở."), 0m, 0);
        if (!request.PolicyAccepted)
            return (new("policy_required", "Bạn cần đọc và đồng ý với Nội quy & Chính sách trước khi đặt phòng."), 0m, 0);
        if (request.PolicyVersion != policy.PolicyVersion)
            return (new("policy_changed", "Nội quy & Chính sách vừa được cập nhật. Vui lòng đọc lại trước khi tiếp tục."), 0m, 0);
        if (!request.HasIdentityFront || !request.HasIdentityBack)
            return (new("identity_required", "Khách đặt online phải cung cấp ảnh CCCD mặt trước và mặt sau."), 0m, 0);
        if (request.GuestCount >= 3 && (!request.HasSecondIdentityFront || !request.HasSecondIdentityBack))
            return (new("second_identity_required", "Từ 3 khách trở lên cần thêm CCCD mặt trước và mặt sau của người thứ hai."), 0m, 0);
        if (!policy.IdentityEncryptionConfigured)
            return (new("identity_storage_unavailable", "Hệ thống lưu CCCD bảo mật chưa sẵn sàng. Vui lòng liên hệ cơ sở."), 0m, 0);

        var room = await db.Rooms.AsNoTracking()
            .Where(x => x.PropertyId == propertyId && x.Id == request.RoomId && x.IsActive && x.IsPublished)
            .Select(x => new { x.Capacity })
            .SingleOrDefaultAsync(cancellationToken);
        if (room is null) return (new("room_not_found", "Phòng không còn mở đặt online."), 0m, 0);
        if (request.GuestCount < 1)
            return (new("validation", "Số lượng khách phải ít nhất là 1."), 0m, 0);
        if (request.GuestCount > room.Capacity)
            return (new("guest_limit", $"Phòng này tối đa {room.Capacity} khách."), 0m, 0);

        if (request.Type == BookingType.MultiDay)
        {
            if (!DateOnly.TryParse(request.CheckInDate, out var checkIn) || !DateOnly.TryParse(request.CheckOutDate, out var checkOut))
                return (new("validation", "Ngày nhận/trả phòng không hợp lệ."), 0m, 0);
            var nights = checkOut.DayNumber - checkIn.DayNumber;
            if (nights < 1 || nights > policy.PublicMaxNights)
                return (new("stay_too_long", $"Khách đặt online tối đa {policy.PublicMaxNights} đêm mỗi lượt."), 0m, 0);
        }

        var includedGuests = Math.Min(policy.IncludedGuests, room.Capacity);
        var extraGuests = Math.Max(0, request.GuestCount - includedGuests);
        var surcharge = extraGuests * policy.ExtraGuestFeePerPerson;
        return (null, surcharge, includedGuests);
    }

    private async Task RefreshNotificationTotalAsync(
        Guid propertyId,
        Guid bookingId,
        decimal totalAmount,
        string email,
        int guestCount,
        CancellationToken cancellationToken)
    {
        var notificationIds = await db.PropertyNotifications.AsNoTracking()
            .Where(x => x.PropertyId == propertyId && x.BookingId == bookingId)
            .Select(x => x.Id)
            .ToListAsync(cancellationToken);
        if (notificationIds.Count == 0) return;

        var outboxRows = await db.NotificationEmailOutbox
            .Where(x => notificationIds.Contains(x.NotificationId) && x.SentAtUtc == null)
            .ToListAsync(cancellationToken);
        foreach (var row in outboxRows)
        {
            var lines = row.BodyText.Replace("\r\n", "\n").Split('\n').ToList();
            ReplaceOrAppend(lines, "Tổng tiền:", $"Tổng tiền: {totalAmount:N0} VND");
            ReplaceOrAppend(lines, "Email khách:", $"Email khách: {email.Trim()}");
            ReplaceOrAppend(lines, "Số khách:", $"Số khách: {guestCount}");
            row.BodyText = string.Join(Environment.NewLine, lines);
        }
        if (outboxRows.Count > 0) await db.SaveChangesAsync(cancellationToken);
    }

    private static string? CleanNote(string? note) =>
        string.IsNullOrWhiteSpace(note) ? null : note.Trim();

    private static bool IsValidEmail(string? value)
    {
        if (string.IsNullOrWhiteSpace(value) || value.Trim().Length > 254) return false;
        try
        {
            var address = new MailAddress(value.Trim());
            return string.Equals(address.Address, value.Trim(), StringComparison.OrdinalIgnoreCase);
        }
        catch (FormatException)
        {
            return false;
        }
    }

    private static void ReplaceOrAppend(List<string> lines, string prefix, string replacement)
    {
        var index = lines.FindIndex(x => x.StartsWith(prefix, StringComparison.OrdinalIgnoreCase));
        if (index >= 0) lines[index] = replacement;
        else lines.Add(replacement);
    }
}
