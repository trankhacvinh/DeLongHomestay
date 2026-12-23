# Data model mục tiêu

## Pricing V2

- `RoomRate.Price` là giá ngày thường; `WeekendPrice` là giá cuối tuần khi không dùng chung giá.
- `Room.FullDayPrice` và `WeekendFullDayPrice` là giá combo cả ngày theo phòng. Mặc định áp dụng khi chọn đủ mọi khung trong ngày (kể cả qua đêm); nếu `PropertyPricingSettings.FullDayDaytimeOnly` bật thì áp dụng khi chọn đủ các ca ban ngày, khung qua đêm đặt kèm tính giá riêng.
- `PropertyPricingSettings.SlotPackagePricing` (mặc định tắt): tính giá theo số khung của booking. 3 khung = Giá cả ngày trừ mức giảm combo (số tiền hoặc %), 4 khung = Giá cả ngày, từ khung thứ 5 cộng giá 1 ca ban ngày mỗi khung (kể cả qua đêm); 1–2 khung giá từng khung. Logic ở `SlotPackagePricingRules`, client ước tính giống trong `public-availability-calendar.js`.
- `PropertyPricingSettings` lưu số ca/mức giảm combo và bit-mask ngày cuối tuần theo cơ sở. `ThreeSlotDiscountAmount` (VND, null = giảm theo %) cho phép giảm cố định một số tiền vào tổng giá combo; giá combo không âm, phụ thu ngày đặc biệt tính sau khi giảm.
- `SpecialPricingDay` lưu khoảng ngày, bảng giá nền, phụ thu, quyền combo 3 ca và chế độ chỉ cả ngày.
- `Booking.SpecialSurchargeAmount` tách phụ thu lễ khỏi tiền phòng để voucher không giảm phụ thu.
- `BookingRateSegment` lưu snapshot profile ngày, combo, phụ thu và ngày đặc biệt để giá lịch sử không đổi.

## Customer accounts và loyalty

- `asp_net_users.is_customer_account`: phân tách tài khoản khách khỏi đăng nhập quản trị.
- `customer_account_links`: duy nhất theo user/cơ sở và duy nhất theo customer.
- `customer_account_settings`: đăng ký, Authenticator, quy đổi điểm và điều khoản có phiên bản theo cơ sở.
- `customer_account_terms_acceptances`: bằng chứng đồng ý theo user/cơ sở/phiên bản.
- `loyalty_ledger_entries`: điểm có dấu, user, cơ sở, booking tùy chọn và lý do; booking duy nhất khi có.

## Property
- id
- name
- public_name
- address
- phone
- housekeeping_before_check_in_minutes (mặc định 0)
- housekeeping_after_check_out_minutes (mặc định 0)
- fanpage
- active

## Room
- id
- property_id
- code
- name
- capacity
- beds
- has_bathtub
- description
- guest_guide_html: hướng dẫn check-in, sử dụng phòng và quy định dành cho khách; HTML đã được làm sạch trước khi lưu
- housekeeping_status
- active

## RoomRatePreset
- id
- room_id
- label
- start_time
- end_time
- price
- sort_order

Preset không phải booking slot cứng. Booking được phép dùng giờ khác preset.

## Customer

- `Note` là ghi chú nội bộ dùng chung cho mọi booking của cùng hồ sơ khách tại cơ sở.
- `IsBlacklisted` + `BlacklistReason` tạo cảnh báo vận hành; cảnh báo không tự chặn khách.
- `IsBlocked` chỉ hợp lệ khi khách thuộc danh sách đen và có lý do. Server từ chối đăng ký, đăng nhập và tạo booking khi số điện thoại hoặc email trùng hồ sơ bị chặn.
- id
- name
- phone (normalized/indexed)
- citizen_id (production cần policy bảo vệ dữ liệu cá nhân)
- created_at

## Booking
- id
- property_id
- room_id
- customer_id
- source_id
- method
- check_in
- check_out
- base_price
- surcharge
- total_amount
- status
- note
- created_by
- created_at
- row_version/concurrency metadata
- contact_name, contact_email (24/11/2026): tên/email khách gõ cho **lượt đặt này**. Form web không còn ghi đè `customers.name`/`customers.email` của hồ sơ có sẵn (ai cũng có thể gõ số điện thoại của khách quen). Email hướng dẫn nhận phòng gửi tới `contact_email`, nếu trống thì dùng email hồ sơ.

Trạng thái chiếm giờ phòng dùng chung một chỗ: `BookingRules.OccupyingStatuses` (Held, Confirmed, CheckedIn, Completed). Ràng buộc DB `ex_bookings_room_time_no_overlap` chỉ phủ Held/Confirmed/CheckedIn (`BookingRules.LocksRoom`). Bấm Hoàn tất trước giờ trả phòng sẽ đặt `check_out_utc` = lúc hoàn tất để mở lại phần giờ còn lại.

### Status đề xuất
`pending → confirmed → checked-in → completed`

