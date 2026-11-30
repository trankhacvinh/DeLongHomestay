using DeLong.Web.Common.Security;
using Xunit;

namespace DeLong.Tests;

public sealed class RichTextSanitizerTests
{
    [Fact]
    public void Keeps_links_and_youtube_embed_when_saved()
    {
        var result = RichTextSanitizer.Sanitize("<p><a href=\"https://example.com/booking\">Đặt phòng</a></p><iframe class=\"ql-video\" src=\"https://www.youtube.com/embed/dQw4w9WgXcQ\"></iframe>");
        Assert.Contains("href=\"https://example.com/booking\"", result);
        Assert.Contains("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ", result);
        Assert.Contains("allowfullscreen", result);
    }

    [Theory]
    [InlineData("https://evil.example/embed/dQw4w9WgXcQ")]
    [InlineData("https://www.youtube.com.evil.example/embed/dQw4w9WgXcQ")]
    [InlineData("javascript:alert(1)")]
    public void Removes_untrusted_frames(string url)
    {
        var result = RichTextSanitizer.Sanitize($"<p>Nội dung</p><iframe src=\"{url}\"></iframe>");
        Assert.DoesNotContain("iframe", result);
        Assert.Contains("Nội dung", result);
    }

    [Fact]
    public void Footer_keeps_ministry_badge_image_and_link()
    {
        const string badge = "<a href='http://online.gov.vn/Home/WebDetails/12345' target='_blank'><img alt='Đã thông báo Bộ Công Thương' title='' src='http://online.gov.vn/Content/EndUser/LogoCCDVSaleNoti/logoSaleNoti.png' width='150'/></a>";
        var result = RichTextSanitizer.SanitizeFooter(badge);
        Assert.Contains("href=\"http://online.gov.vn/Home/WebDetails/12345\"", result);
        Assert.Contains("src=\"http://online.gov.vn/Content/EndUser/LogoCCDVSaleNoti/logoSaleNoti.png\"", result);
        Assert.Contains("width=\"150\"", result);
        Assert.Contains("target=\"_blank\"", result);
        Assert.Contains("rel=\"noopener\"", result);
    }

    [Theory]
    [InlineData("<script>alert(1)</script><p>Giấy phép</p>")]
    [InlineData("<img src=\"x\" onerror=\"alert(1)\"><p>Giấy phép</p>")]
    [InlineData("<a href=\"javascript:alert(1)\">Giấy phép</a>")]
    public void Footer_removes_script(string html)
    {
        var result = RichTextSanitizer.SanitizeFooter(html);
        Assert.DoesNotContain("alert", result);
        Assert.DoesNotContain("<script", result);
        Assert.Contains("Giấy phép", result);
    }

    [Fact]
    public void Footer_empty_stays_empty() => Assert.Equal(string.Empty, RichTextSanitizer.SanitizeFooter("   "));
}
