# Chatbot Facebook Messenger

Bot trả lời tin nhắn Fanpage bằng chính Trợ lý AI khách hàng của website (`PublicAiService`). Messenger chỉ là một kênh mới: không có logic giá, lịch hay đặt phòng riêng.

## Bot làm gì

- Trả lời câu hỏi về phòng, tiện nghi, nội quy, FAQ của chi nhánh.
- Xem phòng trống và giá theo ngày (giá đã gồm cuối tuần, ngày đặc biệt, combo).
- Tra cứu booking bằng mã + số điện thoại (giới hạn lượt tra như web, khóa theo khách Messenger).
- Soạn đơn đặt phòng rồi gửi nút "Tiếp tục đặt phòng" mở form web đã điền sẵn. Khách tải CCCD và thanh toán SePay trên web như cũ. Bot không tạo, đổi hay hủy booking.
- Gợi ý khung giờ bằng nút chọn nhanh; luôn có nút "Gặp nhân viên".

## Chuyển cho nhân viên

| Tình huống | Bot làm gì |
| --- | --- |
| Nhân viên trả lời tay trong hộp thư Fanpage (hoặc công cụ inbox khác) | Facebook gửi lại tin "echo" không mang App ID của bot → bot im với khách đó trong *N* giờ (cài đặt, mặc định 6). |
| Khách bấm/gõ "gặp nhân viên", "người thật", "tư vấn viên"... | Trả lời "đã báo nhân viên", im *N* giờ, tạo thông báo admin + Telegram (đi chung công tắc "Có đặt phòng mới"). |
| AI lỗi, hết hạn mức, chưa bật Trợ lý AI khách hàng | Như trên, lý do ghi trong thông báo. Báo tối đa 1 lần / 30 phút / khách. |
| Khách nhắn quá 40 câu trong ngày | Như trên. |
| Khách gửi ảnh/tệp | Nhắc bot chỉ đọc chữ, kèm nút gặp nhân viên. |

## Cấu hình (Admin → Cài đặt → Messenger, chỉ Admin lưu được)

- ID Fanpage, App ID, App secret, Page access token. Secret và token được mã hóa bằng Data Protection, không trả về trình duyệt.
- Verify token tự sinh khi lưu lần đầu; trang hiển thị Callback URL + verify token để dán vào Meta.
- Nhiều chi nhánh dùng chung Fanpage: nhập cùng ID Fanpage và bật ở mỗi chi nhánh; secret/token chỉ cần ở một chi nhánh. Bot hỏi khách chọn chi nhánh, nhớ lựa chọn; khách gõ "đổi chi nhánh" để chọn lại.
- Cần bật Trợ lý AI khách hàng (mục AI) cho chi nhánh, nếu không bot chuyển mọi tin cho nhân viên.

## Thiết lập phía Meta

1. developers.facebook.com → tạo app, use case "Tương tác với khách hàng trên Messenger", tài khoản là quản trị viên Fanpage.
2. Messenger API settings → Thêm Fanpage → tạo Page access token. App settings → Basic: lấy App ID, App secret.
3. Nhập 4 giá trị vào Admin → Cài đặt → Messenger, bật, lưu.
4. Webhooks: dán Callback URL + Verify token, Verify and save; đăng ký `messages`, `messaging_postbacks`, `message_echoes` cho Fanpage.
5. Tắt tin trả lời tự động cũ của Fanpage (nếu có) để khách không nhận hai câu trả lời.
6. Theo tài liệu Meta, app chỉ dùng cho Fanpage của chính mình không cần App Review. Kiểm tra bằng một tài khoản Facebook không có vai trò trong app trước khi coi là xong.

## Quy định Meta cần nhớ

- Chỉ trả lời trong 24 giờ sau tin cuối của khách (`messaging_type: RESPONSE`). Bot không nhắn chủ động.
- Bot phải phản hồi nhanh: webhook trả 200 ngay, bot gửi "đang gõ" trước khi gọi AI.
- Tin chào đầu phiên (lần đầu hoặc sau 24 giờ) nói rõ đây là trợ lý tự động.

## Kỹ thuật

- `Features/Messenger/MessengerEndpoints.cs`: webhook GET/POST, hàng đợi nền 4 luồng, tin của cùng một khách xử lý tuần tự.
- `MessengerProtocol.cs`: kiểm chữ ký, đọc sự kiện, dựng tin gửi (giới hạn 2000 ký tự, nút 640 ký tự, 13 nút chọn nhanh, tiêu đề 20 ký tự; link chỉ https cùng tên miền).
- `MessengerConversationService.cs`: bảng `messenger_conversations` (PSID, chi nhánh, draft token, tạm dừng, hạn mức ngày).
- Bảng `property_messenger_settings` (một dòng/chi nhánh). Migration `AddMessengerChatbot`.
