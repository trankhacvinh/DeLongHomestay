using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using DeLong.Web.Features.PublicAi;

namespace DeLong.Web.Features.Messenger;

/// <summary>One messaging event from a Page webhook, reduced to what the bot needs.</summary>
public sealed record MessengerInboundEvent(
    string PageId,
    string SenderId,
    string RecipientId,
    string? Mid,
    string? Text,
    string? Payload,
    bool IsEcho,
    string? EchoAppId,
    bool HasAttachments,
    bool IsLikeSticker)
{
    /// <summary>The guest of the conversation: the recipient of an echo, otherwise the sender.</summary>
    public string GuestId => IsEcho ? RecipientId : SenderId;
}

/// <summary>Webhook parsing, signature checks and building Send API payloads. Pure functions, no I/O.</summary>
public static class MessengerProtocol
{
    public const string HumanPayload = "HUMAN";
    public const string BranchPayloadPrefix = "BRANCH:";
    public const string AskPayloadPrefix = "ASK:";
    public const string HumanLabel = "Gặp nhân viên";
    public const int MaxTextLength = 2000;
    public const int MaxTemplateTextLength = 640;
    public const int MaxQuickReplies = 13;
    public const int MaxQuickReplyTitle = 20;
    private const long LikeStickerId = 369239263222822;

    /// <summary>Checks the X-Hub-Signature-256 header (HMAC-SHA256 of the raw body with the app secret).</summary>
    public static bool IsValidSignature(ReadOnlySpan<byte> body, string? header, string appSecret)
    {
        const string prefix = "sha256=";
        if (string.IsNullOrEmpty(appSecret) || string.IsNullOrEmpty(header) ||
            !header.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) return false;
        byte[] expected;
        try { expected = Convert.FromHexString(header[prefix.Length..]); }
        catch (FormatException) { return false; }
        var actual = HMACSHA256.HashData(Encoding.UTF8.GetBytes(appSecret), body);
        return CryptographicOperations.FixedTimeEquals(actual, expected);
    }

    /// <summary>The Page ids named in a webhook body, used to find the app secret before verifying it.</summary>
    public static IReadOnlyList<string> ReadPageIds(ReadOnlySpan<byte> body)
    {
        try
        {
            using var doc = JsonDocument.Parse(body.ToArray());
            if (!IsPageObject(doc.RootElement) || !doc.RootElement.TryGetProperty("entry", out var entries) ||
                entries.ValueKind != JsonValueKind.Array) return [];
            return entries.EnumerateArray().Select(x => ReadString(x, "id")).Where(x => x is not null)
                .Select(x => x!).Distinct(StringComparer.Ordinal).ToList();
        }
        catch (JsonException) { return []; }
    }

    public static IReadOnlyList<MessengerInboundEvent> Parse(ReadOnlySpan<byte> body)
    {
        var result = new List<MessengerInboundEvent>();
        JsonDocument doc;
        try { doc = JsonDocument.Parse(body.ToArray()); }
        catch (JsonException) { return result; }
        using (doc)
        {
            if (!IsPageObject(doc.RootElement) || !doc.RootElement.TryGetProperty("entry", out var entries) ||
                entries.ValueKind != JsonValueKind.Array) return result;
            foreach (var entry in entries.EnumerateArray())
            {
                var pageId = ReadString(entry, "id");
                if (pageId is null || !entry.TryGetProperty("messaging", out var messaging) ||
                    messaging.ValueKind != JsonValueKind.Array) continue;
                foreach (var item in messaging.EnumerateArray())
                {
                    var sender = item.TryGetProperty("sender", out var s) ? ReadString(s, "id") : null;
                    var recipient = item.TryGetProperty("recipient", out var r) ? ReadString(r, "id") : null;
                    if (sender is null || recipient is null) continue;
                    if (item.TryGetProperty("message", out var message) && message.ValueKind == JsonValueKind.Object)
                    {
                        var isEcho = message.TryGetProperty("is_echo", out var echo) && echo.ValueKind == JsonValueKind.True;
                        var quick = message.TryGetProperty("quick_reply", out var q) ? ReadString(q, "payload") : null;
                        var hasAttachments = message.TryGetProperty("attachments", out var attachments) &&
                                             attachments.ValueKind == JsonValueKind.Array && attachments.GetArrayLength() > 0;
                        var isLike = message.TryGetProperty("sticker_id", out var sticker) &&
                                     sticker.ValueKind == JsonValueKind.Number && sticker.TryGetInt64(out var stickerId) &&
                                     stickerId == LikeStickerId;
                        string? echoAppId = null;
                        if (message.TryGetProperty("app_id", out var app))
                            echoAppId = app.ValueKind switch
                            {
                                JsonValueKind.Number => app.GetRawText(),
                                JsonValueKind.String => app.GetString(),
                                _ => null
                            };
                        result.Add(new MessengerInboundEvent(pageId, sender, recipient, ReadString(message, "mid"),
                            ReadString(message, "text"), quick, isEcho, echoAppId, hasAttachments, isLike));
                    }
                    else if (item.TryGetProperty("postback", out var postback) && postback.ValueKind == JsonValueKind.Object)
                    {
                        result.Add(new MessengerInboundEvent(pageId, sender, recipient, ReadString(postback, "mid"),
                            ReadString(postback, "title"), ReadString(postback, "payload"), false, null, false, false));
                    }
                }
            }
        }
        return result;
    }

