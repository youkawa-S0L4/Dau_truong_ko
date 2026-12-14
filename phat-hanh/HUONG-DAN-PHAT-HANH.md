# Hướng dẫn phát hành Đấu Trường K.O.

Gói này đã được nâng thành **web app cài được (PWA)** có server online. Tài liệu này nói rõ **đã làm gì**, **bạn cần làm gì thêm** để đưa lên cửa hàng, và **những giới hạn thật** (không hứa quá).

## 1. Đã có sẵn trong gói

| Hạng mục | Trạng thái |
|---|---|
| Cài lên màn hình như app, toàn màn hình ngang | Có (manifest + biểu tượng 192/512/maskable/Apple) |
| Chơi offline (đấu máy, 2 người, luyện tập) | Có (service worker), đã thử ngắt mạng và tải lại |
| Cập nhật có kiểm soát | Có: hiện nút "Có bản cập nhật", không tự ngắt trận |
| Online mượt khi ping cao | Có (rollback netcode), đã thử 2 trình duyệt qua server thật với ping ~230ms: 4.300+ khung trạng thái giống hệt nhau |
| Đấu nhanh tự ghép trận | Có (mã phòng vẫn dùng được) |
| Chống đơ/treo vì lỗi | Có: lỗi vẽ không làm dừng game; lỗi lặp liên tục thì hiện nút Tải lại |
| Báo lỗi cho nhà phát triển | Có: `POST /log` (chỉ gồm nội dung lỗi, phiên bản, loại thiết bị), xem trong log của Render, giới hạn 20 báo cáo/phút/IP |
| Bảo mật server | Có: CSP, nosniff, giới hạn kết nối theo IP (mặc định 6), giới hạn tốc độ tin nhắn, kiểm tra Origin websocket, giới hạn 400 phòng |
| Chính sách quyền riêng tư, điều khoản | Có: `/privacy`, `/terms` |
| Cài đặt: âm lượng, rung, đồ họa nhẹ, nút điều khiển, hướng dẫn lần đầu, màn hình Giới thiệu | Có |
| Ảnh cửa hàng, ảnh bìa, icon 512, nội dung đăng | Có (thư mục `store/`, `phat-hanh/`) |

## 2. Việc BẮT BUỘC bạn phải làm (tôi không làm thay được)

1. **Đổi email liên hệ** trong `public/privacy.html` và `public/terms.html` (tìm `ĐỔI_EMAIL_CỦA_BẠN@example.com`). Cửa hàng yêu cầu liên hệ thật.
2. **Deploy lên Render** (như trước) rồi mở thử trên điện thoại thật.
3. **Thử trên máy thật**, tối thiểu: 1 Android tầm trung/yếu, 1 iPhone, mạng 4G và wifi yếu. Các bài thử của tôi chạy trên trình duyệt giả lập, chưa thay được máy thật.
4. **Kiểm tra bản quyền âm thanh**: game có sẵn mẫu âm thanh nhúng trong file. Nếu bạn không chắc nguồn gốc/giấy phép từng âm thanh, hãy thay bằng âm thanh tự tạo hoặc miễn phí bản quyền. Đây là lý do phổ biến khiến app bị gỡ.
5. **Nhân vật có bản quyền**: bạn cho biết đã được cấp phép. Hãy lưu hợp đồng cho từng thương hiệu và làm theo mục "Nhân vật có bản quyền" trong `NOI-DUNG-CUA-HANG.md`. Giấy phép cần cho phép dùng trong game trên cửa hàng ứng dụng.


## Tối ưu riêng cho Android (bản 1.1.0)

| Vấn đề trên Android | Cách xử lý trong game |
|---|---|
| Máy yếu bị giật, nóng máy | **Tự điều chỉnh hiệu năng**: đo FPS khi đánh, nếu thấp thì tự hạ dần (giới hạn 60 FPS trên màn hình 90/120Hz, bỏ bớt hiệu ứng, giảm độ phân giải còn 300/252/216p). Máy mạnh giữ nguyên chất lượng cao. Nhớ mức đã chọn cho lần sau; mạnh lên thì tự nâng lại. Có thể ép "Cao nhất" hoặc bật "Hiện FPS" trong Cài đặt |
| Màn hình tắt giữa trận | Giữ sáng màn hình khi đang đánh (Wake Lock), tự nhả khi ra menu hoặc ẩn app |
| Bấm Back thoát app đột ngột | Khi chạy như app: Back giữa trận sẽ tạm dừng, ở màn phụ thì quay về sảnh, ở sảnh chính phải bấm Back hai lần mới thoát |
| Vuốt từ cạnh màn hình bị tính là Back | Nút điều khiển đẩy vào trong 20px khỏi cạnh; chế độ toàn màn hình của app giúp tránh cử chỉ vuốt cạnh |
| Tai thỏ/camera đục lỗ che thanh máu | Tự co vùng chơi tránh vùng cắt khuyết ở hai bên |
| Kéo xuống làm tải lại trang | Đã chặn (overscroll) |
| Độ trễ hình | Canvas ở chế độ độ trễ thấp (`desynchronized`), âm thanh `latencyHint: interactive` |
| Đổi wifi ↔ 4G giữa trận online | Phát hiện mất kết nối trong ~2,5 giây (trước là 7 giây) khi hệ thống báo đổi mạng, rồi tự nối lại |
| Pin | Tạm dừng âm thanh khi app ẩn, giới hạn FPS khi máy nóng/yếu |