Nhánh phụ: `cancelled`, `rejected`.

## Payment
- id
- booking_id
- paid_at
- amount
- method
- note
- created_by

`balance = booking.total_amount - SUM(payment.amount)`.

## Expense
- id
- property_id
- spent_at
- expense_category_id
- content
- amount
- note
- created_by

## HousekeepingTask
- id
- room_id
- booking_id nullable
- status (`dirty`, `cleaning`, `clean`)
- assigned_to nullable
- started_at nullable
- completed_at nullable
- note

Housekeeping Schedule V2 hiện là projection từ `Booking.check_in/check_out` và hai offset trên `Property`; chưa tạo hàng task trùng lặp trong database.

## User / Role / PropertyAccess
Production dùng ASP.NET Core Identity hoặc mô hình authentication tương đương, không lưu plaintext password.

## AuditLog
Ghi các thay đổi quan trọng: booking, payment, status, settings, user action.

## Voucher

- `Voucher`: mã chuẩn hóa duy nhất theo `property_id`, phần trăm giảm, phạm vi flags (`TimeSlot`, `Overnight`, `FullDay`), hiệu lực, giới hạn tổng/mỗi khách, khách nhận riêng và trạng thái không hard-delete.
- `VoucherRedemption`: sổ cái một-một với booking; snapshot mã, phần trăm, tiền phòng đủ điều kiện, tiền giảm và trạng thái `Reserved`, `Redeemed`, `Released`, `ManuallyRestored`.
- `VoucherEmailDelivery`: outbox gửi mã có retry và lưu snapshot tiêu đề/HTML/text.
- `Reserved` và `Redeemed` cùng tiêu thụ hạn mức. `Booking.DiscountAmount` là số tiền giảm thực tế; phụ thu không được giảm.

## 17/10/2026 — cấu hình lịch mobile và Telegram

Migration `AddMobileCalendarAndTelegramEvents`: `properties.public_calendar_mobile_all_rooms` boolean mặc định true; `property_notification_settings.telegram_event_types` varchar(1000) nullable, CSV allowlist (NULL tương thích mọi sự kiện cũ, chuỗi rỗng không gửi). Không đổi dữ liệu booking/payment. Audit booking tái sử dụng AuditLogs; xem OPERATIONS-FEEDBACK-2026-10-17.md.

## 1.8.6 — ngưỡng thời gian còn lại của khung public

`properties.public_minimum_remaining_minutes`: integer NOT NULL DEFAULT 120, miền cấu hình 0–720 phút (0 tắt). Chỉ chặn bán online khung đã bị lấn; tính theo khoảng liền mạch sau buffer dọn phòng. Migration AddPublicMinimumRemainingMinutes không sửa dữ liệu booking/payment/block. Chi tiết tại HOUSEKEEPING-CALENDAR-FEEDBACK-2026-10-17.md.

`properties.public_calendar_day_rollover_minutes`: integer NOT NULL DEFAULT 120, miền 0–720 phút sau 0h giờ địa phương. Lịch công khai giữ hàng ngày hôm qua tới giờ này (mặc định 02:00) để khách đặt được khung qua đêm đang diễn ra; khung của ngày hôm qua đã kết thúc trả state `ended`, form đặt phòng từ chối (`slot_ended`). 0 = ẩn lúc nửa đêm như cũ. Migration AddPublicCalendarDayRollover không sửa dữ liệu booking/payment. Sửa ở Cài đặt → Đặt phòng → Lịch công khai.

`DataRoot/slot-overlap-lock-settings/{propertyId}.json` (`SlotOverlapLockSettingsStore`, không migration): `{ enabled, toleranceMinutes }`, mặc định tắt. Khi bật ("Khóa cả khung"), khung giờ bị booking (cộng 30 phút dọn phòng) hoặc lịch khóa phòng lấn quá `toleranceMinutes` (0–240) sẽ không bán online (lịch công khai, kiểm tra lúc gửi đơn, danh sách hạng phòng còn trống). Admin overview DTO trả `overlapLock` trên slot để Tổng quan tô xám và Phòng trống bỏ qua; nhân viên vẫn tạo booking tay được. Nhận sớm có phí vẫn dùng được phần trống của khung bị khóa.

## 23/12/2026 — chatbot Facebook Messenger

- `property_messenger_settings`: một dòng/chi nhánh (`property_id` unique): `enabled`, `page_id`, `app_id`, `app_secret_protected`, `page_access_token_protected` (Data Protection), `verify_token`, `pause_hours`, `welcome_text`. Nhiều chi nhánh có thể cùng `page_id`.
- `messenger_conversations`: unique (`page_id`, `psid`); `property_id` (null tới khi khách chọn chi nhánh, SetNull khi xóa chi nhánh), `draft_token`, `pending_text`, `last_inbound_mid`, `last_user_message_at_utc`, `bot_paused_until_utc`, `pause_reason`, `last_staff_alert_at_utc`, `quota_date`, `quota_count`. Không lưu nội dung chat.
