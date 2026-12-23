# Hướng dẫn quản trị demo

## Đăng nhập

Vào `demo/admin/login.html`.

- User: `admin`
- Password: `demo123`

Đây chỉ là giả lập giao diện, không phải bảo mật thật.

## Xem tất cả chi nhánh

Tài khoản được gán từ 2 chi nhánh trở lên thấy lựa chọn **Tất cả chi nhánh** ở ô chọn cơ sở trên cùng. Lựa chọn được nhớ bằng cookie `delong.branch-view` (`all`/`one`, path `/Admin`) nên đi theo khi chuyển trang (`AdminBranchView`).

- Trang gộp được nhiều chi nhánh: Tổng quan, Đặt phòng, Lịch phòng (tab Tổng quan và Phòng trống), Hủy & hoàn tiền, Tiền mặt, Thu chi, Báo cáo. Trang tự đặt `AdminBranchView.Mark(this, …)` để ô chọn trên cùng hiện đúng.
- Danh sách Đặt phòng khi xem tất cả: mỗi booking gọi API theo `propertyId` của chính nó, có thêm bộ lọc chi nhánh.
- Các trang khác (cấu hình, phòng, giá, tab Từng phòng…) vẫn làm việc trên một chi nhánh; chọn "Tất cả chi nhánh" ở đó sẽ mở Tổng quan.
- Tài khoản không phải Admin chỉ gộp các chi nhánh mình được gán; Admin xem báo cáo của mọi chi nhánh như trước.
- `?scope=` trên URL luôn thắng cookie.
- Danh sách Đặt phòng mặc định chỉ tải booking có giờ trả phòng trong 60 ngày gần đây trở đi + mọi booking còn nợ (`BookingService.GetRecentAndOutstandingAsync`); nút "Tải booking cũ hơn" gọi `GET /bookings?to=` từng chi nhánh, `?history=all` tải hết.

## Lịch phòng

- Đây là màn hình chính của vận hành.
- Bấm ô trống tại giao điểm Phòng × Ngày để tạo booking.
- Chọn preset để tự điền giờ và giá.
- Có thể sửa giờ check-in/check-out sau đó.
- Hệ thống chặn booking trùng giờ của cùng phòng.
- Bấm vào booking trên lịch để sửa trạng thái, giá, ghi chú hoặc ghi nhận thanh toán.

## Đặt phòng

- Tìm theo mã booking, tên, SĐT hoặc phòng.
- Lọc theo trạng thái.
- Booking từ website khách được tạo ở trạng thái `Chờ xác nhận`.
- Nhân viên có thể bấm `Xác nhận` hoặc mở chi tiết để sửa.

## Khách hàng

Khách được nhận diện theo số điện thoại. Khi tạo booking mới với SĐT đã có, hệ thống dùng lại customer record.

## Dọn phòng

Trạng thái: `Bẩn → Đang dọn → Đã dọn`.

Demo cho phép đổi thủ công. Production sẽ tự tạo tác vụ/tự chuyển Bẩn sau checkout.

## Thu chi

- Payment được lưu riêng booking để hỗ trợ cọc + thanh toán nhiều lần.
- Có form ghi chi phí.
- `Còn phải thu` tính từ tổng booking trừ các payment.

## Backup demo

Vào `Cấu hình`:

- `Xuất backup JSON`: tải toàn bộ localStorage state.
- `Nhập backup`: khôi phục state từ file JSON.
- `Khôi phục demo`: quay về seed data.

LocalStorage chỉ tồn tại trên trình duyệt/domain hiện tại. Xóa browser data sẽ mất dữ liệu nếu chưa backup.

### PDF hướng dẫn phòng trên Ubuntu

PDF hướng dẫn dùng Noto Sans Regular/Bold nhúng trong DLL để không phụ thuộc Arial hoặc font hệ thống của VPS. Font lấy từ kho chính thức https://github.com/notofonts/noto-fonts/tree/main/hinted/ttf/NotoSans; giấy phép đi kèm trong `src/DeLong.Web/Assets/Fonts/OFL.txt`. Publish toàn bộ ứng dụng để nhận thay đổi; không cần cài font bằng tay hoặc chạy migration. PDF đã tải trắng trước đó cần tải lại sau deploy.