    /// <summary>True when the guest clearly asks for a person rather than the bot.</summary>
    public static bool AsksForHuman(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return false;
        var value = " " + Fold(text) + " ";
        string[] phrases =
        [
            " gap nhan vien", " gap nv ", " chat voi nhan vien", " noi chuyen voi nhan vien", " can nhan vien",
            " nguoi that", " tu van vien", " gap admin", " gap chu ", " gap quan ly", " noi chuyen voi nguoi"
        ];
        return phrases.Any(value.Contains);
    }

    /// <summary>True when the guest wants to pick another branch.</summary>
    public static bool AsksToChangeBranch(string? text) =>
        !string.IsNullOrWhiteSpace(text) && Fold(text).Contains("doi chi nhanh", StringComparison.Ordinal);

    /// <summary>Turns an assistant answer into one or more Send API message objects (without recipient).</summary>
    public static IReadOnlyList<JsonObject> BuildReply(PublicAiChatResponse response, string baseUrl, bool offerHuman = true)
    {
        var text = response.Message.Trim();
        if (response.Draft is { } draft)
        {
            var lines = new List<string>
            {
                "", "Đơn đặt phòng:",
                $"• Phòng: {draft.Room}",
                $"• Ngày: {draft.Date}",
                $"• Khung giờ: {string.Join(", ", draft.TimeSlots)}",
                $"• Số khách: {draft.GuestCount}",
                $"• Tạm tính: {Money(draft.TotalAmount)}"
            };
            if (!string.IsNullOrWhiteSpace(draft.VoucherCode)) lines.Add($"• Mã giảm giá: {draft.VoucherCode} (áp dụng ở bước tiếp theo)");
            text += string.Join('\n', lines);
        }
        var suggestions = response.Suggestions ?? [];
        if (suggestions.Count > 0)
            text += "\n\n" + string.Join('\n', suggestions.Select(x => "• " + x.Label));

        var quickReplies = new JsonArray();
        foreach (var suggestion in suggestions.Take(offerHuman ? MaxQuickReplies - 1 : MaxQuickReplies))
            quickReplies.Add(QuickReply(ShortTitle(suggestion.Label), AskPayloadPrefix + Clip(suggestion.Prompt, 900)));
        if (offerHuman) quickReplies.Add(QuickReply(HumanLabel, HumanPayload));

        var messages = new List<JsonObject>();
        var actionUrl = response.Action is null ? null : AbsoluteUrl(baseUrl, response.Action.Url);
        if (actionUrl is not null)
        {
            string templateText;
            if (text.Length <= MaxTemplateTextLength) templateText = text;
            else
            {
                messages.AddRange(SplitText(text).Select(TextMessage));
                templateText = "Bấm nút dưới đây để tiếp tục:";
            }
            messages.Add(new JsonObject
            {
                ["attachment"] = new JsonObject
                {
                    ["type"] = "template",
                    ["payload"] = new JsonObject
                    {
                        ["template_type"] = "button",
                        ["text"] = templateText,
                        ["buttons"] = new JsonArray(new JsonObject
                        {
                            ["type"] = "web_url",
                            ["url"] = actionUrl,
                            ["title"] = Clip(response.Action!.Label, MaxQuickReplyTitle)
                        })
                    }
                }
            });
        }
        else
        {
            messages.AddRange(SplitText(text).Select(TextMessage));
        }
        if (quickReplies.Count > 0) messages[^1]["quick_replies"] = quickReplies;
        return messages;
    }

