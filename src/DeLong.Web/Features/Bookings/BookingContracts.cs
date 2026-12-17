using DeLong.Web.Domain.Enums;

namespace DeLong.Web.Features.Bookings;

public sealed record BookingDto(
    Guid Id,
    Guid PropertyId,
    string Code,
    BookingType Type,
    Guid RoomId,
    string RoomCode,
    string RoomName,
    Guid CustomerId,
    string CustomerName,
    string CustomerPhone,
    string? CustomerNote,
    bool CustomerIsBlacklisted,
    string? CustomerBlacklistReason,
    bool CustomerIsBlocked,
    Guid? RoomRateId,
    string? RateName,
    decimal? UnitPrice,
    int? NightCount,
    DateTime CheckInUtc,
    DateTime CheckOutUtc,
    BookingStatus Status,
    decimal RoomAmount,
    decimal SpecialSurchargeAmount,
    decimal ExtraAmount,
    decimal DiscountAmount,
    decimal TotalAmount,
    decimal PaidAmount,
    decimal BalanceAmount,
    string? Source,
    string? Note,
    int RateSegmentCount,
    DateTime CreatedAtUtc,
    string? DisplayColor = null,
    bool? IsFlexibleTime = null,
    bool? IsMixedSlot = null,
    BookingCreationOrigin CreationOrigin = BookingCreationOrigin.Unknown);

public sealed class CreateBookingRequest
{
    // Settable so the endpoint can drop it for accounts that may not pick a manual colour (Staff).
    public string? DisplayColor { get; set; }
    public Guid RoomId { get; init; }
    public Guid? CustomerId { get; init; }
    public string CustomerName { get; init; } = string.Empty;
    public string CustomerPhone { get; init; } = string.Empty;
    public BookingType Type { get; init; } = BookingType.TimeSlot;
    public Guid? RoomRateId { get; init; }
    public string? RateName { get; init; }
    public decimal? UnitPrice { get; init; }
    public int? NightCount { get; init; }
    public DateTimeOffset CheckIn { get; init; }
    public DateTimeOffset CheckOut { get; init; }
    public BookingStatus Status { get; init; } = BookingStatus.Held;
    public decimal RoomAmount { get; init; }
    public decimal SpecialSurchargeAmount { get; init; }
    public decimal ExtraAmount { get; init; }
    public decimal DiscountAmount { get; init; }
    public string? Source { get; init; }
    public string? PublicRequestKey { get; init; }
    public string? Note { get; init; }
    public IReadOnlyList<CreateBookingRateSegmentRequest> RateSegments { get; init; } = [];
}

public sealed record CreateBookingRateSegmentRequest(
    Guid RoomRateId,
    DateOnly ServiceDate,
    DateTime CheckInUtc,
    DateTime CheckOutUtc,
    int SortOrder,
    string RateName,
    decimal ListPrice,
    decimal AppliedAmount,
    string PricingRule,
    decimal SpecialSurchargeAmount = 0,
    decimal ComboDiscountPercent = 0,
    decimal ComboDiscountAmount = 0,
    PricingDayProfile DayProfile = PricingDayProfile.Weekday,
    Guid? SpecialPricingDayId = null,
    string? SpecialDayName = null,
    decimal SpecialSurchargePercent = 0);

public sealed class UpdateBookingRequest
{
    public bool UpdateDisplayColor { get; set; }
    public string? DisplayColor { get; set; }
    public Guid RoomId { get; init; }
    public Guid CustomerId { get; init; }
    public string CustomerName { get; init; } = string.Empty;
    public string CustomerPhone { get; init; } = string.Empty;
    public BookingType Type { get; init; } = BookingType.TimeSlot;
    public Guid? RoomRateId { get; init; }
    public string? RateName { get; init; }
    public decimal? UnitPrice { get; init; }
    public int? NightCount { get; init; }
    public DateTimeOffset CheckIn { get; init; }
    public DateTimeOffset CheckOut { get; init; }
    public decimal RoomAmount { get; init; }
    public decimal? SpecialSurchargeAmount { get; init; }
    public decimal ExtraAmount { get; init; }
    public decimal DiscountAmount { get; init; }
    public string? Source { get; init; }
    public string? Note { get; init; }
}

public sealed record ChangeBookingStatusRequest(BookingStatus Status, string? Reason = null, Cancellations.CancelRefundOption? Refund = null);
public sealed record BookingOperationError(string Code, string Message);
