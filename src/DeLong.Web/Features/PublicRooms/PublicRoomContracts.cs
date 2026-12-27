using DeLong.Web.Domain.Enums;

namespace DeLong.Web.Features.PublicRooms;

public sealed record PublicRoomRateDto(
    Guid Id,
    string Name,
    string StartTime,
    string EndTime,
    RoomRateType Type,
    decimal Price);

public sealed record PublicRoomImageDto(
    Guid Id,
    string LargeUrl,
    string CardUrl,
    string ThumbnailUrl,
    string AltText,
    bool IsCover,
    int SortOrder,
    int Width,
    int Height,
    int LargeWidth,
    int LargeHeight,
    double FocalX,
    double FocalY);

public sealed record PublicRoomCardDto(
    Guid Id,
    string Code,
    string Name,
    string Slug,
    int Capacity,
    string? ShortDescription,
    string? CoverCardUrl,
    double CoverFocalX,
    double CoverFocalY,
    bool HasBathtub,
    decimal QuickFromPrice,
    decimal? OvernightPrice,
    decimal? NightlyPrice,
    IReadOnlyList<string> Tags,
    IReadOnlyList<string> Amenities,
    IReadOnlyList<PublicRoomRateDto> Rates,
    IReadOnlyList<string>? GalleryCardUrls = null,
    IReadOnlyList<string>? GalleryLargeUrls = null,
    bool IsBookingLocked = false,
    bool PublicCalendarMobileAllRooms = true,
    int PublicCalendarDayRolloverMinutes = DeLong.Web.Features.PublicBooking.PublicCalendarDay.DefaultRolloverMinutes,
    string? CalendarNote = null,
    int CoverWidth = 0,
    int CoverHeight = 0);

public sealed record PublicRoomDetailDto(
    Guid Id,
    string Code,
    string Name,
    string Slug,
    int Capacity,
    string? ShortDescription,
    string? DescriptionHtml,
    bool HasBathtub,
    decimal QuickFromPrice,
    decimal? OvernightPrice,
    decimal? NightlyPrice,
    IReadOnlyList<string> Amenities,
    IReadOnlyList<string> Tags,
    IReadOnlyList<string> Highlights,
    IReadOnlyList<PublicRoomImageDto> Images,
    IReadOnlyList<PublicRoomRateDto> Rates);

public sealed record PublicRoomCatalogDto(IReadOnlyList<PublicRoomCardDto> Rooms);

public sealed record PublicPropertyCardDto(
    Guid Id,
    string Name,
    string SiteName,
    string SiteSlug,
    string Tagline,
    string Address,
    int RoomCount,
    string? CoverCardUrl);

public sealed record PublicGlobalRoomCardDto(
    Guid PropertyId,
    string PropertyName,
    string PropertySiteSlug,
    PublicRoomCardDto Room);

public sealed record PublicGlobalRoomCatalogDto(
    IReadOnlyList<PublicPropertyCardDto> Properties,
    IReadOnlyList<PublicGlobalRoomCardDto> Rooms);