    public static JsonObject TextMessage(string text) => new() { ["text"] = Clip(text, MaxTextLength) };

    public static JsonObject TextWithQuickReplies(string text, IEnumerable<(string Title, string Payload)> replies)
    {
        var message = TextMessage(text);
        var array = new JsonArray();
        foreach (var (title, payload) in replies.Take(MaxQuickReplies)) array.Add(QuickReply(title, payload));
        if (array.Count > 0) message["quick_replies"] = array;
        return message;
    }

    public static IReadOnlyList<string> SplitText(string text)
    {
        text = text.Trim();
        if (text.Length == 0) return ["…"];
        var parts = new List<string>();
        while (text.Length > MaxTextLength)
        {
            var cut = text.LastIndexOf('\n', MaxTextLength - 1);
            if (cut < MaxTextLength / 2) cut = text.LastIndexOf(' ', MaxTextLength - 1);
            if (cut < MaxTextLength / 2) cut = MaxTextLength;
            parts.Add(text[..cut].TrimEnd());
            text = text[cut..].TrimStart();
        }
        if (text.Length > 0) parts.Add(text);
        return parts;
    }

    /// <summary>Messenger buttons need an absolute https URL; only links on our own site are allowed.</summary>
    public static string? AbsoluteUrl(string baseUrl, string url)
    {
        if (!Uri.TryCreate(baseUrl, UriKind.Absolute, out var root) || root.Scheme != Uri.UriSchemeHttps) return null;
        if (!Uri.TryCreate(root, url, out var absolute) || absolute.Scheme != Uri.UriSchemeHttps ||
            !string.Equals(absolute.Host, root.Host, StringComparison.OrdinalIgnoreCase)) return null;
        return absolute.ToString();
    }

    public static string ShortTitle(string label)
    {
        var head = label.Split('·', 2)[0].Trim();
        return Clip(head.Length == 0 ? label : head, MaxQuickReplyTitle);
    }

    public static string Clip(string value, int max)
    {
        value = value.Trim();
        if (value.Length <= max) return value;
        return value[..(max - 1)].TrimEnd() + "…";
    }

    public static string Fold(string text)
    {
        var normalized = text.ToLowerInvariant().Replace('đ', 'd').Normalize(NormalizationForm.FormD);
        var builder = new StringBuilder(normalized.Length);
        foreach (var c in normalized)
        {
            var category = CharUnicodeInfo.GetUnicodeCategory(c);
            if (category == UnicodeCategory.NonSpacingMark) continue;
            builder.Append(char.IsLetterOrDigit(c) ? c : ' ');
        }
        return string.Join(' ', builder.ToString().Split(' ', StringSplitOptions.RemoveEmptyEntries));
    }

    private static JsonObject QuickReply(string title, string payload) => new()
    {
        ["content_type"] = "text",
        ["title"] = Clip(title, MaxQuickReplyTitle),
        ["payload"] = payload
    };

    private static string Money(decimal value) => value.ToString("N0", CultureInfo.GetCultureInfo("vi-VN")) + "đ";

    private static bool IsPageObject(JsonElement root) =>
        root.ValueKind == JsonValueKind.Object && ReadString(root, "object") == "page";

    private static string? ReadString(JsonElement element, string name)
    {
        if (element.ValueKind != JsonValueKind.Object || !element.TryGetProperty(name, out var value)) return null;
        return value.ValueKind switch
        {
            JsonValueKind.String => value.GetString(),
            JsonValueKind.Number => value.GetRawText(),
            _ => null
        };
    }
}
