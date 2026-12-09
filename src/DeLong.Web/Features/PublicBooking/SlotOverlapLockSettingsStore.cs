using System.Collections.Concurrent;
using System.Text.Json;
using DeLong.Web.Common.Operations;

namespace DeLong.Web.Features.PublicBooking;

/// <summary>
/// "Khóa cả khung khi bị lấn": when a booking (plus the 30-minute cleaning buffer) runs into part of a
/// rate slot, the whole slot stops being sold online, is greyed in the admin overview and is left out of
/// the free-room timeline. <see cref="ToleranceMinutes"/> ignores small intrusions (0 = any intrusion locks).
/// Stored as one JSON file per property under DataRoot, so no schema change is needed.
/// </summary>
public sealed record SlotOverlapLockSettings(bool Enabled, int ToleranceMinutes)
{
    public const int MaxToleranceMinutes = 240;
    public static SlotOverlapLockSettings Defaults { get; } = new(false, 0);
}

public sealed class UpdateSlotOverlapLockRequest
{
    public bool Enabled { get; init; }
    public int ToleranceMinutes { get; init; }
}

public sealed class SlotOverlapLockSettingsStore(StoragePaths paths)
{
    private static readonly ConcurrentDictionary<Guid, SemaphoreSlim> Gates = new();
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web) { WriteIndented = true };
    private readonly string root = Path.Combine(paths.DataRoot, "slot-overlap-lock-settings");

    public async Task<SlotOverlapLockSettings> GetAsync(Guid propertyId, CancellationToken cancellationToken = default)
    {
        var path = PathFor(propertyId);
        if (!File.Exists(path)) return SlotOverlapLockSettings.Defaults;
        try
        {
            await using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, 4096,
                FileOptions.Asynchronous | FileOptions.SequentialScan);
            var stored = await JsonSerializer.DeserializeAsync<SlotOverlapLockSettings>(stream, JsonOptions, cancellationToken);
            return stored is null
                ? SlotOverlapLockSettings.Defaults
                : stored with { ToleranceMinutes = Math.Clamp(stored.ToleranceMinutes, 0, SlotOverlapLockSettings.MaxToleranceMinutes) };
        }
        catch (JsonException)
        {
            return SlotOverlapLockSettings.Defaults;
        }
        catch (IOException)
        {
            return SlotOverlapLockSettings.Defaults;
        }
    }

    public async Task<(SlotOverlapLockSettings? Settings, string? Error)> SaveAsync(
        Guid propertyId,
        UpdateSlotOverlapLockRequest request,
        CancellationToken cancellationToken = default)
    {
        if (request.ToleranceMinutes is < 0 or > SlotOverlapLockSettings.MaxToleranceMinutes)
            return (null, $"Số phút bỏ qua phải từ 0 đến {SlotOverlapLockSettings.MaxToleranceMinutes}.");
        var settings = new SlotOverlapLockSettings(request.Enabled, request.ToleranceMinutes);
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

    private string PathFor(Guid propertyId) => Path.Combine(root, propertyId.ToString("N") + ".json");
}
