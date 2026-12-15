using System.Collections.Concurrent;
using System.Text.Json;
using DeLong.Web.Common.Operations;

namespace DeLong.Web.Features.Operations;

/// <summary>The "Lưu trú" admin menu link (the police residence-declaration portal), one per branch.</summary>
public sealed record ResidenceDeclarationLink(string Url);

public sealed class UpdateResidenceDeclarationLinkRequest
{
    public string? Url { get; init; }
}

public sealed class ResidenceDeclarationLinkStore(StoragePaths paths)
{
    public const string DefaultUrl =
        "https://tbltkbtt.bocongan.gov.vn/temporary-residence-declaration-management/history-declare-manager?date=1790827200000&date=1791950399999&typeDate=3&dateFrom=2026-10-01+00:00:00&dateTo=2026-10-13+23:59:59&trangThai&keyword=&soPhong=&soPhongSort&page=1&size=10";

    private static readonly ConcurrentDictionary<Guid, SemaphoreSlim> Gates = new();
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web) { WriteIndented = true };
    private readonly string root = Path.Combine(paths.DataRoot, "residence-declaration-link");

    public async Task<ResidenceDeclarationLink> GetAsync(Guid propertyId, CancellationToken cancellationToken = default)
    {
        var path = PathFor(propertyId);
        if (!File.Exists(path)) return new(DefaultUrl);
        try
        {
            await using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, 4096, FileOptions.Asynchronous);
            var stored = await JsonSerializer.DeserializeAsync<ResidenceDeclarationLink>(stream, JsonOptions, cancellationToken);
            return IsValid(stored?.Url) ? new(stored!.Url.Trim()) : new(DefaultUrl);
        }
        catch (JsonException)
        {
            return new(DefaultUrl);
        }
    }

    public async Task<(ResidenceDeclarationLink? Link, string? Error)> SaveAsync(
        Guid propertyId, UpdateResidenceDeclarationLinkRequest request, CancellationToken cancellationToken = default)
    {
        var url = string.IsNullOrWhiteSpace(request.Url) ? DefaultUrl : request.Url.Trim();
        if (!IsValid(url)) return (null, "Link Lưu trú phải là địa chỉ https đầy đủ, tối đa 2000 ký tự.");

        var link = new ResidenceDeclarationLink(url);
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
                    await JsonSerializer.SerializeAsync(stream, link, JsonOptions, cancellationToken);
                File.Move(temp, path, true);
            }
            finally
            {
                if (File.Exists(temp)) File.Delete(temp);
            }
            return (link, null);
        }
        finally
        {
            gate.Release();
        }
    }

    // Only https links: the menu opens it in a new tab, so javascript: or plain http must never get in.
    private static bool IsValid(string? url) =>
        !string.IsNullOrWhiteSpace(url) && url.Trim().Length <= 2000
        && Uri.TryCreate(url.Trim(), UriKind.Absolute, out var uri) && uri.Scheme == Uri.UriSchemeHttps;

    private string PathFor(Guid propertyId) => Path.Combine(root, propertyId.ToString("N") + ".json");
}
