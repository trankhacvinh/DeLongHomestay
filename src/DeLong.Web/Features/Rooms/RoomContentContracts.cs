namespace DeLong.Web.Features.Rooms;

public sealed record RoomImageDto(
    Guid Id,
    string LargeUrl,
    string CardUrl,
    string ThumbnailUrl,
    string? AltText,
    bool IsCover,
    int SortOrder,
    int Width,
    int Height,
    int LargeWidth,
    int LargeHeight,
    long OriginalBytes,
    double FocalX,
    double FocalY);

public sealed record AmenityPresetDto(
    Guid Id,
    string Name,
    IReadOnlyList<string> Amenities);

public sealed record RoomContentDto(
    Guid RoomId,
    string Code,
    string Name,
    int Capacity,
    string Slug,
    string? ShortDescription,
    string? DescriptionHtml,
    string? GuestGuideHtml,
    bool IsPublished,
    IReadOnlyList<string> Amenities,
    IReadOnlyList<string> Tags,
    IReadOnlyList<string> Highlights,
    IReadOnlyList<RoomImageDto> Images,
    string? CalendarNote = null);

public sealed class UpdateRoomContentRequest
{
    public string? Code { get; init; }
    public string? Name { get; init; }
    public int? Capacity { get; init; }
    public string? Slug { get; init; }
    public string? ShortDescription { get; init; }
    /// <summary>null = keep the current note (older clients do not send it); "" clears it.</summary>
    public string? CalendarNote { get; init; }
    public string? DescriptionHtml { get; init; }
    public string? GuestGuideHtml { get; init; }
    public bool IsPublished { get; init; }
    public IReadOnlyList<string> Amenities { get; init; } = [];
    public IReadOnlyList<string> Tags { get; init; } = [];
    public IReadOnlyList<string> Highlights { get; init; } = [];
}

public sealed record UpdateRoomImageRequest(
    string? AltText,
    bool IsCover,
    double? FocalX = null,
    double? FocalY = null);

public sealed record ReorderRoomImagesRequest(IReadOnlyList<Guid> ImageIds);

public sealed class CreateAmenityPresetRequest
{
    public string Name { get; init; } = string.Empty;
    public IReadOnlyList<string> Amenities { get; init; } = [];
}

public sealed record RoomContentError(string Code, string Message);