Kết quả đo (giả lập máy yếu bằng cách làm chậm CPU, trình duyệt máy tính): ở mức chậm 4×, game tự hạ từ mức 0 lên mức 5 trong ~25 giây và FPS tăng từ ~35 lên ~55; ở mức chậm 8×, từ ~12 lên ~35 FPS; ở máy mạnh giữ nguyên mức 0, 60 FPS. Đây là giả lập, số trên điện thoại thật sẽ khác: cần bạn thử trên máy thật và dùng "Hiện FPS" để xem.

## 3. Đưa lên Google Play (cách dễ nhất: TWA, bọc đúng web app này)

Cần: tài khoản Google Play Console (phí một lần 25 USD), máy có Node 18+ và Java.

1. Máy tính: `npm i -g @bubblewrap/cli`, rồi `bubblewrap init --manifest=https://TEN-DICH-VU-CUA-BAN.onrender.com/manifest.webmanifest` (có file mẫu `twa-manifest.json`; sửa `packageId`, `host`).
2. `bubblewrap build` → ra file `.aab`. Giữ file khóa ký `android.keystore` và mật khẩu ở nơi an toàn (mất là không cập nhật được app nữa).
3. Lấy **SHA-256 fingerprint** (Play Console → Tính toàn vẹn của ứng dụng → khóa ký app) và dán vào `public/.well-known/assetlinks.json` (cùng `package_name`), deploy lại. Nếu sai bước này, app sẽ hiện thanh địa chỉ của trình duyệt.
4. Tải `.aab` lên bản thử nghiệm kín (closed testing). Tài khoản cá nhân mới tạo thường phải có đủ người thử trong số ngày Google yêu cầu rồi mới được lên bản chính thức: xem điều kiện hiện hành trên Play Console.
5. Điền: mô tả (xem `NOI-DUNG-CUA-HANG.md`), ảnh, phân loại nội dung, An toàn dữ liệu, URL chính sách quyền riêng tư.

## 4. iPhone / App Store

- Cách nhanh, không tốn phí: người chơi mở game bằng Safari → Chia sẻ → **Thêm vào Màn hình chính** (màn hình Giới thiệu trong game đã có hướng dẫn).
- Lên App Store cần tài khoản Apple Developer (99 USD/năm), máy Mac và bọc bằng Capacitor. Lưu ý Apple có thể từ chối app chỉ là bọc trang web đơn thuần; thường cần thêm chức năng gốc (ví dụ rung/haptic, thông báo, Game Center). Nên cân nhắc kỹ trước khi đầu tư.
- Khi dùng Capacitor, đặt biến `ALLOWED_ORIGINS=https://localhost,capacitor://localhost` trên Render để websocket chấp nhận app bọc.

## 5. Vận hành server

- Gói free của Render **ngủ sau ~15 phút không ai vào** (server đã tự gọi mình để hạn chế) và giới hạn tài nguyên. Khi có nhiều người chơi, nâng lên gói trả phí.
- Mỗi trận online chỉ chuyển tiếp thao tác nên rất nhẹ; 1 server nhỏ đủ cho vài trăm người chơi cùng lúc. Giới hạn hiện tại: 400 phòng, 6 kết nối/IP (đổi bằng biến môi trường `MAX_PER_IP`).
- Xem lỗi từ máy người chơi: Render → Logs, tìm `[client-error]`.
- Không có tài khoản/bảng xếp hạng/xếp hạng điểm: muốn có cần thêm cơ sở dữ liệu (chưa làm).
- Cheat: server chỉ chuyển tiếp, hai máy cùng chạy mô phỏng nên khó gian lận sửa máy đối thủ, nhưng chưa có chống gian lận mạnh (không phù hợp xếp hạng có thưởng).

## 6. Danh sách kiểm tra trước khi bấm "Phát hành"

- [ ] Đã đổi email, package id, host trong `twa-manifest.json`, `assetlinks.json`
- [ ] Mở `/privacy` và `/terms` được từ mạng ngoài
- [ ] Cài lên màn hình chính, mở ở chế độ toàn màn hình, xoay ngang
- [ ] Tắt mạng: vẫn vào được và đấu với máy
- [ ] Online: ghép nhanh giữa 2 máy thật, chơi hết 1 ván, đấu lại, thoát giữa chừng
- [ ] Chuyển app sang nền rồi quay lại giữa trận (online sẽ tự nối lại trong ~12 giây)
- [ ] Máy yếu: bật "Đồ họa nhẹ" thấy mượt hơn
- [ ] Đã kiểm tra bản quyền âm thanh, tên và hình nhân vật
