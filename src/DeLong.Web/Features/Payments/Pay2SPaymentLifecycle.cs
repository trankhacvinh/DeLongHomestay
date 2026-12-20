using DeLong.Web.Domain.Enums;

namespace DeLong.Web.Features.Payments;

public static class Pay2SPaymentLifecycle
{
    /// <summary>Lý do ghi vào hồ sơ hủy khi hệ thống tự hủy vì hết giờ thanh toán.</summary>
    public const string ExpiryCancelReason = "Hết thời gian thanh toán, hệ thống tự hủy.";

    /// <summary>Kết quả xử lý tiền đến muộn khi hệ thống tự xác nhận lại booking (phòng vẫn trống).</summary>
    public const string AutoConfirmedResolution = "AutoConfirmed";

    public static DateTime CalculateReleaseAtUtc(
        DateTime paymentExpiresAtUtc,
        int settlementGraceMinutes,
        bool useSettlementGrace) =>
        paymentExpiresAtUtc.AddMinutes(useSettlementGrace ? settlementGraceMinutes : 0);

    public static bool CanResume(Pay2SPaymentIntentStatus status, DateTime nowUtc, DateTime paymentExpiresAtUtc) =>
        status == Pay2SPaymentIntentStatus.Pending && nowUtc < paymentExpiresAtUtc;

    public static bool IsInSettlementGrace(Pay2SPaymentIntentStatus status, DateTime nowUtc, DateTime paymentExpiresAtUtc, DateTime releaseAtUtc) =>
        status == Pay2SPaymentIntentStatus.Pending && nowUtc >= paymentExpiresAtUtc && nowUtc < releaseAtUtc;

    public static bool ShouldRelease(Pay2SPaymentIntentStatus status, DateTime nowUtc, DateTime releaseAtUtc) =>
        status == Pay2SPaymentIntentStatus.Pending && nowUtc >= releaseAtUtc;

    /// <summary>
    /// Tiền về sau giờ mở phòng nhưng tiến trình hết hạn (15 giây/lần) chưa kịp đóng phiên: booking vẫn
    /// Giữ phòng nên phòng chưa bị nhả cho ai, coi như đúng hạn. Chỉ Held (Requested không chiếm phòng).
    /// </summary>
    public static bool IsSuccessfulPaymentLate(Pay2SPaymentIntentStatus status, BookingStatus bookingStatus, DateTime nowUtc, DateTime releaseAtUtc) =>
        status == Pay2SPaymentIntentStatus.Expired || bookingStatus == BookingStatus.Cancelled ||
        nowUtc >= releaseAtUtc && !(status is Pay2SPaymentIntentStatus.Pending or Pay2SPaymentIntentStatus.Failed && bookingStatus == BookingStatus.Held);
}
