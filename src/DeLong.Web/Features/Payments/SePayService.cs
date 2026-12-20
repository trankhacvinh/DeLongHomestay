using DeLong.Web.Data;
using DeLong.Web.Domain.Entities;
using DeLong.Web.Domain.Enums;
using DeLong.Web.Features.Bookings;
using DeLong.Web.Features.Notifications;
using DeLong.Web.Features.Vouchers;
using Microsoft.EntityFrameworkCore;
using System.Globalization;
using System.Text.RegularExpressions;

namespace DeLong.Web.Features.Payments;

public sealed record SePayWebhook(long Id, string? AccountNumber, string? SubAccount, string? Code,
    string? Content, string? TransferType, decimal TransferAmount);

public sealed class SePayService(AppDbContext db, SePaySettingsService settings, HttpClient httpClient,
    VoucherService vouchers, BookingNotificationService notifications,
    BookingGuestGuideEmailService emails, PaymentService payments)
{
    public const string PaymentCodePrefix = "DH";

    public static string? PaymentCode(SePayWebhook request)
    {
        var code = request.Code?.Trim().ToUpperInvariant();
        if (!string.IsNullOrEmpty(code) && Regex.IsMatch(code, $"^{PaymentCodePrefix}[0-9]{{10}}$"))
            return code;
        var matches = Regex.Matches(
            request.Content?.ToUpperInvariant() ?? "",
            $@"(?<![A-Z0-9]){PaymentCodePrefix}[0-9]{{10}}(?![A-Z0-9])");
        return matches.Count == 1 ? matches[0].Value : null;
    }

    public Task<(int Status, string Outcome)> ReceiveAsync(Guid propertyId, SePayWebhook request,
        string? authorization, CancellationToken ct) => ReceiveCoreAsync(propertyId, request, authorization, false, ct);

    public async Task<(int Status, string Outcome)> ReconcileAsync(Guid propertyId, long transactionId, CancellationToken ct)
    {
        if (transactionId <= 0) return (400, "invalid_transaction_id");
        var profile = await db.PropertySePaySettings.AsNoTracking().SingleOrDefaultAsync(x => x.PropertyId == propertyId, ct);
        if (string.IsNullOrEmpty(profile?.ApiTokenProtected)) return (400, "api_token_missing");
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Get,
                "https://my.sepay.vn/userapi/transactions/details/" + transactionId.ToString(CultureInfo.InvariantCulture));
            request.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", settings.Unprotect(profile.ApiTokenProtected));
            using var response = await httpClient.SendAsync(request, ct);
            if (!response.IsSuccessStatusCode) return (502, "sepay_api_unavailable");
            using var document = System.Text.Json.JsonDocument.Parse(await response.Content.ReadAsStringAsync(ct));
            var root = document.RootElement;
            if (!root.TryGetProperty("transaction", out var row) || row.ValueKind != System.Text.Json.JsonValueKind.Object)
                return (502, "sepay_api_invalid_response");
            string? Text(string name) => row.TryGetProperty(name, out var value) && value.ValueKind != System.Text.Json.JsonValueKind.Null ? value.ToString() : null;
            if (!long.TryParse(Text("id"), out var id) || id != transactionId ||
                !decimal.TryParse(Text("amount_in"), NumberStyles.Number, CultureInfo.InvariantCulture, out var amount) || amount <= 0)
                return (400, "not_incoming_transaction");
            return await ReceiveCoreAsync(propertyId,
                new SePayWebhook(id, Text("account_number"), Text("sub_account"), Text("code"), Text("transaction_content"), "in", amount),
                null, true, ct);
        }
        catch (Exception ex) when (ex is HttpRequestException or System.Text.Json.JsonException or System.Security.Cryptography.CryptographicException ||
            ex is OperationCanceledException && !ct.IsCancellationRequested)
        {
            return (502, "sepay_api_unavailable");
        }
    }

    private async Task<(int Status, string Outcome)> ReceiveCoreAsync(Guid propertyId, SePayWebhook request,
        string? authorization, bool verifiedByProviderApi, CancellationToken ct)
    {
        if (request.Id <= 0 || request.TransferAmount <= 0 || request.TransferAmount != decimal.Truncate(request.TransferAmount) ||
            request.TransferAmount > 9999999999999999m || (request.Content?.Length ?? 0) > 4000 ||
            (request.AccountNumber?.Length ?? 0) > 100 || (request.Code?.Length ?? 0) > 100)
            return (400, "invalid_payload");
        var code = PaymentCode(request);
        var snapshot = code is null ? null : await db.Pay2SPaymentIntents.AsNoTracking()
            .SingleOrDefaultAsync(x => x.Provider == PaymentMethod.SePay && x.PropertyId == propertyId && x.OrderId == code, ct);
        var profile = await db.PropertySePaySettings.AsNoTracking().SingleOrDefaultAsync(x => x.PropertyId == propertyId, ct);
        // Old sessions keep their verification key and destination after settings change.
        var key = snapshot?.SePayWebhookKeyProtected ?? profile?.WebhookKeyProtected;
        if (!verifiedByProviderApi && !settings.Verify(authorization, key) && !settings.Verify(authorization, profile?.WebhookKeyProtected))
            return (401, "unauthorized");
        if (snapshot is null && code is not null && await db.Pay2SPaymentIntents.AsNoTracking()
                .AnyAsync(x => x.Provider == PaymentMethod.SePay && x.OrderId == code && x.PropertyId != propertyId, ct))
            return (200, "other_property_ignored");
        if (request.TransferType == "out") return (200, "outgoing_ignored");
        if (request.TransferType != "in") return (400, "invalid_direction");
        // Keep old QR sessions valid after a destination rotation, while allowing an
        // administrator to correct the current bank/VA configuration for an open session.
        var matchesAccount = MatchesDestination(snapshot?.SePayBankAccount, snapshot?.SePaySubAccount, request) ||
            MatchesDestination(profile?.BankAccountNumber, profile?.SubAccount, request);

        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        // Serialize duplicate deliveries even when they arrive at different property endpoints.
        await db.Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock({request.Id})", ct);
        var existing = await db.SePayTransactions.AsNoTracking().SingleOrDefaultAsync(x => x.TransactionId == request.Id, ct);
        if (existing is not null)
        {
            await transaction.CommitAsync(ct);
            return existing.PropertyId == propertyId ? (200, existing.Outcome) : (409, "transaction_owned_by_other_property");
        }
        if (!matchesAccount) return (400, "account_mismatch");
        Pay2SPaymentIntent? intent = null;
        if (snapshot is not null)
        {
            intent = await db.Pay2SPaymentIntents.FromSqlInterpolated($"SELECT * FROM pay2_s_payment_intents WHERE id = {snapshot.Id} FOR UPDATE")
                .SingleAsync(ct);
            intent.Booking = await db.Bookings.FromSqlInterpolated($"SELECT * FROM bookings WHERE id = {intent.BookingId} FOR UPDATE")
                .SingleAsync(ct);
        }
        var received = new SePayTransaction
        {
            PropertyId = propertyId, TransactionId = request.Id, IntentId = intent?.Id,
            Code = code ?? request.Code ?? "", AccountNumber = request.AccountNumber ?? "",
            Content = request.Content ?? "", Amount = request.TransferAmount,
            Outcome = intent is null ? "unmatched_code" : request.TransferAmount != intent.Amount ? "amount_mismatch" :
                intent.PaymentId.HasValue ? "additional_transfer" : "matched"
        };
        db.Add(received);
        if (received.Outcome != "matched")
        {
            // A wrong amount means the guest did pay: keep the room for them instead of letting the
            // expiry worker cancel the booking while the money sits in the account.
            if (received.Outcome == "amount_mismatch" && intent is not null &&
                intent.Booking.Status is BookingStatus.Requested or BookingStatus.Held)
                intent.CancelBookingOnExpiry = false;
            await db.SaveChangesAsync(ct);
            await transaction.CommitAsync(ct);
            await notifications.NotifyPaymentMismatchAsync(propertyId, intent?.BookingId, request.Id, received.Outcome,
                request.TransferAmount, intent?.Amount, request.Content, "SePay", ct);
            return (200, received.Outcome);
        }
        var now = DateTime.UtcNow;
        var expiredBeforePayment = intent!.Status == Pay2SPaymentIntentStatus.Expired;
        // Tiền đúng số về sau giờ mở phòng nhưng tiến trình hết hạn (chạy 15 giây/lần) chưa kịp đóng phiên:
        // booking vẫn đang giữ phòng, chưa ai chiếm được phòng, nên xử lý như thanh toán đúng hạn.
        var stillHolding = intent!.Status is Pay2SPaymentIntentStatus.Pending or Pay2SPaymentIntentStatus.Failed &&
            intent.Booking.Status is BookingStatus.Requested or BookingStatus.Held;
        var late = !stillHolding && (Pay2SPaymentLifecycle.IsSuccessfulPaymentLate(intent!.Status, intent.Booking.Status, now, intent.ReleaseAtUtc) ||
            intent.Booking.Status is BookingStatus.Completed or BookingStatus.NoShow);
        var payment = new Payment
        {
            PropertyId = propertyId, BookingId = intent.BookingId, Type = PaymentType.Receipt,
            Method = PaymentMethod.SePay, Amount = request.TransferAmount, OccurredAtUtc = now,
            Reference = request.Id.ToString(CultureInfo.InvariantCulture),
            Note = late ? "SePay: tiền đến sau khi phiên đóng; cần xử lý." : "SePay xác nhận qua webhook đã xác thực."
        };
        db.Add(payment);
        intent.Payment = payment;
        intent.TransactionId = request.Id;
        intent.Status = late ? Pay2SPaymentIntentStatus.PaidAfterExpiry : Pay2SPaymentIntentStatus.Succeeded;
        intent.CallbackReceivedAtUtc = now;
        intent.LastCallbackAttemptAtUtc = now;
        var previousBookingStatus = intent.Booking.Status;
        // Tiền đúng số nhưng về sau khi hệ thống đã tự hủy vì hết giờ: nếu phòng vẫn trống thì
        // tự xác nhận lại, nhân viên không phải xử lý tay. Các trường hợp khác vẫn báo "bắt buộc xử lý".
        var restored = late && expiredBeforePayment && await CanRestoreExpiredBookingAsync(intent, now, ct);
        if (restored)
        {
            await DeLong.Web.Features.Cancellations.CancellationRecorder.MarkRestoredAsync(db, intent.BookingId, ct);
            intent.Booking.Status = BookingStatus.Confirmed;
            intent.LatePaymentResolution = Pay2SPaymentLifecycle.AutoConfirmedResolution;
            intent.LatePaymentResolutionNote = "Tiền SePay về muộn, phòng vẫn trống nên hệ thống tự xác nhận lại.";
            intent.LatePaymentResolvedAtUtc = now;
            payment.Note = "SePay: tiền đến sau khi phiên đóng; phòng còn trống nên tự xác nhận lại.";
        }
        var confirmed = restored || !late && intent.Booking.Status is BookingStatus.Requested or BookingStatus.Held;
        if (confirmed) intent.Booking.Status = BookingStatus.Confirmed;
        if (!late) await vouchers.MarkRedeemedAsync(intent.BookingId, ct);
        received.Outcome = restored ? "paid_after_expiry_restored" : late ? "paid_after_expiry" : "succeeded";
        new DeLong.Web.Common.Auditing.AuditService(db).Add(intent.PropertyId, "Booking", intent.BookingId,
            restored ? "LatePaymentAutoConfirmed" : "AutoPaymentConfirmed", null,
            new { Status = previousBookingStatus.ToString() },
            new { Status = intent.Booking.Status.ToString(), PaymentAmount = payment.Amount, PaymentMethod = payment.Method.ToString() });
        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        if (restored)
        {
            DeLong.Web.Features.Operations.OperationsRealtimeBroker.Shared.Publish(
                DeLong.Web.Features.Operations.OperationsRealtimeEvent.Create(
                    intent.PropertyId, DeLong.Web.Features.Operations.OperationsEventTypes.BookingStatusChanged, intent.BookingId, intent.Booking.RoomId));
        }
        if (late && !restored) await notifications.NotifyLatePay2SPaymentAsync(propertyId, intent.BookingId, payment.Amount, ct, "SePay");
        else
        {
            var paid = await payments.GetNetPaidAsync(propertyId, intent.BookingId, ct);
            await notifications.NotifyPaymentSucceededAsync(propertyId, intent.BookingId, payment.Id, payment.Amount,
                PaymentMethod.SePay, paid, Math.Max(0, intent.Booking.TotalAmount - paid), confirmed, ct);
            await emails.QueueAutomaticAsync(propertyId, intent.BookingId, ct);
        }
        return (200, received.Outcome);
    }

    /// <summary>
    /// Chỉ tự khôi phục booking mà chính hệ thống đã hủy vì hết giờ thanh toán (không phải nhân viên/khách hủy),
    /// chưa quá giờ trả phòng, không dùng voucher (lượt voucher đã được trả lại khi hủy), phòng không bị khóa
    /// và không có booking khác chen vào khung giờ đó. Gọi trong transaction đang giữ khóa booking.
    /// </summary>
    private async Task<bool> CanRestoreExpiredBookingAsync(Pay2SPaymentIntent intent, DateTime now, CancellationToken ct)
    {
        var booking = intent.Booking;
        if (booking.Status != BookingStatus.Cancelled || booking.CheckOutUtc <= now)
            return false;
        var cancellations = await db.BookingCancellations.AsNoTracking()
            .Where(x => x.BookingId == booking.Id && x.RestoredAtUtc == null)
            .ToListAsync(ct);
        if (cancellations.Count == 0 || cancellations.Any(x => x.CancelledByUserId != null || x.Reason != Pay2SPaymentLifecycle.ExpiryCancelReason))
            return false;
        if (await db.VoucherRedemptions.AsNoTracking().AnyAsync(x => x.BookingId == booking.Id, ct)) return false;
        // Khóa phòng như lúc nhận đặt phòng, để không có booking mới chen vào giữa lúc kiểm tra và lúc lưu.
        await using var roomGuard = await DeLong.Web.Features.Rooms.RoomBookingGuard.AcquireAsync(db, booking.PropertyId, booking.RoomId, ct);
        if (await DeLong.Web.Features.Rooms.RoomBookingGuard.HasScheduledLockAsync(db, booking.PropertyId, booking.RoomId,
                booking.CheckInUtc, booking.CheckOutUtc, ct))
            return false;
        var occupying = BookingRules.OccupyingStatuses;
        return !await db.Bookings.AsNoTracking().AnyAsync(x => x.PropertyId == booking.PropertyId && x.RoomId == booking.RoomId &&
            x.Id != booking.Id && occupying.Contains(x.Status) &&
            x.CheckInUtc < booking.CheckOutUtc && booking.CheckInUtc < x.CheckOutUtc, ct);
    }

    private static bool MatchesDestination(string? accountNumber, string? subAccount, SePayWebhook request) =>
        !string.IsNullOrWhiteSpace(accountNumber) &&
        string.Equals(accountNumber.Trim(), request.AccountNumber?.Trim(), StringComparison.Ordinal) &&
        string.Equals(subAccount?.Trim() ?? "", request.SubAccount?.Trim() ?? "", StringComparison.OrdinalIgnoreCase);
}
