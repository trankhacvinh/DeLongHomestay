using System.Globalization;
using DeLong.Web.Features.Rooms;
using DeLong.Web.Data;
using DeLong.Web.Domain.Entities;
using DeLong.Web.Domain.Enums;
using DeLong.Web.Features.Bookings;
using DeLong.Web.Features.Customers;
using DeLong.Web.Features.Site;
using DeLong.Web.Features.Pricing;
using DeLong.Web.Features.Operations;
using Microsoft.EntityFrameworkCore;

namespace DeLong.Web.Features.PublicBooking;

public sealed class PublicBookingService(AppDbContext db, BookingService bookingService, PublicPropertyResolver? resolver = null, PricingService? pricingService = null, DeLong.Web.Common.Operations.StoragePaths? storagePaths = null)
{
    private readonly PublicPropertyResolver publicPropertyResolver = resolver ?? new PublicPropertyResolver(db);
    private static readonly BookingStatus[] LockingStatuses = BookingRules.OccupyingStatuses;
    private const int TurnoverMinutes = 30;
    private sealed record BookingConflictWindow(Guid RoomId, DateTime CheckInUtc, DateTime CheckOutUtc);
    private sealed class ResolvedPublicSlot(
        DateOnly serviceDate,
        int rateIndex,
        Guid rateId,
        string rateName,
        decimal listPrice,
        DateTime checkInUtc,
        DateTime checkOutUtc)
    {
        public DateOnly ServiceDate { get; } = serviceDate;
        public int RateIndex { get; } = rateIndex;
        public Guid RateId { get; } = rateId;
        public string RateName { get; } = rateName;
        public decimal ListPrice { get; set; } = listPrice;
        public DateTime CheckInUtc { get; } = checkInUtc;
        public DateTime CheckOutUtc { get; } = checkOutUtc;
        public decimal AppliedAmount { get; set; } = listPrice;
        public decimal SpecialSurchargeAmount { get; set; }
        public decimal ComboDiscountPercent { get; set; }
        public decimal ComboDiscountAmount { get; set; }
        public PricingDayProfile DayProfile { get; set; } = PricingDayProfile.Weekday;
        public Guid? SpecialPricingDayId { get; set; }
        public string? SpecialDayName { get; set; }
        public decimal SpecialSurchargePercent { get; set; }
        public string PricingRule { get; set; } = "standard";
    }

    public Task<PublicCatalogDto?> GetCatalogAsync(DateOnly? availabilityDate = null, CancellationToken cancellationToken = default) =>
        GetCatalogAsync(null, availabilityDate, cancellationToken);

    public async Task<PublicCatalogDto?> GetCatalogAsync(string? siteSlug, DateOnly? availabilityDate = null, CancellationToken cancellationToken = default)
    {
        var property = await publicPropertyResolver.ResolveAsync(siteSlug, cancellationToken);
        if (property is null) return null;
        HashSet<(Guid RoomId, Guid RateId)> unavailable = availabilityDate.HasValue ? await GetUnavailableRateKeysAsync(property.Id, property.TimeZoneId, availabilityDate.Value, cancellationToken) : [];
        PropertyPricingSettings? pricingSettings = null;
        PricingDayPolicy? datePolicy = null;
        if (availabilityDate.HasValue && pricingService is not null)
        {
            pricingSettings = await pricingService.GetSettingsAsync(property.Id, cancellationToken);
            var policies = await pricingService.ResolvePoliciesAsync(property.Id, [availabilityDate.Value], cancellationToken);
            datePolicy = policies.GetValueOrDefault(availabilityDate.Value);
        }
        var rooms = await db.Rooms.AsNoTracking().Where(x => x.PropertyId == property.Id && x.IsActive && x.IsPublished).OrderBy(x => x.SortOrder).ThenBy(x => x.Name)
            .Select(x => new
            {
                x.Id, x.Code, x.Name, x.Capacity, x.IsBookingLocked, x.FullDayPricingEnabled, x.FullDayPrice,
                AmenityNames = x.Amenities.Where(a => a.Amenity.IsActive).Select(a => a.Amenity.Name).ToList(),
                x.UseWeekdayFullDayPriceOnWeekend, x.WeekendFullDayPrice,
                Rates = x.Rates.Where(r => r.IsActive).OrderBy(r => r.SortOrder).Select(r => new
                {
                    r.Id, r.Name, r.StartTime, r.EndTime, r.Type, r.IsOvernight, r.Price,
                    r.UseWeekdayPriceOnWeekend, r.WeekendPrice
                }).ToList()
            }).ToListAsync(cancellationToken);
        var roomDtos = new List<PublicRoomDto>(rooms.Count);
        foreach (var room in rooms)
        {
            var rates = new List<PublicRateDto>(room.Rates.Count);
            var timeSlotRates = room.Rates.Where(x => x.Type != RoomRateType.Nightly).ToList();
            for (var rateIndex = 0; rateIndex < room.Rates.Count; rateIndex++)
            {
                var rate = room.Rates[rateIndex];
                var price = rate.Price;
                if (availabilityDate.HasValue && pricingSettings is not null && datePolicy is not null && rate.Type != RoomRateType.Nightly)
                {
                    var pricingRateIndex = timeSlotRates.FindIndex(x => x.Id == rate.Id);
                    var input = new PricingSelectionInput(availabilityDate.Value, pricingRateIndex, rate.Id, rate.Name,
                        rate.Price, rate.UseWeekdayPriceOnWeekend, rate.WeekendPrice);
                    var calculationSettings = new PricingCalculationSettings(timeSlotRates.Count, room.FullDayPricingEnabled,
                        room.FullDayPrice, room.UseWeekdayFullDayPriceOnWeekend, room.WeekendFullDayPrice,
                        pricingSettings.ThreeSlotDiscountEnabled, pricingSettings.ThreeSlotCount,
                        pricingSettings.ThreeSlotDiscountPercent, pricingSettings.ThreeSlotDiscountAmount);
                    var (pricing, _) = PricingCalculator.Calculate([input], calculationSettings,
                        new Dictionary<DateOnly, PricingDayPolicy> { [availabilityDate.Value] = datePolicy });
                    if (pricing is not null) price = pricing.TotalBeforeVoucher;
                }
                rates.Add(new PublicRateDto(rate.Id, rate.Name, rate.StartTime.ToString("HH:mm"),
                    rate.EndTime.ToString("HH:mm"), rate.Type, rate.IsOvernight, price,
                    !room.IsBookingLocked && (!availabilityDate.HasValue || !unavailable.Contains((room.Id, rate.Id))) &&
                    (rate.Type == RoomRateType.Nightly || datePolicy?.BookingMode != SpecialDayBookingMode.FullDayOnly)));
            }
            var fullDayPrice = room.FullDayPrice;
            if (availabilityDate.HasValue && pricingSettings is not null && datePolicy is not null && room.FullDayPricingEnabled && timeSlotRates.Count > 0)
            {
                var fullDayInputs = timeSlotRates.Select((rate, index) => new PricingSelectionInput(
                    availabilityDate.Value, index, rate.Id, rate.Name, rate.Price,
                    rate.UseWeekdayPriceOnWeekend, rate.WeekendPrice))
                    .Where((_, index) => !pricingSettings.FullDayDaytimeOnly || (timeSlotRates[index].Type == RoomRateType.TimeSlot && !timeSlotRates[index].IsOvernight))
                    .ToList();
                var calculationSettings = new PricingCalculationSettings(timeSlotRates.Count, true,
                    room.FullDayPrice, room.UseWeekdayFullDayPriceOnWeekend, room.WeekendFullDayPrice,
                    pricingSettings.ThreeSlotDiscountEnabled, pricingSettings.ThreeSlotCount,
                    pricingSettings.ThreeSlotDiscountPercent, pricingSettings.ThreeSlotDiscountAmount,
                    pricingSettings.FullDayDaytimeOnly ? fullDayInputs.Select(x => x.RateId).ToHashSet() : null);
                var (fullDayPricing, _) = PricingCalculator.Calculate(fullDayInputs, calculationSettings,
                    new Dictionary<DateOnly, PricingDayPolicy> { [availabilityDate.Value] = datePolicy });
                if (fullDayPricing is not null) fullDayPrice = fullDayPricing.TotalBeforeVoucher;
            }
            var publicPrices = rates.Where(r => r.Price > 0).Select(r => r.Price).ToList();
            roomDtos.Add(new PublicRoomDto(room.Id, room.Code, room.Name, room.Capacity, RoomFeatureRules.HasBathtub(property.Code, room.Code, room.AmenityNames),
                publicPrices.Count == 0 ? 0 : publicPrices.Min(), room.FullDayPricingEnabled, fullDayPrice, rates, room.IsBookingLocked));
        }
        return new PublicCatalogDto(property.Id, property.Name, property.TimeZoneId, roomDtos);
    }

