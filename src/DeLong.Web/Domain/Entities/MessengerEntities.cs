namespace DeLong.Web.Domain.Entities;

/// <summary>
/// One Facebook Page connected to a branch. Several branches may share the same Page: the bot then asks
/// the guest which branch they mean. Secrets are stored encrypted with ASP.NET Data Protection.
/// </summary>
public sealed class PropertyMessengerSettings : EntityBase
{
    public Guid PropertyId { get; set; }
    public bool Enabled { get; set; }
    public string PageId { get; set; } = string.Empty;
    public string AppId { get; set; } = string.Empty;
    public string AppSecretProtected { get; set; } = string.Empty;
    public string PageAccessTokenProtected { get; set; } = string.Empty;
    public string VerifyToken { get; set; } = string.Empty;
    /// <summary>How long the bot stays quiet after a staff member answers by hand or the guest asks for a person.</summary>
    public int PauseHours { get; set; } = 6;
    public string WelcomeText { get; set; } = string.Empty;
}

/// <summary>One guest (Page-scoped id) talking to one Page.</summary>
public sealed class MessengerConversation : EntityBase
{
    public string PageId { get; set; } = string.Empty;
    public string Psid { get; set; } = string.Empty;
    /// <summary>The branch the guest is asking about; null until chosen when a Page serves several branches.</summary>
    public Guid? PropertyId { get; set; }
    public string? DraftToken { get; set; }
    public string? PendingText { get; set; }
    public string? LastInboundMid { get; set; }
    public DateTime? LastUserMessageAtUtc { get; set; }
    public DateTime? BotPausedUntilUtc { get; set; }
    public string? PauseReason { get; set; }
    public DateTime? LastStaffAlertAtUtc { get; set; }
    public DateOnly? QuotaDate { get; set; }
    public int QuotaCount { get; set; }
}
