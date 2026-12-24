# Hệ Thống Vòng Quay May Mắn Tết v6 — Điều Khiển Đa Màn Hình Độc Lập (3 Trạm KK Song Song) • Giao Diện Gala Rực Rỡ

Stack: **MySQL 8.0 (3 bảng tối ưu) + Node.js/Express + EJS + Tailwind + Socket.IO Multi-Screen Realtime + Anti-Cheat Hash Chain**.

## Nâng cấp nổi bật trong bản v6 (Khắc phục chạy song song 3 trạm KK)
1. **Phân kênh điều khiển độc lập theo `screenId` (`LED_1`, `LED_2`, `LED_3`):**
   - Mỗi màn hình LED tham gia 1 phòng Socket.IO riêng (`stage-screen:LED_1`, `stage-screen:LED_2`, `stage-screen:LED_3`).
   - Setup phiên, chuyển màn hình Cơ cấu giải/Vòng quay, bấm quay từ xa hay mở nhanh 10 hòm quà chỉ tác động đúng trạm đang chọn — 2 trạm còn lại không bị ảnh hưởng.
   - **Cách mở 3 trạm quay KK cùng lúc:**
     - Trạm 1 (VD: PRO A): Màn LED `/draw?screen=LED_1` ↔ Máy điều khiển `/admin/remote?screen=LED_1`
     - Trạm 2 (VD: PRO B): Màn LED `/draw?screen=LED_2` ↔ Máy điều khiển `/admin/remote?screen=LED_2`
     - Trạm 3 (VD: CCD/IDL): Màn LED `/draw?screen=LED_3` ↔ Máy điều khiển `/admin/remote?screen=LED_3`
2. **Khóa chống chọn trùng phiên giữa 3 người điều khiển:**
   - Phiên đang gắn trên `LED_1` tự động hiển thị trạng thái `🔒 Đang ở LED_1` và bị khóa nút đẩy ở `LED_2`, `LED_3`.
   - Có nút **Nhả phiên** khi cần chuyển giao phiên sang trạm khác.
3. **Khóa giao dịch MySQL chống Deadlock khi 3 trạm bấm QUAY KK cùng 1 giây:**
   - Khóa theo thứ tự cố định `ORDER BY id ASC FOR UPDATE` ở đầu transaction trong `draw.controller.js`, vừa hết deadlock vừa giữ kho chung **450 Thùng mỳ Hảo Hảo + 560 Gạo 5kg** chính xác tuyệt đối.
   - Nhật ký kiểm toán `draw_logs` tự động ghi rõ trạm nào (`LED_1`/`LED_2`/`LED_3`) đã thực hiện lượt quay.
4. **Kế thừa trọn bộ v5:**
   - Bộ ảnh PNG tách nền sắc nét cho 4 hạng giải & Mỳ/Gạo + linh vật chú Dê + hoa mai đèn lồng 2 góc.
   - Vòng quay 12 múi 60FPS có ảnh vật phẩm trực tiếp, pháo hoa 60FPS, 10 hòm quà nổ tung từng hộp, tự động lên giải `Ba → Nhì → Nhất`, trang `/admin/tracking` tổng quan 4 sheet Excel và Anti-Cheat Hash Chain SHA-256.

## Khởi chạy nhanh
1. Import `database/schema.sql` vào MySQL (`lucky_draw_tet`).
2. `npm install` và copy `.env.example` → `.env` (đã bật sẵn `DB_ALLOW_PUBLIC_KEY_RETRIEVAL=true`).
3. Nếu nâng cấp từ bản cũ v3/v4, xóa `data/runtime-settings.json` để nạp bộ ảnh PNG tách nền mặc định.
4. `npm start` → mở `http://localhost:3000/login` (PIN mặc định: ADMIN `admin2027` • MC `mc2027` • CLAIM `claim2027`).