    public async Task<PublicRoomDto?> GetRoomAsync(string code, CancellationToken cancellationToken = default) =>
        (await GetCatalogAsync(null, null, cancellationToken))?.Rooms.SingleOrDefault(x => string.Equals(x.Code, code, StringComparison.OrdinalIgnoreCase));

    public async Task<PublicRoomDto?> GetRoomAsync(string? siteSlug, string code, CancellationToken cancellationToken = default) =>
        (await GetCatalogAsync(siteSlug, null, cancellationToken))?.Rooms.SingleOrDefault(x => string.Equals(x.Code, code, StringComparison.OrdinalIgnoreCase));

    public Task<PublicAvailabilityDto?> GetAvailabilityAsync(DateOnly date, CancellationToken cancellationToken = default) =>
        GetAvailabilityAsync(null, date, cancellationToken);

    public async Task<PublicAvailabilityDto?> GetAvailabilityAsync(string? siteSlug, DateOnly date, CancellationToken cancellationToken = default)
    {
        var catalog = await GetCatalogAsync(siteSlug, date, cancellationToken);
        return catalog is null ? null : new(date.ToString("yyyy-MM-dd"), catalog.Rooms);
    }

    public Task<(PublicStayAvailabilityDto? Availability, PublicBookingError? Error)> GetStayAvailabilityAsync(DateOnly checkInDate, DateOnly checkOutDate, CancellationToken cancellationToken = default) =>
        GetStayAvailabilityAsync(null, checkInDate, checkOutDate, cancellationToken);

    public async Task<(PublicStayAvailabilityDto? Availability, PublicBookingError? Error)> GetStayAvailabilityAsync(string? siteSlug, DateOnly checkInDate, DateOnly checkOutDate, CancellationToken cancellationToken = default)
    {
        var property = await publicPropertyResolver.ResolveAsync(siteSlug, cancellationToken);
        if (property is null) return (null, new("property_not_found", "Cơ sở hiện không khả dụng."));
        var validation = ValidateStayDates(checkInDate, checkOutDate, property.TimeZoneId); if (validation is not null) return (null, validation);
        var nights = checkOutDate.DayNumber - checkInDate.DayNumber; var timeZone = TimeZoneInfo.FindSystemTimeZoneById(property.TimeZoneId);
        var rates = await db.RoomRates.AsNoTracking().Where(r => r.Room.PropertyId == property.Id && r.Room.IsActive && r.Room.IsPublished && r.IsActive && r.Type == RoomRateType.Nightly && r.Price > 0)
            .OrderBy(r => r.Room.SortOrder).ThenBy(r => r.SortOrder).Select(r => new { r.Id, r.Name, r.StartTime, r.EndTime, r.Price, RoomId = r.Room.Id, RoomCode = r.Room.Code, RoomAmenityNames = r.Room.Amenities.Where(a => a.Amenity.IsActive).Select(a => a.Amenity.Name).ToList(), RoomName = r.Room.Name, r.Room.Capacity, r.Room.IsBookingLocked }).ToListAsync(cancellationToken);
        var roomRates = rates.GroupBy(r => r.RoomId).Select(g => g.First()).ToList();
        var candidates = roomRates.Select(rate =>
        {
            var (checkInUtc, checkOutUtc) = ToUtcStayRange(checkInDate, checkOutDate, rate.StartTime, rate.EndTime, timeZone);
            return new { Rate = rate, CheckInUtc = checkInUtc, CheckOutUtc = checkOutUtc };
        }).ToList();

        List<BookingConflictWindow> lockedBookings = [];
        if (candidates.Count > 0)
        {
            var roomIds = candidates.Select(x => x.Rate.RoomId).Distinct().ToArray();
            var windowStartUtc = candidates.Min(x => x.CheckInUtc);
            var windowEndUtc = candidates.Max(x => x.CheckOutUtc);
            lockedBookings = await db.Bookings.AsNoTracking()
                .Where(x => x.PropertyId == property.Id && roomIds.Contains(x.RoomId) && LockingStatuses.Contains(x.Status) &&
                            x.CheckInUtc < windowEndUtc && windowStartUtc < x.CheckOutUtc)
                .Select(x => new BookingConflictWindow(x.RoomId, x.CheckInUtc, x.CheckOutUtc))
                .ToListAsync(cancellationToken);
            lockedBookings.AddRange(await db.RoomBookingBlocks.AsNoTracking()
                .Where(x => x.PropertyId == property.Id && roomIds.Contains(x.RoomId) && x.CancelledAtUtc == null &&
                    x.StartUtc < windowEndUtc && windowStartUtc < x.EndUtc)
                .Select(x => new BookingConflictWindow(x.RoomId, x.StartUtc, x.EndUtc)).ToListAsync(cancellationToken));
        }

        var results = new List<PublicStayRoomDto>();
        foreach (var candidate in candidates)
        {
            var rate = candidate.Rate;
            var conflict = lockedBookings.Any(x =>
                x.RoomId == rate.RoomId && x.CheckInUtc < candidate.CheckOutUtc && candidate.CheckInUtc < x.CheckOutUtc);
            var dto = new PublicRateDto(rate.Id, rate.Name, rate.StartTime.ToString("HH:mm"), rate.EndTime.ToString("HH:mm"), RoomRateType.Nightly, false, rate.Price, !conflict);
            results.Add(new PublicStayRoomDto(rate.RoomId, rate.RoomCode, rate.RoomName, rate.Capacity, RoomFeatureRules.HasBathtub(property.Code, rate.RoomCode, rate.RoomAmenityNames), dto, nights, rate.Price * nights, !conflict && !rate.IsBookingLocked, rate.IsBookingLocked));
        }
        return (new PublicStayAvailabilityDto(checkInDate.ToString("yyyy-MM-dd"), checkOutDate.ToString("yyyy-MM-dd"), nights, results), null);
    }

