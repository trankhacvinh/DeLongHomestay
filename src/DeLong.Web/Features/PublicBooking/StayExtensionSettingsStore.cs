using System.Collections.Concurrent;
using System.Text.Json;
using DeLong.Web.Common.Operations;

namespace DeLong.Web.Features.PublicBooking;

/// <summary>Per-room override: "default" uses the property price, "off" disables, "custom" uses the room's own price.</summary>
public sealed record StayExtensionRoomSetting(Guid RoomId, string Mode, decimal? PricePerHalfHour);

/// <summary>
/// Web early check-in / late checkout. Stored as one JSON file per property under DataRoot,
/// so no schema change is needed.
/// </summary>
public sealed record StayExtensionSettings(
    bool EarlyCheckInEnabled,
    bool LateCheckOutEnabled,
    decimal PricePerHalfHour,
    IReadOnlyList<StayExtensionRoomSetting> Rooms)
{
    public const string ModeDefault = "default";
    public const string ModeOff = "off";
    public const string ModeCustom = "custom";

    public static StayExtensionSettings Defaults { get; } = new(true, true, 50_000m, []);

    /// <summary>Fee per started 30 minutes for this room, or null when the room does not offer early/late times.</summary>
    public decimal? PriceFor(Guid roomId)
    {
        if (!EarlyCheckInEnabled && !LateCheckOutEnabled) return null;
        var room = Rooms.FirstOrDefault(x => x.RoomId == roomId);
        return room?.Mode switch
        {
            ModeOff => null,
            ModeCustom when room.PricePerHalfHour is >= 0 => room.PricePerHalfHour,
            _ => PricePerHalfHour
        };
    }
}

public sealed class UpdateStayExtensionSettingsRequest
{
    public bool EarlyCheckInEnabled { get; init; }
    public bool LateCheckOutEnabled { get; init; }
    public decimal PricePerHalfHour { get; init; }
    public IReadOnlyList<StayExtensionRoomSetting> Rooms { get; init; } = [];
}

public sealed class StayExtensionSettingsStore(StoragePaths paths)
{
    public const decimal MaxPrice = 100_000_000m;
    private static readonly ConcurrentDictionary<Guid, SemaphoreSlim> Gates = new();
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web) { WriteIndented = true };
    private readonly string root = Path.Combine(paths.DataRoot, "stay-extension-settings");

    public async Task<StayExtensionSettings> GetAsync(Guid propertyId, CancellationToken cancellationToken = default)
    {
        var path = PathFor(propertyId);
        if (!File.Exists(path)) return StayExtensionSettings.Defaults;
        try
        {
            await using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, 4096,
                FileOptions.Asynchronous | FileOptions.SequentialScan);
            var stored = await JsonSerializer.DeserializeAsync<StayExtensionSettings>(stream, JsonOptions, cancellationToken);
            return stored is null ? StayExtensionSettings.Defaults : Normalize(stored);
        }
        catch (JsonException)
        {
            return StayExtensionSettings.Defaults;
        }
        catch (IOException)
        {
            return StayExtensionSettings.Defaults;
        }
    }

    public async Task<(StayExtensionSettings? Settings, string? Error)> SaveAsync(
        Guid propertyId,
        UpdateStayExtensionSettingsRequest request,
        CancellationToken cancellationToken = default)
    {
        if (request.PricePerHalfHour is < 0 or > MaxPrice)
            return (null, "Giá mỗi 30 phút phải từ 0 đến 100.000.000đ.");
        var rooms = request.Rooms ?? [];
        if (rooms.Count > 500)
            return (null, "Danh sách phòng quá dài.");
        foreach (var room in rooms)
        {
            if (room.Mode is not (StayExtensionSettings.ModeDefault or StayExtensionSettings.ModeOff or StayExtensionSettings.ModeCustom))
                return (null, "Kiểu áp dụng của phòng không hợp lệ.");
            if (room.Mode == StayExtensionSettings.ModeCustom && room.PricePerHalfHour is not (>= 0 and <= MaxPrice))
                return (null, "Phòng dùng giá riêng phải có giá mỗi 30 phút từ 0 đến 100.000.000đ.");
        }

        var settings = Normalize(new StayExtensionSettings(
            request.EarlyCheckInEnabled, request.LateCheckOutEnabled, request.PricePerHalfHour, rooms));
        var gate = Gates.GetOrAdd(propertyId, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync(cancellationToken);
        try
        {
            Directory.CreateDirectory(root);
            var path = PathFor(propertyId);
            var temp = path + ".tmp-" + Guid.NewGuid().ToString("N");
            try
            {
                await using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096,
                                 FileOptions.Asynchronous | FileOptions.WriteThrough))
                    await JsonSerializer.SerializeAsync(stream, settings, JsonOptions, cancellationToken);
                File.Move(temp, path, true);
            }
            finally
            {
                if (File.Exists(temp)) File.Delete(temp);
            }
            return (settings, null);
        }
        finally
        {
            gate.Release();
        }
    }

    private static StayExtensionSettings Normalize(StayExtensionSettings value) => value with
    {
        PricePerHalfHour = Math.Clamp(decimal.Round(value.PricePerHalfHour, 0), 0, MaxPrice),
        Rooms = (value.Rooms ?? [])
            .Where(x => x.RoomId != Guid.Empty && x.Mode is StayExtensionSettings.ModeOff or StayExtensionSettings.ModeCustom)
            .GroupBy(x => x.RoomId)
            .Select(x => x.Last())
            .Select(x => x with
            {
                PricePerHalfHour = x.Mode == StayExtensionSettings.ModeCustom && x.PricePerHalfHour.HasValue
                    ? Math.Clamp(decimal.Round(x.PricePerHalfHour.Value, 0), 0, MaxPrice)
                    : null
            })
            .ToList()
    };

    private string PathFor(Guid propertyId) => Path.Combine(root, propertyId.ToString("N") + ".json");
}
