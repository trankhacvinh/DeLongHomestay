namespace DeLong.Web.Features.Notifications;

public static class TelegramEvents
{
    public static readonly string[] All = ["booking-requested", "booking-confirmed", "booking-cancelled", "booking-checked-in", "booking-completed", "booking-refunded", "payment-receipt", "pay2s-failed", "pay2s-paid-after-expiry"];

    public static string[] Parse(string? stored) => stored is null ? [.. All] : stored.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

    public static bool Allows(string? stored, string type)
    {
        var key = type.Split(':')[0];
        if (key == "booking-email-only") key = "booking-requested";
        // Tiền về nhưng không khớp đi chung công tắc với "tiền đến muộn": cùng là khoản cần xử lý tay.
        if (key == "payment-mismatch") key = "pay2s-paid-after-expiry";
        // Khách Messenger cần nhân viên đi chung công tắc với "có đặt phòng mới": cùng là việc sale cần trả lời ngay.
        if (key == "messenger-handoff") key = "booking-requested";
        return Parse(stored).Contains(key, StringComparer.Ordinal);
    }
}