    public Task<(PublicBookingResult? Result, PublicBookingError? Error)> CreateRequestAsync(PublicBookingRequest request, CancellationToken cancellationToken = default) =>
        CreateRequestAsync(null, request, null, cancellationToken);

    public Task<(PublicBookingResult? Result, PublicBookingError? Error)> CreateRequestAsync(PublicBookingRequest request, string? idempotencyKey, CancellationToken cancellationToken = default) =>
        CreateRequestAsync(null, request, idempotencyKey, cancellationToken);

    public Task<(PublicBookingResult? Result, PublicBookingError? Error)> CreateRequestAsync(string? siteSlug, PublicBookingRequest request, CancellationToken cancellationToken = default) =>
        CreateRequestAsync(siteSlug, request, null, cancellationToken);

    public async Task<(PublicBookingResult? Result, PublicBookingError? Error)> CreateRequestAsync(string? siteSlug, PublicBookingRequest request, string? idempotencyKey, CancellationToken cancellationToken = default)
        => await CreateRequestAsync(siteSlug, request, idempotencyKey, null, cancellationToken);

    public async Task<(PublicBookingResult? Result, PublicBookingError? Error)> CreateRequestAsync(
        string? siteSlug,
        PublicBookingRequest request,
        string? idempotencyKey,
        BookingPolicyDto? bookingPolicy,
        CancellationToken cancellationToken = default)
    {
        if (!string.IsNullOrWhiteSpace(request.Website)) return (null, new("spam", "Không thể gửi yêu cầu."));
        var key = NormalizeIdempotencyKey(idempotencyKey);
        if (idempotencyKey is not null && key is null) return (null, new("validation", "Idempotency-Key không hợp lệ."));
        return request.Type == BookingType.MultiDay
            ? await CreateMultiDayRequestAsync(siteSlug, request, key, cancellationToken)
            : await CreateTimeSlotRequestAsync(siteSlug, request, key, bookingPolicy, cancellationToken);
    }

    private async Task<(PublicBookingResult?, PublicBookingError?)> CreateTimeSlotRequestAsync(string? siteSlug, PublicBookingRequest request, string? idempotencyKey, BookingPolicyDto? policy, CancellationToken ct)
    {
        var context = await GetRequestContextAsync(siteSlug, request.CustomerName, request.CustomerPhone, ct); if (context.Error is not null) return (null, context.Error);
        if (idempotencyKey is not null && await FindIdempotentResultAsync(context.PropertyId, idempotencyKey, ct) is { } replay) return (replay, null);
        var selected = request.Slots.Count > 0
            ? request.Slots
            : [new PublicBookingSlotRequest(request.StayDate, request.RateId)];
        if (selected.Count > 60) return (null, new("validation", "Số khung giờ được chọn quá lớn."));

        var room = await db.Rooms.AsNoTracking()
            .Where(x => x.Id == request.RoomId && x.PropertyId == context.PropertyId && x.IsActive && x.IsPublished)
            .Select(x => new
            {
                x.Id, x.Name, x.IsBookingLocked, x.FullDayPricingEnabled, x.FullDayPrice, x.UseWeekdayFullDayPriceOnWeekend, x.WeekendFullDayPrice,
                Rates = x.Rates.Where(r => r.IsActive && r.Type != RoomRateType.Nightly)
                    .OrderBy(r => r.SortOrder).ThenBy(r => r.StartTime).ThenBy(r => r.Name)
                    .Select(r => new { r.Id, r.Name, r.StartTime, r.EndTime, r.Type, r.IsOvernight, r.Price, r.UseWeekdayPriceOnWeekend, r.WeekendPrice }).ToList()
            }).SingleOrDefaultAsync(ct);
        if (room is null || room.Rates.Count == 0) return (null, new("rate_not_found", "Khung giờ hoặc phòng không còn khả dụng."));

        if (room.IsBookingLocked) return (null, new(RoomBookingGuard.ErrorCode, RoomBookingGuard.ErrorMessage));

        var rateIndexes = room.Rates.Select((rate, index) => (rate.Id, index)).ToDictionary(x => x.Id, x => x.index);
        var resolved = new List<ResolvedPublicSlot>(selected.Count);
        foreach (var slot in selected)
        {
            if (!DateOnly.TryParseExact(slot.StayDate, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var date))
                return (null, new("validation", "Ngày đặt phòng không hợp lệ."));
            if (ValidateDateWindow(date, context.TodayLocal) is { } dateError) return (null, dateError);
            if (!rateIndexes.TryGetValue(slot.RateId, out var rateIndex))
                return (null, new("rate_not_found", "Một khung giờ đã ngừng áp dụng."));
            var rate = room.Rates[rateIndex];
            var (startUtc, endUtc) = ToUtcTimeSlotRange(date, rate.StartTime, rate.EndTime, rate.Type == RoomRateType.Overnight || rate.IsOvernight, context.TimeZone);
            var nowUtc = DateTime.UtcNow;
            if (PublicCalendarDay.IsClosed(date, endUtc, context.TodayLocal, DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(nowUtc, context.TimeZone)), nowUtc))
                return (null, new("slot_ended", "Khung giờ này đã qua. Vui lòng chọn khung khác."));
            resolved.Add(new ResolvedPublicSlot(date, rateIndex, rate.Id, rate.Name, rate.Price, startUtc, endUtc));
        }

