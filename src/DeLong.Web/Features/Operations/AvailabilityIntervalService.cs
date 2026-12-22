using DeLong.Web.Common.Operations;
using DeLong.Web.Data;
using DeLong.Web.Domain.Enums;
using DeLong.Web.Features.PublicBooking;
using DeLong.Web.Features.Site;
using DeLong.Web.Features.Pricing;
using Microsoft.EntityFrameworkCore;
using DeLong.Web.Features.Bookings;

namespace DeLong.Web.Features.Operations;

public sealed record AvailabilityRangeDto(DateTime StartUtc, DateTime EndUtc);

public sealed record AdminAvailabilityOccupancyDto(
    Guid BookingId,
    BookingStatus Status,
    DateTime StartUtc,
    DateTime EndUtc,
    string CustomerName,
    string CustomerPhone,
    decimal BalanceAmount,
    bool HasSpecialRequest,
    bool IsFlexibleTime,
    bool IsMixedSlot,
    bool IsRoomBlock = false,
    string? BlockReason = null,
    string? DisplayColor = null,
    DateTime? BookingStartUtc = null,
    DateTime? BookingEndUtc = null,
    string? Note = null);

public sealed record AdminAvailabilitySlotDto(
    Guid RateId,
    string RateName,
    RoomRateType RateType,
    decimal Price,
    DateTime StartUtc,
    DateTime EndUtc,
    string State,
    double OccupiedRatio,
    IReadOnlyList<AdminAvailabilityOccupancyDto> Occupied,
    IReadOnlyList<AvailabilityRangeDto> Free,
    AdminSlotOverlapLockDto? OverlapLock = null);

/// <summary>
/// Set on a slot that guests cannot book online because the branch locks whole slots that a booking
/// (plus the 30-minute cleaning buffer) runs into. <see cref="Causes"/> are the stays doing it, with real times.
/// Staff can still create a booking there by hand.
/// </summary>
public sealed record AdminSlotOverlapLockDto(IReadOnlyList<AdminSlotOverlapCauseDto> Causes);

public sealed record AdminSlotOverlapCauseDto(string CustomerName, DateTime StartUtc, DateTime EndUtc, bool IsRoomBlock);

/// <summary>
/// One calendar row. <see cref="OutsideSlots"/> lists stays on this local date that touch none of the
/// day's timed rate slots (e.g. 15:00–15:30 between two shifts); without it they would not be drawn at all.
/// </summary>
public sealed record AdminAvailabilityDayDto(
    DateOnly Date,
    IReadOnlyList<AdminAvailabilitySlotDto> Slots,
    IReadOnlyList<AdminAvailabilityOccupancyDto>? OutsideSlots = null);

public sealed record AdminRoomAvailabilityDto(
    Guid PropertyId,
    Guid RoomId,
    string RoomCode,
    string RoomName,
    string TimeZoneId,
    DateOnly From,
    int Days,
    IReadOnlyList<AdminAvailabilityDayDto> Calendar,
    bool IsBookingLocked = false,
    string? BookingLockReason = null,
    DateTime? BookingLockedAtUtc = null,
    string? BookingLockedByName = null);

public sealed record PublicAvailabilityOccupancyDto(
    string Kind,
    DateTime StartUtc,
    DateTime EndUtc);

public sealed record PublicAvailabilitySlotDto(
    Guid RateId,
    string RateName,
    RoomRateType RateType,
    decimal Price,
    DateTime StartUtc,
    DateTime EndUtc,
    string State,
    double OccupiedRatio,
    IReadOnlyList<PublicAvailabilityOccupancyDto> Occupied,
    IReadOnlyList<AvailabilityRangeDto> Free,
    DateTime? BookableStartUtc,
    DateTime? BookableEndUtc,
    string? AvailabilityNote,
    DateTime? EarlyCheckInUtc = null,
    DateTime? LateCheckOutUtc = null);

public sealed record PublicAvailabilityDayDto(
    DateOnly Date,
    IReadOnlyList<PublicAvailabilitySlotDto> Slots,
    PricingDayProfile DayProfile = PricingDayProfile.Weekday,
    string? SpecialDayName = null,
    decimal SurchargePercent = 0,
    SpecialDayBookingMode BookingMode = SpecialDayBookingMode.Normal,
    bool AllowThreeSlotCombo = true,
    decimal? EffectiveFullDayPrice = null);

