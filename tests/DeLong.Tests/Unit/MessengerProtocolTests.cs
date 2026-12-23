using System.Security.Cryptography;
using System.Text;
using DeLong.Web.Features.Messenger;
using DeLong.Web.Features.PublicAi;
using Xunit;

namespace DeLong.Tests.Unit;

[Trait("Category", "Unit")]
public sealed class MessengerProtocolTests
{
    private const string Secret = "app-secret";

    [Fact]
    public void Signature_must_match_the_raw_body_and_app_secret()
    {
        var body = Encoding.UTF8.GetBytes("{\"object\":\"page\"}");
        var header = "sha256=" + Convert.ToHexString(HMACSHA256.HashData(Encoding.UTF8.GetBytes(Secret), body)).ToLowerInvariant();

        Assert.True(MessengerProtocol.IsValidSignature(body, header, Secret));
        Assert.False(MessengerProtocol.IsValidSignature(body, header, "other-secret"));
        Assert.False(MessengerProtocol.IsValidSignature(Encoding.UTF8.GetBytes("{}"), header, Secret));
        Assert.False(MessengerProtocol.IsValidSignature(body, null, Secret));
        Assert.False(MessengerProtocol.IsValidSignature(body, "sha256=zz", Secret));
        Assert.False(MessengerProtocol.IsValidSignature(body, header, ""));
    }

    [Fact]
    public void Parses_text_quick_replies_postbacks_echoes_and_likes()
    {
        var body = Encoding.UTF8.GetBytes("""
            {"object":"page","entry":[{"id":"111","time":1,"messaging":[
              {"sender":{"id":"900"},"recipient":{"id":"111"},"message":{"mid":"m1","text":"Còn phòng tối nay không?"}},
              {"sender":{"id":"900"},"recipient":{"id":"111"},"message":{"mid":"m2","text":"Gặp nhân viên","quick_reply":{"payload":"HUMAN"}}},
              {"sender":{"id":"900"},"recipient":{"id":"111"},"postback":{"mid":"m3","title":"Bắt đầu","payload":"GET_STARTED"}},
              {"sender":{"id":"111"},"recipient":{"id":"900"},"message":{"mid":"m4","is_echo":true,"app_id":123456,"text":"Dạ"}},
              {"sender":{"id":"111"},"recipient":{"id":"900"},"message":{"mid":"m5","is_echo":true,"text":"Nhân viên trả lời"}},
              {"sender":{"id":"900"},"recipient":{"id":"111"},"message":{"mid":"m6","sticker_id":369239263222822,"attachments":[{"type":"image"}]}}
            ]}]}
            """);

        Assert.Equal(["111"], MessengerProtocol.ReadPageIds(body));
        var events = MessengerProtocol.Parse(body);
        Assert.Equal(6, events.Count);
        Assert.Equal("Còn phòng tối nay không?", events[0].Text);
        Assert.Equal("900", events[0].GuestId);
        Assert.Equal("HUMAN", events[1].Payload);
        Assert.Equal("GET_STARTED", events[2].Payload);
        Assert.True(events[3].IsEcho);
        Assert.Equal("123456", events[3].EchoAppId);
        Assert.Equal("900", events[3].GuestId);
        Assert.True(events[4].IsEcho);
        Assert.Null(events[4].EchoAppId);
        Assert.True(events[5].IsLikeSticker);
        Assert.True(events[5].HasAttachments);
    }

    [Fact]
    public void Ignores_non_page_and_malformed_bodies()
    {
        Assert.Empty(MessengerProtocol.Parse(Encoding.UTF8.GetBytes("{\"object\":\"instagram\",\"entry\":[]}")));
        Assert.Empty(MessengerProtocol.Parse(Encoding.UTF8.GetBytes("not json")));
        Assert.Empty(MessengerProtocol.ReadPageIds(Encoding.UTF8.GetBytes("[]")));
    }

    [Theory]
    [InlineData("cho mình gặp nhân viên", true)]
    [InlineData("Gap NV voi", true)]
    [InlineData("muốn nói chuyện với người thật", true)]
    [InlineData("nhân viên có hỗ trợ check-in sớm không?", false)]
    [InlineData("giá phòng tối nay", false)]
    public void Detects_requests_for_a_person(string text, bool expected) =>
        Assert.Equal(expected, MessengerProtocol.AsksForHuman(text));

    [Fact]
    public void Booking_draft_becomes_a_button_with_an_absolute_link_and_quick_replies()
    {
        var response = new PublicAiChatResponse("Mình đã soạn đơn cho bạn.", false,
            new PublicAiAction("Tiếp tục đặt phòng", "/h/chilling/booking?date=2026-12-24&room=A1"),
            new PublicAiDraftPreview("Tropical", "24/12/2026", ["Ca 1 (12:00–15:00)"], 2, 300000, 0, 300000, null),
            "token");

        var messages = MessengerProtocol.BuildReply(response, "https://thechillinghomestay.com");

        var message = Assert.Single(messages);
        var payload = message["attachment"]!["payload"]!;
        Assert.Equal("button", (string)payload["template_type"]!);
        Assert.Contains("Tropical", (string)payload["text"]!);
        Assert.Contains("300.000đ", (string)payload["text"]!);
        var button = payload["buttons"]![0]!;
        Assert.Equal("https://thechillinghomestay.com/h/chilling/booking?date=2026-12-24&room=A1", (string)button["url"]!);
        Assert.Equal(MessengerProtocol.HumanPayload, (string)message["quick_replies"]![0]!["payload"]!);
    }

    [Fact]
    public void Slot_suggestions_become_short_quick_replies_and_a_full_list_in_text()
    {
        var response = new PublicAiChatResponse("Phòng còn các khung:", false, Suggestions:
        [
            new PublicAiSuggestion("Ca sáng rất dài tên khung · 08:00–11:00 · 250.000đ", "Chọn khung giờ Ca sáng rất dài tên khung"),
            new PublicAiSuggestion("Qua đêm · 22:00–10:00 · 500.000đ", "Chọn khung giờ Qua đêm")
        ]);

        var message = Assert.Single(MessengerProtocol.BuildReply(response, "https://example.com"));
        Assert.Contains("• Qua đêm · 22:00–10:00 · 500.000đ", (string)message["text"]!);
        var replies = message["quick_replies"]!.AsArray();
        Assert.Equal(3, replies.Count);
        Assert.True(((string)replies[0]!["title"]!).Length <= MessengerProtocol.MaxQuickReplyTitle);
        Assert.Equal("ASK:Chọn khung giờ Qua đêm", (string)replies[1]!["payload"]!);
    }

    [Fact]
    public void Links_off_site_or_without_https_are_dropped()
    {
        Assert.Null(MessengerProtocol.AbsoluteUrl("https://example.com", "https://evil.test/x"));
        Assert.Null(MessengerProtocol.AbsoluteUrl("http://example.com", "/booking"));
        Assert.Equal("https://example.com/booking", MessengerProtocol.AbsoluteUrl("https://example.com", "/booking"));
        var text = MessengerProtocol.BuildReply(new PublicAiChatResponse("Xem tại đây", false,
            new PublicAiAction("Mở", "https://evil.test/x")), "https://example.com");
        Assert.Null(text[0]["attachment"]);
    }

    [Fact]
    public void Long_answers_are_split_under_the_message_limit()
    {
        var parts = MessengerProtocol.SplitText(string.Join(' ', Enumerable.Repeat("phòng", 900)));
        Assert.True(parts.Count > 1);
        Assert.All(parts, x => Assert.True(x.Length <= MessengerProtocol.MaxTextLength));
    }
}