        if (resolved.Select(x => (x.ServiceDate, x.RateId)).Distinct().Count() != resolved.Count)
            return (null, new("validation", "Danh sách khung giờ bị trùng."));
        var submittedOrder = resolved.Select(x => (x.ServiceDate, x.RateId)).ToList();
        resolved = resolved.OrderBy(x => x.ServiceDate).ThenBy(x => x.RateIndex).ToList();
        if (!submittedOrder.SequenceEqual(resolved.Select(x => (x.ServiceDate, x.RateId))))
            return (null, new("slots_not_consecutive", "Các khung giờ chỉ được chọn theo thứ tự về phía sau."));
        var maxDays = policy?.PublicMaxConsecutiveSlotDays ?? 3;
        var selectionError = PublicSlotSelectionRules.ValidateConsecutive(
            resolved.Select(x => (x.ServiceDate, x.RateIndex)).ToList(), room.Rates.Count, maxDays);
        if (selectionError is not null) return (null, selectionError);

        if (pricingService is not null)
        {
            var pricingInputs = resolved.Select(x =>
            {
                var rate = room.Rates[x.RateIndex];
                return new PricingSelectionInput(x.ServiceDate, x.RateIndex, x.RateId, x.RateName,
                    rate.Price, rate.UseWeekdayPriceOnWeekend, rate.WeekendPrice);
            }).ToList();
            var (pricing, pricingError) = await pricingService.CalculateAsync(
                context.PropertyId, pricingInputs, room.Rates.Count, room.FullDayPricingEnabled, room.FullDayPrice,
                room.UseWeekdayFullDayPriceOnWeekend, room.WeekendFullDayPrice, ct);
            if (pricingError is not null) return (null, new(pricingError.Code, pricingError.Message));
            for (var index = 0; index < resolved.Count; index++)
            {
                var segment = pricing!.Segments[index];
                resolved[index].ListPrice = segment.ListPrice;
                resolved[index].AppliedAmount = segment.AppliedAmount;
                resolved[index].SpecialSurchargeAmount = segment.SpecialSurchargeAmount;
                resolved[index].ComboDiscountPercent = segment.ComboDiscountPercent;
                resolved[index].ComboDiscountAmount = segment.ComboDiscountAmount;
                resolved[index].DayProfile = segment.DayProfile;
                resolved[index].SpecialPricingDayId = segment.SpecialPricingDayId;
                resolved[index].SpecialDayName = segment.SpecialDayName;
                resolved[index].SpecialSurchargePercent = segment.SpecialSurchargePercent;
                resolved[index].PricingRule = segment.PricingRule;
            }
        }
        else
        {
            ApplyPricing(resolved, room.Rates.Count, room.FullDayPricingEnabled, room.FullDayPrice, policy?.MultiSlotDiscountTiers ?? []);
        }
        var nominalCheckInUtc = resolved[0].CheckInUtc;
        var nominalCheckOutUtc = resolved[^1].CheckOutUtc;
        var (bookableWindow, windowError) = await ResolveBookableWindowAsync(
            context.PropertyId, room.Id, nominalCheckInUtc, nominalCheckOutUtc, resolved, ct);
        if (windowError is not null) return (null, windowError);
        var checkInUtc = bookableWindow!.StartUtc;
        var checkOutUtc = bookableWindow.EndUtc;
        StayExtension? stayExtension = null;
        if (request.RequestedCheckInUtc.HasValue || request.RequestedCheckOutUtc.HasValue)
        {
            var timedRates = room.Rates.Select(r => (r.StartTime, r.EndTime, Overnight: r.Type == RoomRateType.Overnight || r.IsOvernight)).ToList();
            var (extension, extensionError) = await ResolveStayExtensionAsync(
                context.PropertyId, room.Id, timedRates, resolved[0], resolved[^1], bookableWindow,
                request.RequestedCheckInUtc, request.RequestedCheckOutUtc, context.TimeZone, ct);
            if (extensionError is not null) return (null, extensionError);
            if (extension is not null)
            {
                stayExtension = extension;
                checkInUtc = extension.CheckInUtc;
                checkOutUtc = extension.CheckOutUtc;
            }
        }
        if (await bookingService.HasConflictAsync(context.PropertyId, room.Id, checkInUtc, checkOutUtc, null, ct)) return (null, new("booking_conflict", "Phòng vừa được giữ hoặc xác nhận trong khoảng thời gian này. Vui lòng chọn lại."));
        var amount = resolved.Sum(x => x.AppliedAmount);
        var specialSurchargeAmount = resolved.Sum(x => x.SpecialSurchargeAmount);
        var rateLabel = resolved.Count == 1 ? resolved[0].RateName : $"{resolved.Count} khung liên tiếp";
        var segments = resolved
            .Select((x, index) => new
            {
                Slot = x,
                Start = index == 0 && stayExtension is not null ? checkInUtc : x.CheckInUtc < checkInUtc ? checkInUtc : x.CheckInUtc,
                End = index == resolved.Count - 1 && stayExtension is not null ? checkOutUtc : x.CheckOutUtc > checkOutUtc ? checkOutUtc : x.CheckOutUtc
            })
            .Where(x => x.End > x.Start)
            .Select((x, index) => new CreateBookingRateSegmentRequest(
                x.Slot.RateId, x.Slot.ServiceDate, x.Start, x.End, index, x.Slot.RateName, x.Slot.ListPrice, x.Slot.AppliedAmount, x.Slot.PricingRule,
                x.Slot.SpecialSurchargeAmount, x.Slot.ComboDiscountPercent, x.Slot.ComboDiscountAmount, x.Slot.DayProfile, x.Slot.SpecialPricingDayId,
                x.Slot.SpecialDayName, x.Slot.SpecialSurchargePercent)).ToList();
        var adjustmentNote = stayExtension is not null ? stayExtension.Note
            : checkInUtc != nominalCheckInUtc || checkOutUtc != nominalCheckOutUtc
            ? BuildScheduleAdjustmentNote(bookableWindow, context.TimeZone)
            : null;
        var bookingNote = string.Join(Environment.NewLine, new[] { Clean(request.Note), adjustmentNote }.Where(x => !string.IsNullOrWhiteSpace(x)));
        var (booking, error) = await bookingService.CreateAsync(context.PropertyId, new CreateBookingRequest { RoomId = room.Id, CustomerName = context.Name, CustomerPhone = context.Phone, Type = BookingType.TimeSlot, RoomRateId = resolved.Count == 1 ? resolved[0].RateId : null, RateName = rateLabel, UnitPrice = resolved.Count == 1 ? resolved[0].ListPrice : null, CheckIn = new DateTimeOffset(checkInUtc, TimeSpan.Zero), CheckOut = new DateTimeOffset(checkOutUtc, TimeSpan.Zero), Status = BookingStatus.Held, RoomAmount = amount, SpecialSurchargeAmount = specialSurchargeAmount, ExtraAmount = stayExtension?.Fee ?? 0, Source = "Website", PublicRequestKey = idempotencyKey, Note = bookingNote, RateSegments = segments }, null, ct);
        if (booking is null && error?.Code == "public_request_retry" && idempotencyKey is not null && db.Database.CurrentTransaction is null)
        {
            db.ChangeTracker.Clear();
            if (await FindIdempotentResultAsync(context.PropertyId, idempotencyKey, ct) is { } idempotentReplay1) return (idempotentReplay1, null);
        }
        if (booking is null) return (null, new(error?.Code ?? "booking_failed", error?.Message ?? "Không thể tạo yêu cầu đặt phòng."));
        return (new PublicBookingResult(booking.Id, booking.Code, booking.Type, room.Name, rateLabel, null, booking.CheckInUtc, booking.CheckOutUtc, booking.TotalAmount,
            StayExtensionFee: stayExtension?.Fee ?? 0, StayExtensionNote: stayExtension?.Note), null);
    }

    private sealed record StayExtension(DateTime CheckInUtc, DateTime CheckOutUtc, decimal Fee, string Note);

    /// <summary>
    /// Validates an early check-in / late checkout chosen on the web calendar against the same rule the
    /// calendar uses (StayExtensionPolicy) and prices the extra time. Returns null when the guest kept the slot times.
    /// </summary>
    private async Task<(StayExtension? Extension, PublicBookingError? Error)> ResolveStayExtensionAsync(
        Guid propertyId,
        Guid roomId,
        IReadOnlyList<(TimeOnly StartTime, TimeOnly EndTime, bool Overnight)> rates,
        ResolvedPublicSlot first,
        ResolvedPublicSlot last,
        AvailabilityRangeDto bookableWindow,
        DateTime? requestedCheckIn,
        DateTime? requestedCheckOut,
        TimeZoneInfo timeZone,
        CancellationToken ct)
    {
        static DateTime? AsUtc(DateTime? value) => value switch
        {
            null => null,
            { Kind: DateTimeKind.Utc } utc => utc,
            { Kind: DateTimeKind.Local } local => local.ToUniversalTime(),
            { } other => DateTime.SpecifyKind(other, DateTimeKind.Utc)
        };
        var nominalIn = first.CheckInUtc;
        var nominalOut = last.CheckOutUtc;
        var checkIn = AsUtc(requestedCheckIn) ?? nominalIn;
        var checkOut = AsUtc(requestedCheckOut) ?? nominalOut;
        if (checkIn == nominalIn && checkOut == nominalOut) return (null, null);

        var invalid = new PublicBookingError("stay_extension_invalid", "Giờ nhận hoặc trả phòng không hợp lệ. Vui lòng đóng cửa sổ và chọn lại.");
        var unavailable = new PublicBookingError("stay_extension_unavailable", "Giờ nhận sớm hoặc trả muộn bạn chọn vừa hết chỗ. Vui lòng đóng cửa sổ và chọn lại.");
        if (checkIn.Ticks % TimeSpan.TicksPerMinute != 0 || checkOut.Ticks % TimeSpan.TicksPerMinute != 0) return (null, invalid);
        if (checkIn > nominalIn || checkOut <= checkIn) return (null, invalid);
        if (checkOut < nominalOut && (checkIn == nominalIn || checkOut - checkIn < nominalOut - nominalIn))
            return (null, new("stay_extension_invalid", "Trả phòng sớm chỉ áp dụng khi nhận sớm và vẫn ở đủ thời lượng của khung."));
        // The selected slots themselves must still be free from start to end.
        if (bookableWindow.StartUtc != nominalIn || bookableWindow.EndUtc != nominalOut) return (null, unavailable);

        var settings = storagePaths is null
            ? StayExtensionSettings.Defaults
            : await new StayExtensionSettingsStore(storagePaths).GetAsync(propertyId, ct);
        var price = settings.PriceFor(roomId);
        if (price is null) return (null, unavailable);
        if (checkIn < nominalIn && !settings.EarlyCheckInEnabled) return (null, unavailable);
        if (checkOut > nominalOut && !settings.LateCheckOutEnabled) return (null, unavailable);

        AvailabilityRangeDto? Neighbour(DateOnly date, DateTime anchorUtc, bool before)
        {
            var windows = rates
                .Select(r => ToUtcTimeSlotRange(date, r.StartTime, r.EndTime, r.Overnight, timeZone))
                .OrderBy(x => x.CheckInUtc)
                .ToList();
            var index = windows.FindIndex(x => before ? x.CheckInUtc == anchorUtc : x.CheckOutUtc == anchorUtc);
            var neighbour = before ? index - 1 : index + 1;
            return index < 0 || neighbour < 0 || neighbour >= windows.Count
                ? null
                : new AvailabilityRangeDto(windows[neighbour].CheckInUtc, windows[neighbour].CheckOutUtc);
        }
        var previousSlot = checkIn < nominalIn ? Neighbour(first.ServiceDate, nominalIn, true) : null;
        var nextSlot = checkOut > nominalOut ? Neighbour(last.ServiceDate, nominalOut, false) : null;
        var from = (previousSlot?.StartUtc ?? checkIn).AddMinutes(-TurnoverMinutes);
        var to = (nextSlot?.EndUtc ?? checkOut).AddMinutes(TurnoverMinutes);
        var occupancy = await db.Bookings.AsNoTracking()
            .Where(x => x.PropertyId == propertyId && x.RoomId == roomId && LockingStatuses.Contains(x.Status) &&
                        x.CheckInUtc < to.AddMinutes(TurnoverMinutes) && from.AddMinutes(-TurnoverMinutes) < x.CheckOutUtc)
            .Select(x => new AvailabilityOccupancyInput(
                x.Id, x.Status, x.CheckInUtc.AddMinutes(-TurnoverMinutes), x.CheckOutUtc.AddMinutes(TurnoverMinutes)))
            .ToListAsync(ct);
        occupancy.AddRange(await db.RoomBookingBlocks.AsNoTracking()
            .Where(x => x.PropertyId == propertyId && x.RoomId == roomId && x.CancelledAtUtc == null && x.StartUtc < to && from < x.EndUtc)
            .Select(x => new AvailabilityOccupancyInput(x.Id, BookingStatus.Confirmed, x.StartUtc, x.EndUtc))
            .ToListAsync(ct));
        var minimum = await db.Properties.AsNoTracking().Where(x => x.Id == propertyId)
            .Select(x => x.PublicMinimumRemainingMinutes).SingleAsync(ct);
        var overlapLock = await GetSlotOverlapLockAsync(propertyId, ct);

        if (checkIn < nominalIn)
        {
            // Allow a request made a few minutes before the calendar refreshed: compare with "now" minus a grace period.
            var earliest = StayExtensionPolicy.EarliestCheckIn(nominalIn, previousSlot, occupancy, minimum, DateTime.UtcNow.AddMinutes(-StayExtensionPolicy.RoundMinutes), overlapLock);
            if (earliest is null || checkIn < earliest) return (null, unavailable);
        }
        if (checkOut > nominalOut)
        {
            var latest = StayExtensionPolicy.LatestCheckOut(nominalOut, nextSlot, occupancy, minimum, overlapLock);
            if (latest is null || checkOut > latest) return (null, unavailable);
        }
        var whole = AvailabilityIntervalProjector.Project(checkIn, checkOut, occupancy);
        if (whole.Occupied.Count > 0) return (null, unavailable);

        var fee = StayExtensionPolicy.Fee(checkIn, checkOut, nominalOut - nominalIn, price.Value);
        return (new StayExtension(checkIn, checkOut, fee,
            StayExtensionPolicy.Describe(checkIn, checkOut, nominalIn, nominalOut, fee, timeZone)), null);
    }

    private async Task<(AvailabilityRangeDto? Window, PublicBookingError? Error)> ResolveBookableWindowAsync(
        Guid propertyId,
        Guid roomId,
        DateTime nominalStartUtc,
        DateTime nominalEndUtc,
        IReadOnlyList<ResolvedPublicSlot> selectedSlots,
        CancellationToken cancellationToken)
    {
        var bookings = await db.Bookings.AsNoTracking()
            .Where(x => x.PropertyId == propertyId && x.RoomId == roomId && LockingStatuses.Contains(x.Status) &&
                        x.CheckInUtc < nominalEndUtc.AddMinutes(TurnoverMinutes) &&
                        nominalStartUtc.AddMinutes(-TurnoverMinutes) < x.CheckOutUtc)
            .Select(x => new AvailabilityOccupancyInput(
                x.Id, x.Status, x.CheckInUtc.AddMinutes(-TurnoverMinutes), x.CheckOutUtc.AddMinutes(TurnoverMinutes)))
            .ToListAsync(cancellationToken);
        var blocks = await db.RoomBookingBlocks.AsNoTracking().Where(x => x.PropertyId == propertyId && x.RoomId == roomId &&
            x.CancelledAtUtc == null && x.StartUtc < nominalEndUtc && nominalStartUtc < x.EndUtc)
            .Select(x => new AvailabilityOccupancyInput(x.Id, BookingStatus.Confirmed, x.StartUtc, x.EndUtc))
            .ToListAsync(cancellationToken);
        bookings.AddRange(blocks);
        var minimum = await db.Properties.AsNoTracking().Where(x => x.Id == propertyId)
            .Select(x => x.PublicMinimumRemainingMinutes).SingleAsync(cancellationToken);
        var overlapLock = await GetSlotOverlapLockAsync(propertyId, cancellationToken);
        foreach (var slot in selectedSlots)
        {
            var part = AvailabilityIntervalProjector.Project(slot.CheckInUtc, slot.CheckOutUtc, bookings);
            if (part.Free.Count == 1 && PublicRemainingTimePolicy.IsLockedByOverlap(slot.CheckInUtc, slot.CheckOutUtc, part.Free[0], overlapLock))
                return (null, new PublicBookingError("slot_overlap_locked", $"Khung {slot.RateName} đã bị lượt khách trước lấn sang nên không nhận đặt online. Vui lòng chọn khung khác hoặc liên hệ Home."));
            if (part.Free.Count == 1 && PublicRemainingTimePolicy.IsTooShort(slot.CheckInUtc, slot.CheckOutUtc, part.Free[0], minimum))
                return (null, new PublicBookingError("remaining_time_too_short", $"Khung {slot.RateName} còn tối đa {minimum} phút sau khi dành thời gian dọn phòng, không đủ để đặt online. Vui lòng chọn khung khác hoặc liên hệ Home."));
        }
        var projection = AvailabilityIntervalProjector.Project(nominalStartUtc, nominalEndUtc, bookings);
        if (projection.Free.Count != 1)
            return blocks.Count > 0
                ? (null, new PublicBookingError(RoomBookingGuard.ErrorCode, "Khung giờ giao với lịch khóa phòng và không còn một khoảng sử dụng liên tục. Vui lòng chọn khung khác."))
                : (null, new PublicBookingError("booking_conflict", "Khung giờ này không còn một khoảng sử dụng liên tục sau khi dành thời gian dọn phòng. Vui lòng chọn khung khác."));
        var window = projection.Free[0];
        if (window.EndUtc <= window.StartUtc)
            return (null, new PublicBookingError("booking_conflict", "Khung giờ này không còn đủ thời gian sử dụng."));
        return (window, null);
    }

    private static string? BuildScheduleAdjustmentNote(AvailabilityRangeDto window, TimeZoneInfo timeZone)
    {
        var checkIn = TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(window.StartUtc, DateTimeKind.Utc), timeZone);
        var checkOut = TimeZoneInfo.ConvertTimeFromUtc(DateTime.SpecifyKind(window.EndUtc, DateTimeKind.Utc), timeZone);
        return $"Điều chỉnh theo lịch khóa phòng hoặc thời gian dọn phòng {TurnoverMinutes} phút: nhận {checkIn:dd/MM/yyyy HH:mm}, trả {checkOut:dd/MM/yyyy HH:mm}.";
    }

    private async Task<(PublicBookingResult?, PublicBookingError?)> CreateMultiDayRequestAsync(string? siteSlug, PublicBookingRequest request, string? idempotencyKey, CancellationToken ct)
    {
        if (!DateOnly.TryParseExact(request.CheckInDate, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var checkInDate) || !DateOnly.TryParseExact(request.CheckOutDate, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var checkOutDate)) return (null, new("validation", "Ngày nhận hoặc ngày trả không hợp lệ."));
        var context = await GetRequestContextAsync(siteSlug, request.CustomerName, request.CustomerPhone, ct); if (context.Error is not null) return (null, context.Error);
        if (idempotencyKey is not null && await FindIdempotentResultAsync(context.PropertyId, idempotencyKey, ct) is { } replay) return (replay, null);
        var dateError = ValidateStayDates(checkInDate, checkOutDate, context.TimeZone.Id); if (dateError is not null) return (null, dateError);
        var rate = await db.RoomRates.AsNoTracking().Where(x => x.Id == request.RateId && x.RoomId == request.RoomId && x.IsActive && x.Type == RoomRateType.Nightly && x.Price > 0 && x.Room.IsActive && x.Room.IsPublished && x.Room.PropertyId == context.PropertyId)
            .Select(x => new { x.Id, x.Name, x.StartTime, x.EndTime, x.Price, RoomId = x.Room.Id, RoomName = x.Room.Name, x.Room.IsBookingLocked }).SingleOrDefaultAsync(ct);
        if (rate is null) return (null, new("rate_not_found", "Phòng chưa có giá lưu trú theo đêm hoặc giá đã ngừng áp dụng."));
        var nights = checkOutDate.DayNumber - checkInDate.DayNumber;
        if (rate.IsBookingLocked) return (null, new(RoomBookingGuard.ErrorCode, RoomBookingGuard.ErrorMessage));
        var (checkInUtc, checkOutUtc) = ToUtcStayRange(checkInDate, checkOutDate, rate.StartTime, rate.EndTime, context.TimeZone);
        if (await bookingService.HasConflictAsync(context.PropertyId, rate.RoomId, checkInUtc, checkOutUtc, null, ct)) return (null, new("booking_conflict", "Phòng đã có lượt đặt giao với khoảng lưu trú này. Vui lòng chọn ngày hoặc phòng khác."));
        var amount = rate.Price * nights;
        var (booking, error) = await bookingService.CreateAsync(context.PropertyId, new CreateBookingRequest { RoomId = rate.RoomId, CustomerName = context.Name, CustomerPhone = context.Phone, Type = BookingType.MultiDay, RoomRateId = rate.Id, RateName = rate.Name, UnitPrice = rate.Price, NightCount = nights, CheckIn = new DateTimeOffset(checkInUtc, TimeSpan.Zero), CheckOut = new DateTimeOffset(checkOutUtc, TimeSpan.Zero), Status = BookingStatus.Held, RoomAmount = amount, Source = "Website", PublicRequestKey = idempotencyKey, Note = Clean(request.Note) }, null, ct);
        if (booking is null && error?.Code == "public_request_retry" && idempotencyKey is not null && db.Database.CurrentTransaction is null)
        {
            db.ChangeTracker.Clear();
            if (await FindIdempotentResultAsync(context.PropertyId, idempotencyKey, ct) is { } idempotentReplay2) return (idempotentReplay2, null);
        }
        if (booking is null) return (null, new(error?.Code ?? "booking_failed", error?.Message ?? "Không thể tạo yêu cầu lưu trú."));
        return (new PublicBookingResult(booking.Id, booking.Code, booking.Type, rate.RoomName, rate.Name, nights, booking.CheckInUtc, booking.CheckOutUtc, booking.TotalAmount), null);
    }

    private async Task<PublicBookingResult?> FindIdempotentResultAsync(Guid propertyId, string key, CancellationToken ct)
    {
        return await db.Bookings.AsNoTracking()
            .Where(x => x.PropertyId == propertyId && x.PublicRequestKey == key && x.Source == "Website")
            .Select(x => new PublicBookingResult(
                x.Id, x.Code, x.Type, x.Room.Name, x.RateName ?? string.Empty, x.NightCount,
                x.CheckInUtc, x.CheckOutUtc, x.RoomAmount + x.SpecialSurchargeAmount + x.ExtraAmount - x.DiscountAmount))
            .SingleOrDefaultAsync(ct) is { } replay
            ? replay with { IsReplay = true }
            : null;
    }

    private static string? NormalizeIdempotencyKey(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        var key = value.Trim();
        if (key.Length > 100 || key.Any(ch => !(char.IsLetterOrDigit(ch) || ch is '-' or '_' or '.' or ':'))) return null;
        return key;
    }

    private static void ApplyPricing(
        IReadOnlyList<ResolvedPublicSlot> slots,
        int ratesPerDay,
        bool fullDayPricingEnabled,
        decimal? fullDayPrice,
        IReadOnlyList<MultiSlotDiscountTierDto> tiers)
    {
        var calculated = PublicSlotPricingCalculator.Calculate(
            slots.Select(x => new PublicSlotPricingItem(x.ServiceDate, x.RateIndex, x.ListPrice)).ToList(),
            ratesPerDay, fullDayPricingEnabled, fullDayPrice, tiers);
        for (var index = 0; index < slots.Count; index++)
        {
            slots[index].AppliedAmount = calculated[index].AppliedAmount;
            slots[index].PricingRule = calculated[index].PricingRule;
        }
    }

    private async Task<(Guid PropertyId, TimeZoneInfo TimeZone, DateOnly TodayLocal, string Name, string Phone, PublicBookingError? Error)> GetRequestContextAsync(string? siteSlug, string rawName, string rawPhone, CancellationToken ct)
    {
        var property = await publicPropertyResolver.ResolveAsync(siteSlug, ct);
        if (property is null) return (Guid.Empty, TimeZoneInfo.Utc, default, "", "", new("property_not_found", "Cơ sở hiện không khả dụng."));
        var timeZone = TimeZoneInfo.FindSystemTimeZoneById(property.TimeZoneId);
        // Slot bookings may still target yesterday until the branch's rollover time (default 02:00).
        var rolloverMinutes = await db.Properties.AsNoTracking().Where(x => x.Id == property.Id)
            .Select(x => x.PublicCalendarDayRolloverMinutes).SingleOrDefaultAsync(ct);
        var today = PublicCalendarDay.Today(timeZone, rolloverMinutes, DateTime.UtcNow);
        var name = rawName.Trim(); var phone = rawPhone.Trim();
        if (name.Length is < 2 or > 200) return (property.Id, timeZone, today, name, phone, new("customer_name_invalid", "Vui lòng nhập họ tên từ 2 đến 200 ký tự."));
        if (CustomerService.NormalizePhone(phone).Length is < 8 or > 20) return (property.Id, timeZone, today, name, phone, new("customer_phone_invalid", "Vui lòng kiểm tra số điện thoại: cần từ 8 đến 20 chữ số."));
        return (property.Id, timeZone, today, name, phone, null);
    }

    private static PublicBookingError? ValidateDateWindow(DateOnly date, DateOnly today) => date < today || date > today.AddYears(1) ? new("validation", "Chỉ có thể gửi yêu cầu cho ngày hôm nay đến 12 tháng tới.") : null;
    private static PublicBookingError? ValidateStayDates(DateOnly arrival, DateOnly departure, string timeZoneId)
    {
        var tz = TimeZoneInfo.FindSystemTimeZoneById(timeZoneId); var today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow, tz));
        if (arrival < today || arrival > today.AddYears(1)) return new("validation", "Ngày nhận phòng phải từ hôm nay đến 12 tháng tới.");
        var nights = departure.DayNumber - arrival.DayNumber;
        if (nights is < 1 or > 30) return new("validation", "Thời gian lưu trú phải từ 1 đến 30 đêm.");
        return null;
    }

    private async Task<HashSet<(Guid RoomId, Guid RateId)>> GetUnavailableRateKeysAsync(Guid propertyId, string timeZoneId, DateOnly date, CancellationToken ct)
    {
        var timeZone = TimeZoneInfo.FindSystemTimeZoneById(timeZoneId); var windowStartLocal = DateTime.SpecifyKind(date.ToDateTime(TimeOnly.MinValue), DateTimeKind.Unspecified); var windowEndLocal = windowStartLocal.AddDays(2);
        var windowStartUtc = TimeZoneInfo.ConvertTimeToUtc(windowStartLocal, timeZone).AddMinutes(-TurnoverMinutes); var windowEndUtc = TimeZoneInfo.ConvertTimeToUtc(windowEndLocal, timeZone).AddMinutes(TurnoverMinutes);
        var locked = await db.Bookings.AsNoTracking().Where(x => x.PropertyId == propertyId && LockingStatuses.Contains(x.Status) && x.CheckInUtc < windowEndUtc && windowStartUtc < x.CheckOutUtc).Select(x => new { x.RoomId, x.CheckInUtc, x.CheckOutUtc }).ToListAsync(ct);
        var rates = await db.RoomRates.AsNoTracking().Where(x => x.Room.PropertyId == propertyId && x.Room.IsActive && x.Room.IsPublished && x.IsActive && x.Type != RoomRateType.Nightly).Select(x => new { x.Id, x.RoomId, x.StartTime, x.EndTime, x.Type }).ToListAsync(ct);
        var blocks = await db.RoomBookingBlocks.AsNoTracking().Where(x => x.PropertyId == propertyId && x.CancelledAtUtc == null &&
            x.StartUtc < windowEndUtc && windowStartUtc < x.EndUtc).ToListAsync(ct);
        var minimum = await db.Properties.AsNoTracking().Where(x => x.Id == propertyId).Select(x => x.PublicMinimumRemainingMinutes).SingleAsync(ct);
        var overlapLock = await GetSlotOverlapLockAsync(propertyId, ct);
        HashSet<(Guid RoomId, Guid RateId)> unavailable = [];
        foreach (var rate in rates)
        {
            var range = ToUtcTimeSlotRange(date, rate.StartTime, rate.EndTime, rate.Type == RoomRateType.Overnight, timeZone);
            var occupancy = locked.Where(x => x.RoomId == rate.RoomId).Select(x => new AvailabilityOccupancyInput(
                Guid.Empty, BookingStatus.Confirmed, x.CheckInUtc.AddMinutes(-TurnoverMinutes), x.CheckOutUtc.AddMinutes(TurnoverMinutes)))
                .Concat(blocks.Where(x => x.RoomId == rate.RoomId).Select(x => new AvailabilityOccupancyInput(
                    x.Id, BookingStatus.Confirmed, x.StartUtc, x.EndUtc)));
            var projection = AvailabilityIntervalProjector.Project(range.CheckInUtc, range.CheckOutUtc, occupancy);
            if (projection.Free.Count != 1 || PublicRemainingTimePolicy.IsTooShort(range.CheckInUtc, range.CheckOutUtc, projection.Free[0], minimum, overlapLock))
                unavailable.Add((rate.RoomId, rate.Id));
        }
        return unavailable;
    }

    private static (DateTime CheckInUtc, DateTime CheckOutUtc) ToUtcTimeSlotRange(DateOnly date, TimeOnly start, TimeOnly end, bool overnight, TimeZoneInfo tz)
    {
        var inLocal = DateTime.SpecifyKind(date.ToDateTime(start), DateTimeKind.Unspecified); var outDate = overnight || end <= start ? date.AddDays(1) : date; var outLocal = DateTime.SpecifyKind(outDate.ToDateTime(end), DateTimeKind.Unspecified);
        return (TimeZoneInfo.ConvertTimeToUtc(inLocal, tz), TimeZoneInfo.ConvertTimeToUtc(outLocal, tz));
    }
    private static (DateTime CheckInUtc, DateTime CheckOutUtc) ToUtcStayRange(DateOnly arrival, DateOnly departure, TimeOnly checkIn, TimeOnly checkOut, TimeZoneInfo tz)
    {
        var inLocal = DateTime.SpecifyKind(arrival.ToDateTime(checkIn), DateTimeKind.Unspecified); var outLocal = DateTime.SpecifyKind(departure.ToDateTime(checkOut), DateTimeKind.Unspecified);
        return (TimeZoneInfo.ConvertTimeToUtc(inLocal, tz), TimeZoneInfo.ConvertTimeToUtc(outLocal, tz));
    }
    private Task<SlotOverlapLockSettings> GetSlotOverlapLockAsync(Guid propertyId, CancellationToken ct) =>
        storagePaths is null
            ? Task.FromResult(SlotOverlapLockSettings.Defaults)
            : new SlotOverlapLockSettingsStore(storagePaths).GetAsync(propertyId, ct);
    private static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