public sealed record PublicRoomAvailabilityDto(
    Guid RoomId,
    string RoomCode,
    string RoomName,
    bool FullDayPricingEnabled,
    decimal? FullDayPrice,
    bool UseWeekdayFullDayPriceOnWeekend,
    decimal? WeekendFullDayPrice,
    bool ThreeSlotDiscountEnabled,
    int ThreeSlotCount,
    decimal ThreeSlotDiscountPercent,
    string TimeZoneId,
    DateOnly From,
    int Days,
    IReadOnlyList<PublicAvailabilityDayDto> Calendar,
    bool IsBookingLocked = false,
    DateTime? BookingScheduleUpdatedAtUtc = null,
    decimal? StayExtensionPricePerHalfHour = null,
    decimal? ThreeSlotDiscountAmount = null,
    bool FullDayDaytimeOnly = false,
    bool SlotPackagePricing = false);

public sealed record AvailabilityOccupancyInput(
    Guid BookingId,
    BookingStatus Status,
    DateTime StartUtc,
    DateTime EndUtc,
    string CustomerName = "",
    string CustomerPhone = "",
    decimal BalanceAmount = 0,
    bool HasSpecialRequest = false,
    bool IsFlexibleTime = false,
    bool IsMixedSlot = false,
    bool IsRoomBlock = false,
    string? BlockReason = null,
    string? DisplayColor = null,
    DateTime? BookingStartUtc = null,
    DateTime? BookingEndUtc = null,
    string? Note = null)
{
    /// <summary>The stay's real check-in, never padded by turnover and never clipped to a rate slot.</summary>
    public DateTime ActualStartUtc => BookingStartUtc ?? StartUtc;

    /// <summary>The stay's real check-out, never padded by turnover and never clipped to a rate slot.</summary>
    public DateTime ActualEndUtc => BookingEndUtc ?? EndUtc;
}

public sealed record AvailabilityProjection(
    string State,
    double OccupiedRatio,
    IReadOnlyList<AvailabilityOccupancyInput> Occupied,
    IReadOnlyList<AvailabilityRangeDto> Free);

public static class AvailabilityIntervalProjector
{
    public static AvailabilityProjection Project(
        DateTime slotStartUtc,
        DateTime slotEndUtc,
        IEnumerable<AvailabilityOccupancyInput> source)
    {
        if (slotEndUtc <= slotStartUtc)
            throw new ArgumentException("Slot end must be after slot start.");

        var occupied = source
            .Where(x => x.StartUtc < slotEndUtc && slotStartUtc < x.EndUtc)
            .Select(x => x with
            {
                // The drawn part is clipped to the slot; the real stay is kept for labels and tooltips.
                BookingStartUtc = x.ActualStartUtc,
                BookingEndUtc = x.ActualEndUtc,
                StartUtc = x.StartUtc < slotStartUtc ? slotStartUtc : x.StartUtc,
                EndUtc = x.EndUtc > slotEndUtc ? slotEndUtc : x.EndUtc
            })
            .Where(x => x.EndUtc > x.StartUtc)
            .OrderBy(x => x.StartUtc)
            .ThenBy(x => x.EndUtc)
            .ToList();

        var free = new List<AvailabilityRangeDto>();
        var cursor = slotStartUtc;
        var occupiedTicks = 0L;
        foreach (var interval in occupied)
        {
            if (interval.StartUtc > cursor)
                free.Add(new AvailabilityRangeDto(cursor, interval.StartUtc));

            var effectiveStart = interval.StartUtc > cursor ? interval.StartUtc : cursor;
            if (interval.EndUtc > effectiveStart)
                occupiedTicks += interval.EndUtc.Ticks - effectiveStart.Ticks;
            if (interval.EndUtc > cursor) cursor = interval.EndUtc;
        }
        if (cursor < slotEndUtc)
            free.Add(new AvailabilityRangeDto(cursor, slotEndUtc));

        var totalTicks = slotEndUtc.Ticks - slotStartUtc.Ticks;
        var ratio = totalTicks <= 0 ? 0d : Math.Clamp((double)occupiedTicks / totalTicks, 0d, 1d);
        var state = ratio <= 0d ? "available" : ratio >= 0.999999d ? "occupied" : "partial";
        return new AvailabilityProjection(state, Math.Round(ratio, 4), occupied, free);
    }
}

