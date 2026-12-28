using System.Text.Json.Nodes;
using DeLong.Web.Data;
using DeLong.Web.Domain.Entities;
using DeLong.Web.Features.Notifications;
using DeLong.Web.Features.PublicAi;
using Microsoft.EntityFrameworkCore;

namespace DeLong.Web.Features.Messenger;

/// <summary>
/// Handles one Messenger event: staff echoes pause the bot, guest messages go to the same customer
/// assistant as the website chat, and the answer goes back through the Send API.
/// </summary>
public sealed class MessengerConversationService(
    AppDbContext db,
    MessengerSettingsService settings,
    IMessengerSender sender,
    PublicAiService assistant,
    BookingNotificationService notifications,
    ILogger<MessengerConversationService> logger)
{
    /// <summary>AI answers per guest per day; past that the guest is handed to staff.</summary>
    public const int DailyQuota = 40;
    private static readonly TimeSpan WelcomeAgain = TimeSpan.FromHours(24);
    private static readonly TimeSpan AlertCooldown = TimeSpan.FromMinutes(30);

    public async Task HandleAsync(MessengerInboundEvent e, string baseUrl, CancellationToken ct)
    {
        var page = await settings.GetCredentialsAsync(e.PageId, ct);
        if (page is null) return;
        var branches = await settings.GetBranchesAsync(e.PageId, ct);
        if (branches.Count == 0) return;
        var now = DateTime.UtcNow;
        // Our own replies echo back with our app id; anything else is a person answering from the Page inbox
        // (or another inbox tool), so the bot steps aside for this guest.
        if (e.IsEcho && e.EchoAppId is not null && e.EchoAppId == page.AppId) return;
        var conversation = await LoadAsync(e.PageId, e.GuestId, ct);

        if (e.IsEcho)
        {
            var branch = Branch(branches, conversation.PropertyId);
            conversation.BotPausedUntilUtc = now.AddHours(branch.PauseHours);
            conversation.PauseReason = "staff-reply";
            await SaveAsync(conversation, ct);
            return;
        }

        if (e.Mid is not null && e.Mid == conversation.LastInboundMid) return;
        conversation.LastInboundMid = e.Mid;
        var isNewSession = conversation.LastUserMessageAtUtc is null || now - conversation.LastUserMessageAtUtc > WelcomeAgain;
        conversation.LastUserMessageAtUtc = now;

        if (conversation.BotPausedUntilUtc > now)
        {
            await SaveAsync(conversation, ct);
            return;
        }

        var text = e.Text?.Trim();
        var payload = e.Payload?.Trim();
        if (payload is not null && payload.StartsWith(MessengerProtocol.AskPayloadPrefix, StringComparison.Ordinal))
            text = payload[MessengerProtocol.AskPayloadPrefix.Length..];

        if (payload is not null && payload.StartsWith(MessengerProtocol.BranchPayloadPrefix, StringComparison.Ordinal) &&
            Guid.TryParse(payload[MessengerProtocol.BranchPayloadPrefix.Length..], out var chosenId) &&
            branches.Any(x => x.PropertyId == chosenId))
        {
            conversation.PropertyId = chosenId;
            var pending = conversation.PendingText;
            conversation.PendingText = null;
            await SaveAsync(conversation, ct);
            var chosen = Branch(branches, chosenId);
            if (string.IsNullOrWhiteSpace(pending))
            {
                await SendAsync(page, e.GuestId, MessengerProtocol.TextWithQuickReplies(
                    $"Bạn đang hỏi về {chosen.Name}. Bạn cần mình hỗ trợ gì?", HumanOnly()), ct);
                return;
            }
            text = pending;
        }

        if (payload == MessengerProtocol.HumanPayload || MessengerProtocol.AsksForHuman(text))
        {
            await HandOffAsync(page, branches, conversation, "Khách bấm hoặc gõ gặp nhân viên", text,
                "Mình đã báo nhân viên, bạn chờ chút nhé. Nhân viên sẽ trả lời ngay trong cuộc trò chuyện này.", ct);
            return;
        }

        if (string.IsNullOrWhiteSpace(text))
        {
            await SaveAsync(conversation, ct);
            if (e.IsLikeSticker) return;
            if (e.HasAttachments)
                await SendAsync(page, e.GuestId, MessengerProtocol.TextWithQuickReplies(
                    "Mình chỉ đọc được tin nhắn chữ. Nếu cần gửi ảnh hoặc giấy tờ, bạn bấm \"Gặp nhân viên\" nhé.", HumanOnly()), ct);
            return;
        }

        if (branches.Count > 1 && (MessengerProtocol.AsksToChangeBranch(text) ||
                                   conversation.PropertyId is null || branches.All(x => x.PropertyId != conversation.PropertyId)))
        {
            conversation.PropertyId = null;
            conversation.DraftToken = null;
            conversation.PendingText = MessengerProtocol.AsksToChangeBranch(text) ? null : MessengerProtocol.Clip(text, 1000);
            await SaveAsync(conversation, ct);
            var intro = isNewSession ? WelcomeOf(branches[0], "chúng mình") + "\n\n" : "";
            await SendAsync(page, e.GuestId, MessengerProtocol.TextWithQuickReplies(
                intro + "Bạn muốn hỏi về chi nhánh nào?",
                branches.Select(x => (x.Name, MessengerProtocol.BranchPayloadPrefix + x.PropertyId))), ct);
            return;
        }
        var current = branches.Count == 1 ? branches[0] : Branch(branches, conversation.PropertyId);
        conversation.PropertyId = current.PropertyId;

        var today = DateOnly.FromDateTime(now);
        if (conversation.QuotaDate != today)
        {
            conversation.QuotaDate = today;
            conversation.QuotaCount = 0;
        }
        if (conversation.QuotaCount >= DailyQuota)
        {
            await HandOffAsync(page, branches, conversation, "Khách nhắn quá nhiều trong ngày, bot ngừng trả lời", text,
                "Bạn đã hỏi khá nhiều hôm nay, mình chuyển cho nhân viên hỗ trợ tiếp nhé.", ct);
            return;
        }
        conversation.QuotaCount++;
        await SaveAsync(conversation, ct);

        await TrySendActionAsync(page, e.GuestId, "typing_on", ct);
        if (isNewSession && branches.Count == 1)
            await SendAsync(page, e.GuestId, MessengerProtocol.TextMessage(WelcomeOf(current, current.Name)), ct);

        var siteSlug = await db.Properties.AsNoTracking().Where(x => x.Id == current.PropertyId)
            .Select(x => x.SiteSlug).SingleOrDefaultAsync(ct);
        var (answer, error) = await assistant.ChatAsync(siteSlug, new PublicAiChatRequest(
            MessengerProtocol.Clip(text, 1000), conversation.DraftToken), "messenger:" + e.GuestId, ct);
        if (answer is null)
        {
            logger.LogInformation("Messenger assistant could not answer on page {PageId}: {Error}", e.PageId, error);
            await HandOffAsync(page, branches, conversation, "Bot chưa trả lời được: " + error, text,
                "Xin lỗi, mình chưa trả lời được câu này. Mình đã báo nhân viên, bạn chờ chút nhé.", ct);
            return;
        }
        if (!string.IsNullOrWhiteSpace(answer.DraftToken)) conversation.DraftToken = answer.DraftToken;
        await SaveAsync(conversation, ct);
        foreach (var message in MessengerProtocol.BuildReply(answer, baseUrl))
            await SendAsync(page, e.GuestId, message, ct);
    }

    private async Task HandOffAsync(MessengerPageCredentials page, IReadOnlyList<MessengerBranch> branches,
        MessengerConversation conversation, string reason, string? guestText, string reply, CancellationToken ct)
    {
        var now = DateTime.UtcNow;
        var branch = Branch(branches, conversation.PropertyId);
        conversation.BotPausedUntilUtc = now.AddHours(branch.PauseHours);
        conversation.PauseReason = "handoff";
        var alert = conversation.LastStaffAlertAtUtc is null || now - conversation.LastStaffAlertAtUtc > AlertCooldown;
        if (alert) conversation.LastStaffAlertAtUtc = now;
        await SaveAsync(conversation, ct);
        await SendAsync(page, conversation.Psid, MessengerProtocol.TextMessage(reply), ct);
        if (alert)
            await notifications.NotifyMessengerHandoffAsync(branch.PropertyId, page.PageId, conversation.Psid, reason,
                guestText ?? conversation.PendingText, ct);
    }

    private async Task<MessengerConversation> LoadAsync(string pageId, string psid, CancellationToken ct)
    {
        var row = db.MessengerConversations.Local.FirstOrDefault(x => x.PageId == pageId && x.Psid == psid)
                  ?? await db.MessengerConversations.SingleOrDefaultAsync(x => x.PageId == pageId && x.Psid == psid, ct);
        if (row is not null) return row;
        row = new MessengerConversation { PageId = pageId, Psid = psid };
        db.MessengerConversations.Add(row);
        return row;
    }

    private async Task SaveAsync(MessengerConversation conversation, CancellationToken ct)
    {
        conversation.UpdatedAtUtc = DateTime.UtcNow;
        await db.SaveChangesAsync(ct);
    }

    private Task SendAsync(MessengerPageCredentials page, string psid, JsonObject message, CancellationToken ct) =>
        sender.SendAsync(page, psid, message, ct);

    private async Task TrySendActionAsync(MessengerPageCredentials page, string psid, string action, CancellationToken ct)
    {
        try { await sender.SendActionAsync(page, psid, action, ct); }
        catch (Exception ex) when (ex is MessengerSendException or HttpRequestException)
        {
            logger.LogDebug(ex, "Messenger sender action failed.");
        }
    }

    private static MessengerBranch Branch(IReadOnlyList<MessengerBranch> branches, Guid? propertyId) =>
        branches.FirstOrDefault(x => x.PropertyId == propertyId) ?? branches[0];

    private static string WelcomeOf(MessengerBranch branch, string name) =>
        string.IsNullOrWhiteSpace(branch.WelcomeText) ? MessengerSettingsService.DefaultWelcome(name) : branch.WelcomeText.Trim();

    private static IEnumerable<(string, string)> HumanOnly() =>
        [(MessengerProtocol.HumanLabel, MessengerProtocol.HumanPayload)];
}
