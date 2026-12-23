using DeLong.Web.Common.Auditing;
using DeLong.Web.Features.Rooms;
using DeLong.Web.Data;
using DeLong.Web.Domain.Entities;
using DeLong.Web.Domain.Enums;
using DeLong.Web.Features.Cancellations;
using DeLong.Web.Features.Customers;
using DeLong.Web.Features.Payments;
using DeLong.Web.Features.Notifications;
using DeLong.Web.Features.Vouchers;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace DeLong.Web.Features.Bookings;

public sealed class BookingService(
    AppDbContext db,
    CustomerService customerService,
    AuditService auditService,
    BookingGuestGuideEmailService? guestGuideEmailService = null,
    VoucherService? voucherService = null,
    BookingNotificationService? notificationService = null)
{
    private const string BookingCodeUniqueConstraint = "i_x_bookings_property_id_code";
    private static readonly BookingStatus[] LockingStatuses = BookingRules.OccupyingStatuses;

    public async Task<IReadOnlyList<BookingDto>> GetAllAsync(Guid propertyId, DateTimeOffset? from = null, DateTimeOffset? to = null, CancellationToken cancellationToken = default)
    {
        var query = db.Bookings.AsNoTracking().Where(x => x.PropertyId == propertyId);
        if (from.HasValue) { var utc = from.Value.UtcDateTime; query = query.Where(x => x.CheckOutUtc > utc); }
        if (to.HasValue) { var utc = to.Value.UtcDateTime; query = query.Where(x => x.CheckInUtc < utc); }
        return await LoadListAsync(propertyId, query, cancellationToken);
    }

    /// <summary>
    /// The booking list's default page: bookings still running after <paramref name="sinceUtc"/> (check-out later
    /// than it) plus every older booking that still owes money (not cancelled / no-show). Older settled bookings
    /// are loaded on demand with <see cref="GetAllAsync"/> (to = sinceUtc), so the page stays small as data grows.
    /// </summary>
    public async Task<IReadOnlyList<BookingDto>> GetRecentAndOutstandingAsync(Guid propertyId, DateTime sinceUtc, CancellationToken cancellationToken = default)
    {
        var query = db.Bookings.AsNoTracking().Where(x => x.PropertyId == propertyId && (x.CheckOutUtc > sinceUtc ||
            (x.Status != BookingStatus.Cancelled && x.Status != BookingStatus.NoShow &&
             x.RoomAmount + x.SpecialSurchargeAmount + x.ExtraAmount - x.DiscountAmount
                 - x.Payments.Where(p => !p.IsVoided).Sum(p => p.Type == PaymentType.Receipt ? p.Amount : -p.Amount) > 0)));
        return await LoadListAsync(propertyId, query, cancellationToken);
    }

    private async Task<IReadOnlyList<BookingDto>> LoadListAsync(Guid propertyId, IQueryable<Booking> query, CancellationToken cancellationToken)
    {
        var bookings = await Project(query.OrderBy(x => x.CheckInUtc)).ToListAsync(cancellationToken);
        var displays = await BookingScheduleDisplay.LoadAsync(db, propertyId, bookings.Select(x => x.Id).ToArray(), cancellationToken);
        var origins = await BookingCreationOriginResolver.LoadAsync(db, propertyId, bookings.Select(x => x.Id).ToArray(), cancellationToken);
        return bookings.Select(x => x with { IsFlexibleTime = displays[x.Id].IsFlexibleTime, IsMixedSlot = displays[x.Id].IsMixedSlot, CreationOrigin = origins.GetValueOrDefault(x.Id) }).ToList();
    }

    public async Task<BookingDto?> GetAsync(Guid propertyId, Guid bookingId, CancellationToken cancellationToken = default)
    {
        var booking = await Project(db.Bookings.AsNoTracking().Where(x => x.PropertyId == propertyId && x.Id == bookingId)).SingleOrDefaultAsync(cancellationToken);
        if (booking is null) return null;
        var displays = await BookingScheduleDisplay.LoadAsync(db, propertyId, [bookingId], cancellationToken);
        var origins = await BookingCreationOriginResolver.LoadAsync(db, propertyId, [bookingId], cancellationToken);
        return booking with { IsFlexibleTime = displays[bookingId].IsFlexibleTime, IsMixedSlot = displays[bookingId].IsMixedSlot, CreationOrigin = origins.GetValueOrDefault(bookingId) };
    }

    public async Task<(BookingDto? Booking, BookingOperationError? Error)> CreateAsync(Guid propertyId, CreateBookingRequest request, Guid? actorUserId = null, CancellationToken cancellationToken = default)
    {
        var validation = ValidateCreate(request); if (validation is not null) return (null, validation);
        await using var admission = await RoomBookingGuard.AcquireAsync(db, propertyId, request.RoomId, cancellationToken);
        if (admission.Room?.IsBookingLocked == true) return (null, new(RoomBookingGuard.ErrorCode, RoomBookingGuard.ErrorMessage));
        if (admission.Room is not { IsActive: true }) return (null, new("room_not_found", "Phòng không tồn tại hoặc đã ngừng hoạt động."));
        var rateError = await ValidateRateReferenceAsync(request.Type, request.RoomId, request.RoomRateId, cancellationToken);
        if (rateError is not null) return (null, rateError);
        var segmentError = await ValidateRateSegmentsAsync(request, cancellationToken);
        if (segmentError is not null) return (null, segmentError);

        var checkInUtc = request.CheckIn.UtcDateTime; var checkOutUtc = request.CheckOut.UtcDateTime;
        if (await RoomBookingGuard.HasScheduledLockAsync(db, propertyId, request.RoomId, checkInUtc, checkOutUtc, cancellationToken))
            return (null, new(RoomBookingGuard.ErrorCode, "Phòng tạm khóa trong thời gian đã chọn. Vui lòng chọn thời gian hoặc phòng khác."));
        if (BookingRules.LocksRoom(request.Status) && await HasConflictAsync(propertyId, request.RoomId, checkInUtc, checkOutUtc, null, cancellationToken)) return (null, await DescribeConflictAsync(propertyId, request.RoomId, checkInUtc, checkOutUtc, null, cancellationToken));
        // Staff may correct a returning guest's name; a public web form may not (anyone can type a phone).
        var fromWebsite = !actorUserId.HasValue && string.Equals(request.Source, "Website", StringComparison.OrdinalIgnoreCase);
        var customer = await customerService.FindOrCreateEntityAsync(propertyId, request.CustomerId, request.CustomerName, request.CustomerPhone, cancellationToken,
            updateExistingName: !fromWebsite);
        if (customer is null) return (null, new("customer_invalid", "Thông tin khách chưa hợp lệ. Vui lòng kiểm tra họ tên và số điện thoại hoặc liên hệ Home để được hỗ trợ."));
        if (customer.IsBlocked) return (null, new("customer_blocked", "Khách hàng đã bị chặn. Vui lòng kiểm tra hồ sơ khách trước khi tạo booking."));

        var booking = new Booking
        {
            PropertyId = propertyId, RoomId = request.RoomId, Customer = customer,
            Type = request.Type, RoomRateId = request.RoomRateId, RateName = Clean(request.RateName), UnitPrice = request.UnitPrice, NightCount = request.NightCount,
            CheckInUtc = checkInUtc, CheckOutUtc = checkOutUtc, Status = request.Status,
            RoomAmount = request.RoomAmount, SpecialSurchargeAmount = request.SpecialSurchargeAmount, ExtraAmount = request.ExtraAmount, DiscountAmount = request.DiscountAmount,
            Source = Clean(request.Source), PublicRequestKey = Clean(request.PublicRequestKey), Note = Clean(request.Note), DisplayColor = BookingDisplayColors.Normalize(request.DisplayColor)
        };
        if (fromWebsite && customer.Id != Guid.Empty && !string.Equals(customer.Name.Trim(), request.CustomerName.Trim(), StringComparison.OrdinalIgnoreCase))
        {
            booking.ContactName = request.CustomerName.Trim();
            booking.Note = string.Join(Environment.NewLine, new[] { booking.Note, $"Tên khách nhập khi đặt online: {request.CustomerName.Trim()}" }
                .Where(x => !string.IsNullOrWhiteSpace(x)));
        }
        foreach (var segment in request.RateSegments.OrderBy(x => x.SortOrder))
        {
            booking.RateSegments.Add(new BookingRateSegment
            {
                RoomRateId = segment.RoomRateId,
                ServiceDate = segment.ServiceDate,
                CheckInUtc = segment.CheckInUtc,
                CheckOutUtc = segment.CheckOutUtc,
                SortOrder = segment.SortOrder,
                RateName = segment.RateName.Trim(),
                ListPrice = segment.ListPrice,
                AppliedAmount = segment.AppliedAmount,
                SpecialSurchargeAmount = segment.SpecialSurchargeAmount,
                ComboDiscountPercent = segment.ComboDiscountPercent,
                ComboDiscountAmount = segment.ComboDiscountAmount,
                DayProfile = segment.DayProfile,
                SpecialPricingDayId = segment.SpecialPricingDayId,
                SpecialDayName = segment.SpecialDayName,
                SpecialSurchargePercent = segment.SpecialSurchargePercent,
                PricingRule = segment.PricingRule.Trim()
            });
        }
        booking.Code = BookingCodeGenerator.Create();
        db.Bookings.Add(booking);
        auditService.Add(propertyId, "Booking", booking.Id, "Created", actorUserId, after: Snapshot(booking));
        var saveError = await SaveWithConflictGuardAsync(cancellationToken, !string.IsNullOrWhiteSpace(request.PublicRequestKey)); if (saveError is not null) return (null, saveError);
        await admission.CommitAsync(cancellationToken);
        if (request.Status == BookingStatus.Confirmed && guestGuideEmailService is not null)
            await guestGuideEmailService.QueueAutomaticAsync(propertyId, booking.Id, cancellationToken);
        if (notificationService is not null &&
            !string.Equals(booking.Source, "Website", StringComparison.OrdinalIgnoreCase))
            await notificationService.NotifyBookingCreatedAsync(propertyId, booking.Id, cancellationToken);
        return (await GetAsync(propertyId, booking.Id, cancellationToken), null);
    }

    public async Task<(BookingDto? Booking, BookingOperationError? Error)> UpdateAsync(Guid propertyId, Guid bookingId, UpdateBookingRequest request, Guid? actorUserId = null, CancellationToken cancellationToken = default)
    {
        var validation = ValidateUpdate(request); if (validation is not null) return (null, validation);
        var booking = await db.Bookings.Include(x => x.Customer).SingleOrDefaultAsync(x => x.PropertyId == propertyId && x.Id == bookingId, cancellationToken);
        if (booking is null) return (null, new("not_found", "Không tìm thấy booking."));
        if (booking.Status is BookingStatus.Completed or BookingStatus.Cancelled or BookingStatus.NoShow) return (null, new("booking_locked", "Booking đã kết thúc nên không thể sửa thông tin vận hành."));

        // Calendar/editor V1 does not know about the nightly pricing snapshot. Do not allow an
        // older client to silently convert a MultiDay booking back to TimeSlot and erase its rate metadata.
        if (booking.Type == BookingType.MultiDay && request.Type != BookingType.MultiDay)
            return (null, new("multiday_edit_requires_v2", "Lượt lưu trú nhiều ngày phải được sửa bằng trình chỉnh sửa nhiều ngày."));

        await using var admission = await RoomBookingGuard.AcquireAsync(db, propertyId, request.RoomId, cancellationToken);
        if (request.RoomId != booking.RoomId && admission.Room?.IsBookingLocked == true) return (null, new(RoomBookingGuard.ErrorCode, RoomBookingGuard.ErrorMessage));
        if (!await db.Rooms.AnyAsync(x => x.PropertyId == propertyId && x.Id == request.RoomId && (x.IsActive || x.Id == booking.RoomId), cancellationToken)) return (null, new("room_not_found", "Phòng không tồn tại hoặc đã ngừng hoạt động."));
        var rateError = await ValidateRateReferenceAsync(request.Type, request.RoomId, request.RoomRateId, cancellationToken);
        if (rateError is not null) return (null, rateError);

        var customer = await db.Customers.SingleOrDefaultAsync(x => x.PropertyId == propertyId && x.Id == request.CustomerId, cancellationToken);
        if (customer is null) return (null, new("customer_invalid", "Không tìm thấy khách hàng."));
        if (customer.IsBlocked) return (null, new("customer_blocked", "Khách hàng đã bị chặn. Vui lòng kiểm tra hồ sơ khách trước khi cập nhật booking."));
        var normalizedPhone = CustomerService.NormalizePhone(request.CustomerPhone);
        if (normalizedPhone != customer.NormalizedPhone)
        {
            // A different phone means a different person (e.g. a friend booked on the guest's behalf).
            // Move this booking to that person instead of rewriting the profile every other booking shares.
            var other = await db.Customers.SingleOrDefaultAsync(x => x.PropertyId == propertyId && x.NormalizedPhone == normalizedPhone, cancellationToken);
            if (other is { IsBlocked: true }) return (null, new("customer_blocked", "Số điện thoại mới thuộc một khách đã bị chặn."));
            customer = other ?? new Customer
            {
                PropertyId = propertyId,
                Name = request.CustomerName.Trim(),
                Phone = request.CustomerPhone.Trim(),
                NormalizedPhone = normalizedPhone,
                IsActive = true
            };
            if (other is null) db.Customers.Add(customer);
        }

        var checkInUtc = request.CheckIn.UtcDateTime; var checkOutUtc = request.CheckOut.UtcDateTime;
        var extendsStay = request.RoomId != booking.RoomId || checkInUtc < booking.CheckInUtc || checkOutUtc > booking.CheckOutUtc;
        if (extendsStay && await RoomBookingGuard.HasScheduledLockAsync(db, propertyId, request.RoomId, checkInUtc, checkOutUtc, cancellationToken))
            return (null, new(RoomBookingGuard.ErrorCode, "Khoảng thời gian mới giao với lịch khóa phòng."));
        if (BookingRules.LocksRoom(booking.Status) && await HasConflictAsync(propertyId, request.RoomId, checkInUtc, checkOutUtc, booking.Id, cancellationToken)) return (null, await DescribeConflictAsync(propertyId, request.RoomId, checkInUtc, checkOutUtc, booking.Id, cancellationToken));
        var paymentTermsChanged = booking.RoomId != request.RoomId ||
                                  booking.CheckInUtc != checkInUtc ||
                                  booking.CheckOutUtc != checkOutUtc ||
                                  booking.RoomAmount != request.RoomAmount ||
                                  (request.SpecialSurchargeAmount.HasValue && booking.SpecialSurchargeAmount != request.SpecialSurchargeAmount.Value) ||
                                  booking.ExtraAmount != request.ExtraAmount ||
                                  booking.DiscountAmount != request.DiscountAmount;
        var before = Snapshot(booking);
        if (booking.RoomId != request.RoomId || booking.CheckInUtc != checkInUtc || booking.CheckOutUtc != checkOutUtc)
            await BookingRateSegmentCleanup.RemoveAsync(db, booking.Id, cancellationToken);
        customer.Name = request.CustomerName.Trim(); customer.Phone = request.CustomerPhone.Trim(); customer.NormalizedPhone = normalizedPhone;
        booking.RoomId = request.RoomId; booking.CustomerId = customer.Id; booking.Type = request.Type; booking.RoomRateId = request.RoomRateId;
        booking.RateName = Clean(request.RateName); booking.UnitPrice = request.UnitPrice; booking.NightCount = request.NightCount;
        booking.CheckInUtc = checkInUtc; booking.CheckOutUtc = checkOutUtc; booking.RoomAmount = request.RoomAmount;
        if (request.SpecialSurchargeAmount.HasValue) booking.SpecialSurchargeAmount = request.SpecialSurchargeAmount.Value;
        booking.ExtraAmount = request.ExtraAmount; booking.DiscountAmount = request.DiscountAmount; booking.Source = Clean(request.Source); booking.Note = Clean(request.Note);
        if (request.UpdateDisplayColor) booking.DisplayColor = BookingDisplayColors.Normalize(request.DisplayColor);
        if (paymentTermsChanged)
            await Pay2SIntentLifecycleManager.CloseOpenIntentsAsync(db, propertyId, bookingId, cancellationToken);
        auditService.Add(propertyId, "Booking", booking.Id, "Updated", actorUserId, before, Snapshot(booking));
        var saveError = await SaveWithConflictGuardAsync(cancellationToken); if (saveError is not null) return (null, saveError);
        if (admission is not null) await admission.CommitAsync(cancellationToken);
        return (await GetAsync(propertyId, bookingId, cancellationToken), null);
    }

    public async Task<(BookingDto? Booking, BookingOperationError? Error)> ChangeStatusAsync(Guid propertyId, Guid bookingId, BookingStatus nextStatus, Guid? actorUserId = null, CancellationToken cancellationToken = default, CancelDetails? cancel = null)
    {
        var booking = await db.Bookings.SingleOrDefaultAsync(x => x.PropertyId == propertyId && x.Id == bookingId, cancellationToken);
        if (booking is null) return (null, new("not_found", "Không tìm thấy booking."));
        if (!BookingRules.CanTransition(booking.Status, nextStatus)) return (null, new("invalid_transition", $"Không thể chuyển trạng thái từ {booking.Status} sang {nextStatus}."));
        if (BookingRules.LocksRoom(nextStatus) && await HasConflictAsync(propertyId, booking.RoomId, booking.CheckInUtc, booking.CheckOutUtc, booking.Id, cancellationToken)) return (null, ConflictError());
        var previousStatus = booking.Status;
        PreparedCancellation? cancellation = null;
        if (nextStatus == BookingStatus.Cancelled)
        {
            var (prepared, cancelError) = await CancellationRecorder.PrepareAsync(db, auditService, booking, actorUserId, cancel, cancellationToken);
            if (cancelError is not null) return (null, cancelError);
            cancellation = prepared;
            db.BookingCancellations.Add(prepared!.Record);
            if (prepared.Refund is not null) db.Payments.Add(prepared.Refund);
        }
        else if (previousStatus == BookingStatus.Cancelled)
        {
            await CancellationRecorder.MarkRestoredAsync(db, bookingId, cancellationToken);
        }
        var before = Snapshot(booking); booking.Status = nextStatus;
        if (nextStatus is BookingStatus.Cancelled or BookingStatus.Completed or BookingStatus.NoShow)
            await Pay2SIntentLifecycleManager.CloseOpenIntentsAsync(db, propertyId, bookingId, cancellationToken);
        if (nextStatus == BookingStatus.Cancelled && voucherService is not null)
            await voucherService.ReleaseReservedAsync(bookingId, "Booking bị hủy trước khi thanh toán hoàn tất.", cancellationToken);
        if (nextStatus == BookingStatus.Completed)
        {
            // Completed before the planned check-out = the guest left early. Record the real departure so
            // the rest of the slot is free again (availability treats Completed as occupying its range).
            var nowUtc = DateTime.UtcNow;
            if (nowUtc > booking.CheckInUtc && nowUtc < booking.CheckOutUtc)
                booking.CheckOutUtc = new DateTime(nowUtc.Ticks - nowUtc.Ticks % TimeSpan.TicksPerMinute, DateTimeKind.Utc);
            var room = await db.Rooms.SingleAsync(x => x.PropertyId == propertyId && x.Id == booking.RoomId, cancellationToken);
            room.HousekeepingStatus = HousekeepingStatus.Dirty; room.HousekeepingUpdatedAtUtc = DateTime.UtcNow; room.HousekeepingUpdatedByUserId = actorUserId;
            await AwardLoyaltyPointsAsync(booking, cancellationToken);
        }
        auditService.Add(propertyId, "Booking", booking.Id, "StatusChanged", actorUserId, before, Snapshot(booking));
        var saveError = await SaveWithConflictGuardAsync(cancellationToken); if (saveError is not null) return (null, saveError);
        if (nextStatus == BookingStatus.Confirmed && guestGuideEmailService is not null)
            await guestGuideEmailService.QueueAutomaticAsync(propertyId, bookingId, cancellationToken);
        if (nextStatus == BookingStatus.Cancelled && guestGuideEmailService is not null)
            await guestGuideEmailService.QueueCancellationAsync(propertyId, bookingId, actorUserId, cancellationToken: cancellationToken);
        if (notificationService is not null)
        {
            CancellationNotice? notice = null;
            if (cancellation is not null)
            {
                var actorName = actorUserId.HasValue
                    ? await db.Users.AsNoTracking().Where(x => x.Id == actorUserId.Value)
                        .Select(x => x.DisplayName != "" ? x.DisplayName : (x.Email ?? x.UserName)).SingleOrDefaultAsync(cancellationToken)
                    : null;
                notice = new CancellationNotice(cancellation.Record.Id, actorName, cancellation.Record.Reason, cancellation.Record.PaidAmountSnapshot, cancellation.RefundSummary);
            }
            await notificationService.NotifyBookingStatusChangedAsync(propertyId, bookingId, previousStatus, nextStatus, reason: cancellation?.Record.Reason, cancellationToken: cancellationToken, cancellation: notice);
        }
        return (await GetAsync(propertyId, bookingId, cancellationToken), null);
    }

    public Task<bool> HasConflictAsync(Guid propertyId, Guid roomId, DateTime checkInUtc, DateTime checkOutUtc, Guid? excludeBookingId = null, CancellationToken cancellationToken = default) =>
        db.Bookings.AnyAsync(x => x.PropertyId == propertyId && x.RoomId == roomId && LockingStatuses.Contains(x.Status) && (!excludeBookingId.HasValue || x.Id != excludeBookingId.Value) && x.CheckInUtc < checkOutUtc && checkInUtc < x.CheckOutUtc, cancellationToken);

    private async Task<BookingOperationError?> ValidateRateReferenceAsync(BookingType type, Guid roomId, Guid? rateId, CancellationToken cancellationToken)
    {
        if (!rateId.HasValue) return type == BookingType.MultiDay
            ? new("rate_not_found", "Lưu trú nhiều ngày phải chọn mức giá theo đêm của phòng.")
            : null;

        var rateType = await db.RoomRates.AsNoTracking()
            .Where(x => x.Id == rateId.Value && x.RoomId == roomId)
            .Select(x => (RoomRateType?)x.Type)
            .SingleOrDefaultAsync(cancellationToken);
        if (!rateType.HasValue) return new("rate_not_found", "Giá phòng không hợp lệ.");
        if (type == BookingType.MultiDay && rateType.Value != RoomRateType.Nightly)
            return new("rate_type_invalid", "Lưu trú nhiều ngày phải dùng mức giá “Lưu trú theo đêm”.");
        if (type == BookingType.TimeSlot && rateType.Value == RoomRateType.Nightly)
            return new("rate_type_invalid", "Đặt theo khung giờ không thể dùng mức giá lưu trú theo đêm.");
        return null;
    }

    private async Task<BookingOperationError?> ValidateRateSegmentsAsync(CreateBookingRequest request, CancellationToken cancellationToken)
    {
        if (request.RateSegments.Count == 0) return null;
        if (request.Type != BookingType.TimeSlot) return new("validation", "Chỉ booking theo khung giờ mới có danh sách khung.");
        var ordered = request.RateSegments.OrderBy(x => x.SortOrder).ToList();
        if (ordered.Select(x => x.SortOrder).Distinct().Count() != ordered.Count || ordered[0].SortOrder != 0 || ordered[^1].SortOrder != ordered.Count - 1)
            return new("validation", "Thứ tự snapshot khung giờ không hợp lệ.");
        if (ordered.Any(x => x.CheckOutUtc <= x.CheckInUtc || x.ListPrice < 0 || x.AppliedAmount < 0) ||
            ordered[0].CheckInUtc != request.CheckIn.UtcDateTime || ordered[^1].CheckOutUtc != request.CheckOut.UtcDateTime ||
            ordered.Sum(x => x.AppliedAmount) != request.RoomAmount ||
            ordered.Sum(x => x.SpecialSurchargeAmount) != request.SpecialSurchargeAmount)
            return new("validation", "Snapshot khung giờ không khớp thời gian hoặc giá booking.");
        var rateIds = ordered.Select(x => x.RoomRateId).Distinct().ToArray();
        var validRateCount = await db.RoomRates.AsNoTracking()
            .CountAsync(x => rateIds.Contains(x.Id) && x.RoomId == request.RoomId && x.IsActive && x.Type != RoomRateType.Nightly, cancellationToken);
        return validRateCount == rateIds.Length ? null : new("rate_not_found", "Một khung giờ không còn thuộc phòng này.");
    }

    private async Task<BookingOperationError?> SaveWithConflictGuardAsync(CancellationToken cancellationToken, bool publicRequest = false)
    {
        try { await db.SaveChangesAsync(cancellationToken); return null; }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException pg && pg.SqlState == PostgresErrorCodes.ExclusionViolation) { return ConflictError(); }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException pg && pg.SqlState == PostgresErrorCodes.UniqueViolation && string.Equals(pg.ConstraintName, BookingCodeUniqueConstraint, StringComparison.OrdinalIgnoreCase)) { return new("booking_code_conflict", "Không thể tạo mã booking duy nhất. Vui lòng thử gửi lại yêu cầu."); }
        catch (DbUpdateException ex) when (ex.InnerException is PostgresException pg && pg.SqlState == PostgresErrorCodes.UniqueViolation && string.Equals(pg.ConstraintName, "ux_booking_cancellations_active_booking", StringComparison.OrdinalIgnoreCase)) { return new("already_cancelled", "Booking này vừa được hủy bởi người khác. Vui lòng tải lại."); }
        catch (DbUpdateException ex) when (publicRequest && ex.InnerException is PostgresException pg && pg.SqlState == PostgresErrorCodes.UniqueViolation) { return new("public_request_retry", "Yêu cầu đã được nhận hoặc đang được xử lý. Vui lòng thử lại."); }
    }

    private static IQueryable<BookingDto> Project(IQueryable<Booking> query) => query.Select(x => new BookingDto(
        x.Id, x.PropertyId, x.Code, x.Type, x.RoomId, x.Room.Code, x.Room.Name, x.CustomerId, x.Customer.Name, x.Customer.Phone,
        x.Customer.Note, x.Customer.IsBlacklisted, x.Customer.BlacklistReason, x.Customer.IsBlocked,
        x.RoomRateId, x.RateName, x.UnitPrice, x.NightCount, x.CheckInUtc, x.CheckOutUtc, x.Status,
        x.RoomAmount, x.SpecialSurchargeAmount, x.ExtraAmount, x.DiscountAmount, x.RoomAmount + x.SpecialSurchargeAmount + x.ExtraAmount - x.DiscountAmount,
        x.Payments.Where(p => !p.IsVoided).Sum(p => p.Type == PaymentType.Receipt ? p.Amount : -p.Amount),
        x.RoomAmount + x.SpecialSurchargeAmount + x.ExtraAmount - x.DiscountAmount - x.Payments.Where(p => !p.IsVoided).Sum(p => p.Type == PaymentType.Receipt ? p.Amount : -p.Amount),
        x.Source, x.Note, x.RateSegments.Count(), x.CreatedAtUtc, x.DisplayColor, null, null, BookingCreationOrigin.Unknown));

    private static object Snapshot(Booking b) => new { b.Id, b.Code, Type = b.Type.ToString(), b.RoomId, b.CustomerId, b.RoomRateId, b.RateName, b.UnitPrice, b.NightCount, b.CheckInUtc, b.CheckOutUtc, Status = b.Status.ToString(), b.RoomAmount, b.SpecialSurchargeAmount, b.ExtraAmount, b.DiscountAmount, b.Source, b.Note, b.DisplayColor };

    private async Task AwardLoyaltyPointsAsync(Booking booking, CancellationToken cancellationToken)
    {
        if (await db.LoyaltyLedgerEntries.AnyAsync(x => x.BookingId == booking.Id, cancellationToken)) return;
        var settings = await db.CustomerAccountSettings.AsNoTracking()
            .SingleOrDefaultAsync(x => x.PropertyId == booking.PropertyId && x.LoyaltyEnabled, cancellationToken);
        if (settings is null) return;
        var userId = await db.CustomerAccountLinks.AsNoTracking()
            .Where(x => x.PropertyId == booking.PropertyId && x.CustomerId == booking.CustomerId)
            .Select(x => (Guid?)x.UserId)
            .SingleOrDefaultAsync(cancellationToken);
        if (!userId.HasValue) return;
        var points = (int)decimal.Floor(booking.TotalAmount / settings.LoyaltySpendPerPoint);
        if (points <= 0) return;
        db.LoyaltyLedgerEntries.Add(new LoyaltyLedgerEntry
        {
            UserId = userId.Value,
            PropertyId = booking.PropertyId,
            BookingId = booking.Id,
            Points = points,
            Reason = $"Hoàn tất booking {booking.Code}"
        });
    }

    private static BookingOperationError? ValidateCreate(CreateBookingRequest r)
    {
        if (!BookingDisplayColors.IsValid(r.DisplayColor)) return new("display_color_invalid", "Màu hiển thị không hợp lệ.");
        if (r.RoomId == Guid.Empty) return new("validation", "Vui lòng chọn phòng.");
        if (r.CheckOut <= r.CheckIn) return new("validation", "Giờ trả phòng phải sau giờ nhận phòng.");
        if (r.RoomAmount < 0 || r.SpecialSurchargeAmount < 0 || r.ExtraAmount < 0 || r.DiscountAmount < 0 || r.RoomAmount + r.SpecialSurchargeAmount + r.ExtraAmount - r.DiscountAmount < 0) return new("validation", "Các khoản tiền không hợp lệ.");
        if (r.Status is not (BookingStatus.Requested or BookingStatus.Held or BookingStatus.Confirmed)) return new("validation", "Trạng thái tạo booking không hợp lệ.");
        if (!r.CustomerId.HasValue && (string.IsNullOrWhiteSpace(r.CustomerName) || CustomerService.NormalizePhone(r.CustomerPhone).Length < 8)) return new("validation", "Tên và số điện thoại khách là bắt buộc khi tạo khách mới.");
        return ValidatePricingSnapshot(r.Type, r.RoomRateId, r.RateName, r.UnitPrice, r.NightCount, r.RoomAmount);
    }

    private static BookingOperationError? ValidateUpdate(UpdateBookingRequest r)
    {
        if (r.UpdateDisplayColor && !BookingDisplayColors.IsValid(r.DisplayColor)) return new("display_color_invalid", "Màu hiển thị không hợp lệ.");
        if (r.RoomId == Guid.Empty || r.CustomerId == Guid.Empty) return new("validation", "Phòng hoặc khách hàng không hợp lệ.");
        if (string.IsNullOrWhiteSpace(r.CustomerName) || CustomerService.NormalizePhone(r.CustomerPhone).Length < 8) return new("validation", "Thông tin khách hàng không hợp lệ.");
        if (r.CheckOut <= r.CheckIn) return new("validation", "Giờ trả phòng phải sau giờ nhận phòng.");
        if (r.RoomAmount < 0 || r.SpecialSurchargeAmount is < 0 || r.ExtraAmount < 0 || r.DiscountAmount < 0 || r.RoomAmount + (r.SpecialSurchargeAmount ?? 0) + r.ExtraAmount - r.DiscountAmount < 0) return new("validation", "Các khoản tiền không hợp lệ.");
        return ValidatePricingSnapshot(r.Type, r.RoomRateId, r.RateName, r.UnitPrice, r.NightCount, r.RoomAmount);
    }

    private static BookingOperationError? ValidatePricingSnapshot(BookingType type, Guid? rateId, string? rateName, decimal? unitPrice, int? nights, decimal roomAmount)
    {
        if (type != BookingType.MultiDay) return null;
        if (!rateId.HasValue || string.IsNullOrWhiteSpace(rateName) || !unitPrice.HasValue || unitPrice <= 0 || !nights.HasValue || nights <= 0) return new("validation", "Booking nhiều ngày phải có giá theo đêm và số đêm hợp lệ.");
        if (roomAmount != unitPrice.Value * nights.Value) return new("validation", "Tổng tiền phòng nhiều ngày không khớp giá theo đêm × số đêm.");
        return null;
    }

    private static BookingOperationError ConflictError() => new("booking_conflict", "Phòng đã có booking trong khoảng thời gian này.");

    // Name the booking that blocks the room so staff can see why: an overnight stay checking out at
    // 10:30 sits on the previous day's row of the calendar, so a 10:00 booking looks free but is not.
    private async Task<BookingOperationError> DescribeConflictAsync(Guid propertyId, Guid roomId, DateTime checkInUtc, DateTime checkOutUtc, Guid? excludeBookingId, CancellationToken cancellationToken)
    {
        var other = await db.Bookings.AsNoTracking()
            .Where(x => x.PropertyId == propertyId && x.RoomId == roomId && LockingStatuses.Contains(x.Status) &&
                        (!excludeBookingId.HasValue || x.Id != excludeBookingId.Value) &&
                        x.CheckInUtc < checkOutUtc && checkInUtc < x.CheckOutUtc)
            .OrderBy(x => x.CheckInUtc)
            .Select(x => new { x.Code, CustomerName = x.Customer.Name, x.CheckInUtc, x.CheckOutUtc })
            .FirstOrDefaultAsync(cancellationToken);
        if (other is null) return ConflictError();
        var timeZoneId = await db.Properties.AsNoTracking().Where(x => x.Id == propertyId).Select(x => x.TimeZoneId).SingleOrDefaultAsync(cancellationToken);
        TimeZoneInfo zone;
        try { zone = TimeZoneInfo.FindSystemTimeZoneById(string.IsNullOrWhiteSpace(timeZoneId) ? "Asia/Ho_Chi_Minh" : timeZoneId); }
        catch (Exception ex) when (ex is TimeZoneNotFoundException or InvalidTimeZoneException) { zone = TimeZoneInfo.Utc; }
        string Local(DateTime utc) => TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(utc, DateTimeKind.Utc), zone).ToString("HH:mm dd/MM", System.Globalization.CultureInfo.InvariantCulture);
        var guest = string.IsNullOrWhiteSpace(other.CustomerName) ? "" : $" ({other.CustomerName.Trim()})";
        return new("booking_conflict",
            $"Chưa lưu được: phòng đã có lượt {other.Code}{guest} từ {Local(other.CheckInUtc)} đến {Local(other.CheckOutUtc)}, trùng với giờ bạn chọn. Hãy đổi giờ nhận/trả phòng rồi bấm lưu lại.");
    }
    private static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