public sealed class AvailabilityIntervalService(
    AppDbContext db,
    PublicPropertyResolver propertyResolver,
    StoragePaths storagePaths,
    PricingService pricingService)
{
    private static readonly BookingStatus[] LockingStatuses = DeLong.Web.Features.Bookings.BookingRules.OccupyingStatuses;

    public async Task<AdminRoomAvailabilityDto?> GetAdminAsync(
        Guid propertyId,
        Guid roomId,
        DateOnly from,
        int days,
        CancellationToken cancellationToken = default)
    {
        days = Math.Clamp(days, 1, 31);

        var timeZoneId = await db.Properties.AsNoTracking()
            .Where(x => x.Id == propertyId && x.IsActive)
            .Select(x => x.TimeZoneId)
            .SingleOrDefaultAsync(cancellationToken);
        if (timeZoneId is null) return null;
        return await BuildAdminRoomAsync(propertyId, timeZoneId, roomId, from, days, cancellationToken);
    }

    /// <summary>
    /// Availability for every active room of one property (admin multi-room overview).
    /// Expired holds are released once per property and rooms are built sequentially on one DbContext.
    /// </summary>
    public async Task<IReadOnlyList<AdminRoomAvailabilityDto>> GetAdminManyAsync(
        Guid propertyId,
        DateOnly from,
        int days,
        int maxRooms,
        CancellationToken cancellationToken = default)
    {
        days = Math.Clamp(days, 1, 31);
        var timeZoneId = await db.Properties.AsNoTracking()
            .Where(x => x.Id == propertyId && x.IsActive)
            .Select(x => x.TimeZoneId)
            .SingleOrDefaultAsync(cancellationToken);
        if (timeZoneId is null || maxRooms <= 0) return [];
        var roomIds = await db.Rooms.AsNoTracking()
            .Where(x => x.PropertyId == propertyId && x.IsActive)
            .OrderBy(x => x.SortOrder).ThenBy(x => x.Name).ThenBy(x => x.Id)
            .Select(x => x.Id)
            .Take(maxRooms)
            .ToListAsync(cancellationToken);
        var result = new List<AdminRoomAvailabilityDto>(roomIds.Count);
        foreach (var roomId in roomIds)
        {
            var room = await BuildAdminRoomAsync(propertyId, timeZoneId, roomId, from, days, cancellationToken);
            if (room is not null) result.Add(room);
        }
        return result;
    }

    private async Task<AdminRoomAvailabilityDto?> BuildAdminRoomAsync(
        Guid propertyId,
        string timeZoneId,
        Guid roomId,
        DateOnly from,
        int days,
        CancellationToken cancellationToken)
    {
        var property = new { Id = propertyId, TimeZoneId = timeZoneId };
        var room = await db.Rooms.AsNoTracking()
            .Where(x => x.PropertyId == propertyId && x.Id == roomId && x.IsActive)
            .Select(x => new { x.Id, x.Code, x.Name, x.IsBookingLocked, x.BookingLockReason, x.BookingLockedAtUtc,
                BookingLockedByName = db.Users.Where(u => u.Id == x.BookingLockedByUserId).Select(u => u.DisplayName != "" ? u.DisplayName : u.UserName).FirstOrDefault(), x.FullDayPricingEnabled, x.FullDayPrice, x.UseWeekdayFullDayPriceOnWeekend, x.WeekendFullDayPrice, BookingScheduleUpdatedAtUtc = db.RoomBookingBlocks.Where(b => b.PropertyId == property.Id && b.RoomId == x.Id).Max(b => (DateTime?)b.UpdatedAtUtc) })
            .SingleOrDefaultAsync(cancellationToken);
        if (room is null) return null;

        var calendar = await BuildAsync(propertyId, roomId, property.TimeZoneId, from, days, 0, cancellationToken);
        // Every day carries the same occupancy list (slots + stays between slots), so classify it once.
        var bookingIds = (calendar.Count > 0 ? calendar[0].Occupancy : Array.Empty<AvailabilityOccupancyInput>())
            .Where(x => !x.IsRoomBlock).Select(x => x.BookingId).Distinct().ToArray();
        var displays = await BookingScheduleDisplay.LoadAsync(db, propertyId, bookingIds, cancellationToken);
        var overlapLock = room.IsBookingLocked
            ? SlotOverlapLockSettings.Defaults
            : await new SlotOverlapLockSettingsStore(storagePaths).GetAsync(propertyId, cancellationToken);
        // The web uses a 30-minute cleaning buffer around bookings (room blocks are not padded); mirror it here.
        IReadOnlyList<AvailabilityOccupancyInput> publicOccupancy = overlapLock.Enabled && calendar.Count > 0
            ? calendar[0].Occupancy.Select(x => x.IsRoomBlock ? x : x with
            {
                StartUtc = x.StartUtc.AddMinutes(-PublicTurnoverMinutes),
                EndUtc = x.EndUtc.AddMinutes(PublicTurnoverMinutes)
            }).ToList()
            : [];
        return new AdminRoomAvailabilityDto(
            propertyId, room.Id, room.Code, room.Name, property.TimeZoneId, from, days,
            calendar.Select(day => new AdminAvailabilityDayDto(
                day.Date,
                day.Slots.Select(slot => new AdminAvailabilitySlotDto(
                    slot.RateId, slot.RateName, slot.RateType, slot.Price,
                    slot.StartUtc, slot.EndUtc, slot.Projection.State, slot.Projection.OccupiedRatio,
                    slot.Projection.Occupied.Select(x => new AdminAvailabilityOccupancyDto(
                        x.BookingId, x.Status, x.StartUtc, x.EndUtc, x.CustomerName, x.CustomerPhone,
                        x.BalanceAmount, x.HasSpecialRequest,
                        displays.GetValueOrDefault(x.BookingId)?.IsFlexibleTime ?? x.IsFlexibleTime,
                        displays.GetValueOrDefault(x.BookingId)?.IsMixedSlot ?? x.IsMixedSlot,
                        x.IsRoomBlock, x.BlockReason, x.DisplayColor, x.ActualStartUtc, x.ActualEndUtc, ShortNote(x.Note))).ToList(),
                    slot.Projection.Free,
                    OverlapLockFor(slot, publicOccupancy, overlapLock))).ToList(),
                OutsideSlotsFor(day, displays))).ToList(), room.IsBookingLocked, room.BookingLockReason, room.BookingLockedAtUtc, room.BookingLockedByName);
    }

    public async Task<PublicRoomAvailabilityDto?> GetPublicAsync(
        string? siteSlug,
        Guid roomId,
        DateOnly from,
        int days,
        CancellationToken cancellationToken = default)
    {
        var property = await propertyResolver.ResolveAsync(siteSlug, cancellationToken);
        if (property is null) return null;
        return await BuildPublicRoomAsync(property, roomId, from, Math.Clamp(days, 1, 14), cancellationToken);
    }

    /// <summary>
    /// Availability for several rooms of one property in a single call (multi-room public calendar).
    /// Expired holds are released once per call instead of once per room, and rooms are built
    /// sequentially on one DbContext, so a page showing many rooms costs one request per property.
    /// </summary>
    public async Task<IReadOnlyList<PublicRoomAvailabilityDto>?> GetPublicManyAsync(
        string? siteSlug,
        IReadOnlyList<Guid> roomIds,
        DateOnly from,
        int days,
        CancellationToken cancellationToken = default)
    {
        var property = await propertyResolver.ResolveAsync(siteSlug, cancellationToken);
        if (property is null) return null;
        days = Math.Clamp(days, 1, 14);
        var result = new List<PublicRoomAvailabilityDto>();
        foreach (var roomId in roomIds.Distinct().Take(MaxRoomsPerPublicBatch))
        {
            var room = await BuildPublicRoomAsync(property, roomId, from, days, cancellationToken);
            if (room is not null) result.Add(room);
        }
        return result;
    }

    public const int MaxRoomsPerPublicBatch = 24;

    private const int PublicTurnoverMinutes = 30;

    private static AdminSlotOverlapLockDto? OverlapLockFor(
        AvailabilitySlot slot,
        IReadOnlyList<AvailabilityOccupancyInput> publicOccupancy,
        SlotOverlapLockSettings settings)
    {
        if (!settings.Enabled || publicOccupancy.Count == 0) return null;
        var projection = AvailabilityIntervalProjector.Project(slot.StartUtc, slot.EndUtc, publicOccupancy);
        // Untouched slots stay open and fully taken slots are already drawn as booked.
        if (projection.Occupied.Count == 0 || projection.Free.Count == 0) return null;
        if (projection.Free.Count == 1 &&
            !PublicRemainingTimePolicy.IsLockedByOverlap(slot.StartUtc, slot.EndUtc, projection.Free[0], settings))
            return null;
        return new AdminSlotOverlapLockDto(projection.Occupied
            .GroupBy(x => x.BookingId)
            .Select(x => x.First())
            .Select(x => new AdminSlotOverlapCauseDto(x.CustomerName, x.ActualStartUtc, x.ActualEndUtc, x.IsRoomBlock))
            .ToList());
    }

    private async Task<PublicRoomAvailabilityDto?> BuildPublicRoomAsync(
        PublicPropertyContext property,
        Guid roomId,
        DateOnly from,
        int days,
        CancellationToken cancellationToken)
    {
        var room = await db.Rooms.AsNoTracking()
            .Where(x => x.PropertyId == property.Id && x.Id == roomId && x.IsActive && x.IsPublished)
            .Select(x => new { x.Id, x.Code, x.Name, x.IsBookingLocked, x.Property.PublicMinimumRemainingMinutes, x.Property.PublicCalendarDayRolloverMinutes, x.FullDayPricingEnabled, x.FullDayPrice, x.UseWeekdayFullDayPriceOnWeekend, x.WeekendFullDayPrice, BookingScheduleUpdatedAtUtc = db.RoomBookingBlocks.Where(b => b.PropertyId == property.Id && b.RoomId == x.Id).Max(b => (DateTime?)b.UpdatedAtUtc) })
            .SingleOrDefaultAsync(cancellationToken);
        if (room is null) return null;

        const int turnoverMinutes = 30;
        var calendar = await BuildAsync(property.Id, roomId, property.TimeZoneId, from, days, turnoverMinutes, cancellationToken);
        var pricingSettings = await pricingService.GetSettingsAsync(property.Id, cancellationToken);
        var stayExtension = await new StayExtensionSettingsStore(storagePaths).GetAsync(property.Id, cancellationToken);
        var stayExtensionPrice = room.IsBookingLocked ? null : stayExtension.PriceFor(room.Id);
        var overlapLock = await new SlotOverlapLockSettingsStore(storagePaths).GetAsync(property.Id, cancellationToken);
        var nowUtc = DateTime.UtcNow;
        var timeZone = TimeZoneInfo.FindSystemTimeZoneById(property.TimeZoneId);
        var realToday = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(nowUtc, timeZone));
        var publicToday = PublicCalendarDay.Today(timeZone, room.PublicCalendarDayRolloverMinutes, nowUtc);
        return new PublicRoomAvailabilityDto(
            room.Id, room.Code, room.Name, room.FullDayPricingEnabled, room.FullDayPrice, room.UseWeekdayFullDayPriceOnWeekend, room.WeekendFullDayPrice,
            pricingSettings.ThreeSlotDiscountEnabled, pricingSettings.ThreeSlotCount, pricingSettings.ThreeSlotDiscountPercent,
            property.TimeZoneId, from, days,
            calendar.Select(day => new PublicAvailabilityDayDto(
                day.Date,
                day.Slots.Select(slot =>
                {
                    // Yesterday's row stays until the rollover time, but its finished slots are no longer sold.
                    var ended = PublicCalendarDay.IsClosed(day.Date, slot.EndUtc, publicToday, realToday, nowUtc);
                    var bookable = !room.IsBookingLocked && !ended && slot.Projection.Free.Count == 1 ? slot.Projection.Free[0] : null;
                    var adjusted = bookable is not null &&
                                   (bookable.StartUtc > slot.StartUtc || bookable.EndUtc < slot.EndUtc);
                    var lockedByOverlap = bookable is not null && PublicRemainingTimePolicy.IsLockedByOverlap(slot.StartUtc, slot.EndUtc, bookable, overlapLock);
                    var tooShort = bookable is not null && PublicRemainingTimePolicy.IsTooShort(slot.StartUtc, slot.EndUtc, bookable, room.PublicMinimumRemainingMinutes, overlapLock);
                    if (tooShort) bookable = null;
                    DateTime? early = null, late = null;
                    if (stayExtensionPrice is not null && bookable is not null && slot.RateType != RoomRateType.Nightly)
                    {
                        var timed = day.Slots.Where(x => x.RateType != RoomRateType.Nightly).OrderBy(x => x.StartUtc).ToList();
                        var index = timed.IndexOf(slot);
                        if (stayExtension.EarlyCheckInEnabled && bookable.StartUtc == slot.StartUtc && index > 0)
                            early = StayExtensionPolicy.EarliestCheckIn(slot.StartUtc,
                                new AvailabilityRangeDto(timed[index - 1].StartUtc, timed[index - 1].EndUtc),
                                day.Occupancy, room.PublicMinimumRemainingMinutes, nowUtc, overlapLock);
                        if (stayExtension.LateCheckOutEnabled && bookable.EndUtc == slot.EndUtc && index >= 0 && index < timed.Count - 1)
                            late = StayExtensionPolicy.LatestCheckOut(slot.EndUtc,
                                new AvailabilityRangeDto(timed[index + 1].StartUtc, timed[index + 1].EndUtc),
                                day.Occupancy, room.PublicMinimumRemainingMinutes, overlapLock);
                    }
                    return new PublicAvailabilitySlotDto(
                        slot.RateId, slot.RateName, slot.RateType, slot.Price,
                        slot.StartUtc, slot.EndUtc, ended ? "ended" : tooShort ? "occupied" : slot.Projection.State, slot.Projection.OccupiedRatio,
                        slot.Projection.Occupied.Select(x => new PublicAvailabilityOccupancyDto(
                            x.IsRoomBlock ? "locked" : x.Status == BookingStatus.Held ? "held" : "booked",
                            x.StartUtc,
                            x.EndUtc)).ToList(),
                        slot.Projection.Free,
                        bookable?.StartUtc,
                        bookable?.EndUtc,
                        lockedByOverlap ? "Khung này đã bị lượt khách trước lấn sang nên không nhận đặt online. Vui lòng chọn khung khác hoặc liên hệ Home." : tooShort ? "Khung còn lại quá ngắn để đặt online. Vui lòng chọn khung khác hoặc liên hệ Home." : adjusted ? "Thời gian được điều chỉnh theo lịch khóa phòng hoặc để dành 30 phút dọn phòng giữa hai lượt khách." : null,
                        early,
                        late);
                }).ToList(),
                day.Policy.DayProfile,
                day.Policy.SpecialDayName,
                day.Policy.SurchargePercent,
                day.Policy.BookingMode,
                day.Policy.AllowThreeSlotCombo,
                room.FullDayPricingEnabled
                    ? day.Policy.DayProfile == PricingDayProfile.Weekend && !room.UseWeekdayFullDayPriceOnWeekend
                        ? room.WeekendFullDayPrice
                        : room.FullDayPrice
                    : null)).ToList(), room.IsBookingLocked, room.BookingScheduleUpdatedAtUtc,
            stayExtensionPrice is not null && (stayExtension.EarlyCheckInEnabled || stayExtension.LateCheckOutEnabled) ? stayExtensionPrice : null,
            pricingSettings.ThreeSlotDiscountAmount, pricingSettings.FullDayDaytimeOnly, pricingSettings.SlotPackagePricing);
    }

    private async Task<IReadOnlyList<AvailabilityDay>> BuildAsync(
        Guid propertyId,
        Guid roomId,
        string timeZoneId,
        DateOnly from,
        int days,
        int turnoverMinutes,
        CancellationToken cancellationToken)
    {
        var timeZone = TimeZoneInfo.FindSystemTimeZoneById(timeZoneId);
        var rates = await db.RoomRates.AsNoTracking()
            .Where(x => x.RoomId == roomId && x.IsActive)
            .OrderBy(x => x.SortOrder)
            .ThenBy(x => x.StartTime)
            .ThenBy(x => x.Name)
            .Select(x => new RateRow(x.Id, x.Name, x.Type, x.StartTime, x.EndTime, x.IsOvernight, x.Price, x.UseWeekdayPriceOnWeekend, x.WeekendPrice))
            .ToListAsync(cancellationToken);
        var dates = Enumerable.Range(0, days).Select(offset => from.AddDays(offset)).ToArray();
        var policies = await pricingService.ResolvePoliciesAsync(propertyId, dates, cancellationToken);

        var windowStartLocal = from.ToDateTime(TimeOnly.MinValue);
        var windowEndLocal = from.AddDays(days + 1).ToDateTime(TimeOnly.MaxValue);
        var windowStartUtc = ToUtc(windowStartLocal, timeZone).AddMinutes(-turnoverMinutes);
        var windowEndUtc = ToUtc(windowEndLocal, timeZone).AddMinutes(turnoverMinutes);
        var bookings = await db.Bookings.AsNoTracking()
            .Where(x => x.PropertyId == propertyId && x.RoomId == roomId &&
                        LockingStatuses.Contains(x.Status) &&
                        x.CheckInUtc < windowEndUtc && windowStartUtc < x.CheckOutUtc)
            .Select(x => new AvailabilityOccupancyInput(
                x.Id,
                x.Status,
                x.CheckInUtc.AddMinutes(-turnoverMinutes),
                x.CheckOutUtc.AddMinutes(turnoverMinutes),
                x.Customer.Name,
                x.Customer.Phone,
                x.RoomAmount + x.SpecialSurchargeAmount + x.ExtraAmount - x.DiscountAmount -
                    x.Payments.Where(payment => !payment.IsVoided)
                        .Sum(payment => payment.Type == PaymentType.Receipt ? payment.Amount : -payment.Amount),
                x.Note != null && x.Note != "",
                x.Type == BookingType.TimeSlot && x.RoomRateId == null && !x.RateSegments.Any(),
                x.RateSegments.Count() > 1, false, null, x.DisplayColor,
                x.CheckInUtc, x.CheckOutUtc, x.Note))
            .ToListAsync(cancellationToken);

        var result = new List<AvailabilityDay>(days);
        var blocks = await db.RoomBookingBlocks.AsNoTracking()
            .Where(x => x.PropertyId == propertyId && x.RoomId == roomId && x.CancelledAtUtc == null &&
                x.StartUtc < windowEndUtc && windowStartUtc < x.EndUtc)
            .Select(x => new AvailabilityOccupancyInput(x.Id, BookingStatus.Confirmed, x.StartUtc, x.EndUtc,
                "Tạm khóa", "", 0, false, false, false, true, x.Reason, null, x.StartUtc, x.EndUtc)).ToListAsync(cancellationToken);
        bookings.AddRange(blocks);
        for (var offset = 0; offset < days; offset++)
        {
            var date = from.AddDays(offset);
            var policy = policies[date];
            var slots = new List<AvailabilitySlot>(rates.Count);
            foreach (var rate in rates)
            {
                var startLocal = date.ToDateTime(rate.StartTime);
                var crossesMidnight = rate.Type is RoomRateType.Overnight or RoomRateType.Nightly ||
                                      rate.IsOvernight || rate.EndTime <= rate.StartTime;
                var endDate = crossesMidnight ? date.AddDays(1) : date;
                var endLocal = endDate.ToDateTime(rate.EndTime);
                var startUtc = ToUtc(startLocal, timeZone);
                var endUtc = ToUtc(endLocal, timeZone);
                var projection = AvailabilityIntervalProjector.Project(startUtc, endUtc, bookings);
                var effectivePrice = policy.DayProfile == PricingDayProfile.Weekend && !rate.UseWeekdayPriceOnWeekend
                    ? rate.WeekendPrice ?? 0
                    : rate.Price;
                if (policy.SurchargePercent > 0)
                    effectivePrice += decimal.Round(effectivePrice * policy.SurchargePercent / 100m, 0, MidpointRounding.AwayFromZero);
                slots.Add(new AvailabilitySlot(rate.Id, rate.Name, rate.Type, effectivePrice, startUtc, endUtc, projection));
            }
            result.Add(new AvailabilityDay(date, slots, policy, bookings,
                ToUtc(date.ToDateTime(TimeOnly.MinValue), timeZone),
                ToUtc(date.AddDays(1).ToDateTime(TimeOnly.MinValue), timeZone)));
        }
        return result;
    }

    private static DateTime ToUtc(DateTime local, TimeZoneInfo timeZone) =>
        TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(local, DateTimeKind.Unspecified), timeZone);

    private sealed record RateRow(
        Guid Id,
        string Name,
        RoomRateType Type,
        TimeOnly StartTime,
        TimeOnly EndTime,
        bool IsOvernight,
        decimal Price,
        bool UseWeekdayPriceOnWeekend,
        decimal? WeekendPrice);

    private sealed record AvailabilitySlot(
        Guid RateId,
        string RateName,
        RoomRateType RateType,
        decimal Price,
        DateTime StartUtc,
        DateTime EndUtc,
        AvailabilityProjection Projection);

    private sealed record AvailabilityDay(
        DateOnly Date,
        IReadOnlyList<AvailabilitySlot> Slots,
        PricingDayPolicy Policy,
        IReadOnlyList<AvailabilityOccupancyInput> Occupancy,
        DateTime DayStartUtc,
        DateTime DayEndUtc);

    // The overview hover card shows the staff note. It is repeated in every slot the stay touches,
    // so keep it short to stop one long note from bloating the whole month payload.
    private static string? ShortNote(string? note)
    {
        if (string.IsNullOrWhiteSpace(note)) return null;
        var text = note.Trim();
        return text.Length <= 200 ? text : text[..200] + "…";
    }

    /// <summary>
    /// Stays on this local date that overlap none of the timed (non-nightly) slots, so the admin
    /// calendar can still show them. Actual times are used, never the turnover-padded ones.
    /// </summary>
    private static IReadOnlyList<AdminAvailabilityOccupancyDto> OutsideSlotsFor(
        AvailabilityDay day,
        IReadOnlyDictionary<Guid, BookingScheduleDisplay> displays)
    {
        var timed = day.Slots.Where(slot => slot.RateType != RoomRateType.Nightly).ToList();
        return OutsideSlotRanges(day.DayStartUtc, day.DayEndUtc,
                timed.Select(slot => new AvailabilityRangeDto(slot.StartUtc, slot.EndUtc)).ToList(), day.Occupancy)
            .Select(x => new AdminAvailabilityOccupancyDto(
                x.BookingId, x.Status, x.ActualStartUtc, x.ActualEndUtc, x.CustomerName, x.CustomerPhone,
                x.BalanceAmount, x.HasSpecialRequest,
                displays.GetValueOrDefault(x.BookingId)?.IsFlexibleTime ?? x.IsFlexibleTime,
                displays.GetValueOrDefault(x.BookingId)?.IsMixedSlot ?? x.IsMixedSlot,
                x.IsRoomBlock, x.BlockReason, x.DisplayColor, x.ActualStartUtc, x.ActualEndUtc, ShortNote(x.Note)))
            .ToList();
    }

    /// <summary>Occupancies inside [dayStart, dayEnd) whose real time touches none of <paramref name="slots"/>.</summary>
    public static IReadOnlyList<AvailabilityOccupancyInput> OutsideSlotRanges(
        DateTime dayStartUtc,
        DateTime dayEndUtc,
        IReadOnlyList<AvailabilityRangeDto> slots,
        IEnumerable<AvailabilityOccupancyInput> occupancy) =>
        occupancy
            .Where(x => x.ActualStartUtc < dayEndUtc && dayStartUtc < x.ActualEndUtc)
            .Where(x => !slots.Any(slot => x.ActualStartUtc < slot.EndUtc && slot.StartUtc < x.ActualEndUtc))
            .GroupBy(x => (x.BookingId, x.IsRoomBlock)).Select(group => group.First())
            .OrderBy(x => x.ActualStartUtc)
            .ToList();
}
