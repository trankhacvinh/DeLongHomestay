using System.Security.Cryptography;
using System.Text.RegularExpressions;
using DeLong.Web.Data;
using DeLong.Web.Domain.Entities;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;

namespace DeLong.Web.Features.Messenger;

public sealed class MessengerSettingsRequest
{
    public bool Enabled { get; init; }
    public string? PageId { get; init; }
    public string? AppId { get; init; }
    /// <summary>Blank keeps the stored secret.</summary>
    public string? AppSecret { get; init; }
    /// <summary>Blank keeps the stored token.</summary>
    public string? PageAccessToken { get; init; }
    public int PauseHours { get; init; } = 6;
    public string? WelcomeText { get; init; }
}

public sealed record MessengerSettingsView(
    bool Enabled, string PageId, string AppId, bool AppSecretConfigured, bool PageAccessTokenConfigured,
    string VerifyToken, string WebhookPath, int PauseHours, string WelcomeText, string DefaultWelcomeText,
    bool PublicAiEnabled, IReadOnlyList<string> SharedWithBranches);

/// <summary>The Page credentials a webhook call needs, already decrypted.</summary>
public sealed record MessengerPageCredentials(string PageId, string AppId, string AppSecret, string PageAccessToken);

public sealed class MessengerSettingsService(AppDbContext db, IDataProtectionProvider protection)
{
    public const string WebhookPath = "/api/messenger/webhook";
    private readonly IDataProtector protector = protection.CreateProtector("DeLong.Messenger.Page.v1");

    public static string DefaultWelcome(string propertyName) =>
        $"Xin chào! Mình là trợ lý tự động của {propertyName}. Mình có thể xem phòng trống, báo giá và hướng dẫn đặt phòng. " +
        "Cần gặp nhân viên, bạn bấm \"Gặp nhân viên\" nhé.";

    public async Task<MessengerSettingsView> GetAsync(Guid propertyId, CancellationToken ct)
    {
        var x = await db.PropertyMessengerSettings.AsNoTracking().SingleOrDefaultAsync(x => x.PropertyId == propertyId, ct)
            ?? new PropertyMessengerSettings { PropertyId = propertyId };
        var name = await db.Properties.AsNoTracking().Where(p => p.Id == propertyId).Select(p => p.Name).SingleOrDefaultAsync(ct) ?? "";
        var aiEnabled = await db.PropertyAiProfiles.AsNoTracking().AnyAsync(p =>
            p.PropertyId == propertyId && p.IsEnabled && p.IsPublicAiEnabled && p.ProtectedApiKey != string.Empty, ct);
        var shared = x.PageId.Length == 0 ? [] : await (
            from s in db.PropertyMessengerSettings.AsNoTracking()
            join p in db.Properties.AsNoTracking() on s.PropertyId equals p.Id
            where s.PageId == x.PageId && s.PropertyId != propertyId && s.Enabled && p.IsActive
            orderby p.Name
            select p.Name).ToListAsync(ct);
        return new MessengerSettingsView(x.Enabled, x.PageId, x.AppId, x.AppSecretProtected.Length > 0,
            x.PageAccessTokenProtected.Length > 0, x.VerifyToken, WebhookPath, x.PauseHours, x.WelcomeText,
            DefaultWelcome(name), aiEnabled, shared);
    }

    public async Task<string?> SaveAsync(Guid propertyId, MessengerSettingsRequest request, CancellationToken ct)
    {
        var pageId = request.PageId?.Trim() ?? "";
        var appId = request.AppId?.Trim() ?? "";
        var welcome = request.WelcomeText?.Trim() ?? "";
        if (pageId.Length > 0 && !Regex.IsMatch(pageId, "^[0-9]{5,40}$")) return "ID Fanpage chỉ gồm chữ số.";
        if (appId.Length > 0 && !Regex.IsMatch(appId, "^[0-9]{5,40}$")) return "App ID chỉ gồm chữ số.";
        if (request.PauseHours is < 1 or > 168) return "Thời gian bot tạm dừng phải từ 1 đến 168 giờ.";
        if (welcome.Length > 600) return "Lời chào tối đa 600 ký tự.";
        if ((request.AppSecret?.Length ?? 0) > 200 || (request.PageAccessToken?.Length ?? 0) > 1000)
            return "App secret hoặc Page access token quá dài.";

        var row = await db.PropertyMessengerSettings.SingleOrDefaultAsync(x => x.PropertyId == propertyId, ct);
        if (row is null)
        {
            row = new PropertyMessengerSettings
            {
                PropertyId = propertyId,
                VerifyToken = Convert.ToHexString(RandomNumberGenerator.GetBytes(20)).ToLowerInvariant()
            };
            db.PropertyMessengerSettings.Add(row);
        }
        if (!string.IsNullOrWhiteSpace(request.AppSecret)) row.AppSecretProtected = protector.Protect(request.AppSecret.Trim());
        if (!string.IsNullOrWhiteSpace(request.PageAccessToken)) row.PageAccessTokenProtected = protector.Protect(request.PageAccessToken.Trim());
        if (request.Enabled && (pageId.Length == 0 || appId.Length == 0 || row.AppSecretProtected.Length == 0 ||
                                row.PageAccessTokenProtected.Length == 0))
            return "Để bật bot cần nhập đủ ID Fanpage, App ID, App secret và Page access token.";
        row.Enabled = request.Enabled;
        row.PageId = pageId;
        row.AppId = appId;
        row.PauseHours = request.PauseHours;
        row.WelcomeText = welcome;
        row.UpdatedAtUtc = DateTime.UtcNow;
        await db.SaveChangesAsync(ct);
        return null;
    }

    public Task<bool> IsKnownVerifyTokenAsync(string token, CancellationToken ct) =>
        db.PropertyMessengerSettings.AsNoTracking().AnyAsync(x => x.VerifyToken == token && x.VerifyToken != "", ct);

    /// <summary>
    /// Credentials for a Page. Branches sharing a Page may each hold a copy; the first branch (by name)
    /// with both secrets wins, so the owner only has to paste them once.
    /// </summary>
    public async Task<MessengerPageCredentials?> GetCredentialsAsync(string pageId, CancellationToken ct)
    {
        var rows = await (
            from s in db.PropertyMessengerSettings.AsNoTracking()
            join p in db.Properties.AsNoTracking() on s.PropertyId equals p.Id
            where s.PageId == pageId && s.Enabled && p.IsActive && s.AppSecretProtected != "" && s.PageAccessTokenProtected != ""
            orderby p.Name
            select new { s.AppId, s.AppSecretProtected, s.PageAccessTokenProtected }).ToListAsync(ct);
        foreach (var row in rows)
        {
            try
            {
                return new MessengerPageCredentials(pageId, row.AppId, protector.Unprotect(row.AppSecretProtected),
                    protector.Unprotect(row.PageAccessTokenProtected));
            }
            catch (CryptographicException) { }
        }
        return null;
    }

    /// <summary>Enabled branches served by a Page, ordered by name.</summary>
    public async Task<IReadOnlyList<MessengerBranch>> GetBranchesAsync(string pageId, CancellationToken ct) =>
        await (
            from s in db.PropertyMessengerSettings.AsNoTracking()
            join p in db.Properties.AsNoTracking() on s.PropertyId equals p.Id
            where s.PageId == pageId && s.Enabled && p.IsActive
            orderby p.Name
            select new MessengerBranch(p.Id, p.Name, s.PauseHours, s.WelcomeText)).ToListAsync(ct);
}

public sealed record MessengerBranch(Guid PropertyId, string Name, int PauseHours, string WelcomeText);
