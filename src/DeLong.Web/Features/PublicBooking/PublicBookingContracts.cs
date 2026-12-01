using System.Text.Json.Serialization;
using DeLong.Web.Domain.Enums;

namespace DeLong.Web.Features.PublicBooking;

public sealed record PublicRateDto(
    Guid Id,
    string Name,
    string StartTime,
    string EndTime,
    RoomRateType Type,
    bool IsOvernight,
    decimal Price,
    bool Available);

public sealed record PublicRoomDto(
    Guid Id,
    string Code,
    string Name,
    int Capacity,
    bool HasBathtub,
    decimal FromPrice,
    bool FullDayPricingEnabled,
    decimal? FullDayPrice,
    IReadOnlyList<PublicRateDto> Rates,
    bool IsBookingLocked = false);

public sealed record PublicCatalogDto(
    Guid PropertyId,
    string PropertyName,
    string TimeZoneId,
    IReadOnlyList<PublicRoomDto> Rooms);

public sealed record PublicAvailabilityDto(
    string Date,
    IReadOnlyList<PublicRoomDto> Rooms);

public sealed record PublicStayRoomDto(
    Guid Id,
    string Code,
    string Name,
    int Capacity,
    bool HasBathtub,
    PublicRateDto NightlyRate,
    int Nights,
    decimal TotalAmount,
    bool Available,
    bool IsBookingLocked = false);

public sealed record PublicStayAvailabilityDto(
    string CheckInDate,
    string CheckOutDate,
    int Nights,
    IReadOnlyList<PublicStayRoomDto> Rooms);

public sealed class PublicBookingRequest
{
    public BookingType Type { get; init; } = BookingType.TimeSlot;
    public Guid RoomId { get; init; }
    public Guid RateId { get; init; }
    public string StayDate { get; init; } = string.Empty;
    public string CheckInDate { get; init; } = string.Empty;
    public string CheckOutDate { get; init; } = string.Empty;
    public string CustomerName { get; init; } = string.Empty;
    public string CustomerPhone { get; init; } = string.Empty;
    public string CustomerEmail { get; init; } = string.Empty;
    public int GuestCount { get; init; } = 1;
    public bool PolicyAccepted { get; init; }
    public int PolicyVersion { get; init; }
    public bool CompleteAfterIdentityUpload { get; init; }
    public bool HasIdentityFront { get; init; }
    public bool HasIdentityBack { get; init; }
    public bool HasSecondIdentityFront { get; init; }
    public bool HasSecondIdentityBack { get; init; }
    // Photos the guest already uploaded while filling the form. The server attaches them to the new
    // booking before answering, so they are kept even if the guest closes the page right after.
    public string? IdentityStagingKey { get; init; }
    public IReadOnlyList<string> IdentityStagedSides { get; init; } = [];
    public IReadOnlyList<PublicBookingSlotRequest> Slots { get; init; } = [];
    // Optional early check-in / late checkout chosen on the web calendar (UTC). The server re-checks
    // both against the room's schedule and prices the extra time itself.
    public DateTime? RequestedCheckInUtc { get; init; }
    public DateTime? RequestedCheckOutUtc { get; init; }
    public string? VoucherCode { get; init; }
    public string? Note { get; init; }
    public string? Website { get; init; }
}

public sealed record PublicBookingSlotRequest(string StayDate, Guid RateId);

public sealed record PublicBookingResult(
    Guid BookingId,
    string Code,
    BookingType Type,
    string RoomName,
    string RateName,
    int? NightCount,
    DateTime CheckInUtc,
    DateTime CheckOutUtc,
    decimal TotalAmount,
    DateTime? HoldExpiresAtUtc = null,
    string? PaymentOrderId = null,
    string? PaymentUrl = null,
    string? VoucherCode = null,
    decimal? VoucherDiscountPercent = null,
    decimal VoucherDiscountAmount = 0,
    decimal? PriceBeforeVoucher = null,
    bool PaymentRequired = true,
    IReadOnlyList<string>? IdentitySides = null,
    [property: JsonIgnore] decimal StayExtensionFee = 0,
    [property: JsonIgnore] string? StayExtensionNote = null,
    [property: JsonIgnore] bool IsReplay = false);

public sealed record PublicBookingError(string Code, string Message);
