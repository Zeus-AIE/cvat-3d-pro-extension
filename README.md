<div align="center">
  <img src="icons/icon128.png" width="76" height="76" alt="CVAT 3D Pro" />
  <h1>CVAT 3D Pro</h1>
  <p><strong>Bộ công cụ gán nhãn 3D Point Cloud Cuboid chuyên sâu và chiếu 3D → 2D theo thời gian thực cho CVAT</strong></p>
  <p>
    <code>Chrome / Edge / Brave</code> · <code>Manifest V3</code> · <code>3D → 2D Realtime</code> · <code>CVAT Local &amp; Online</code>
  </p>
</div>

---

## 1. Tính năng nổi bật

- **Chiếu 3D → 2D theo thời gian thực cho CVAT Local**:
  - Tự động chiếu hộp 3D (khung dây, mặt đầu xe, hướng mũi tên, hộp bao 2D, khoảng cách và cảnh báo tầm xa) lên các khung ảnh camera 2D ngay khi bạn vẽ mới, kéo, xoay hoặc chỉnh kích thước hộp 3D.
  - Hỗ trợ **Auto 360°** chạy ngay lập tức không cần chuẩn bị file calib, cho phép xoay tinh chỉnh chung hoặc xoay nhanh từng góc camera ngay trên tiêu đề ảnh; tự động nâng cấp lên độ chính xác cao khi nạp `calib.json` hoặc kết nối Calib Server.
  - Cho phép rê chuột xem nổi bật đối tượng, bấm chọn nhanh hoặc nháy đúp vào hộp trên ảnh 2D để khóa tiêu điểm tới đúng cuboid 3D tương ứng.
- **Mặt đất tham chiếu & Nghiêng hộp bám dốc tự động**:
  - Hiển thị lớp mặt đất ảo cùng lưới ô vuông có thể tùy chỉnh màu sắc, độ trong suốt, mật độ ô lưới và cao độ `Z+`.
  - Cảnh báo trực quan phần hộp bị chìm dưới mặt đường ở cả góc nhìn 3D (`Perspective`), nhìn ngang (`Side`) và chính diện (`Front`).
  - Hỗ trợ **nghiêng hộp theo độ dốc và nghiêng ngang của mặt đường** để cả 4 góc đáy bám sát địa hình thực tế, tránh lún hoặc hở góc trên đường dốc.
- **Khóa trục X / Y / Z đặt ngoài khung hộp**:
  - Đặt bộ tay cầm riêng từng trục (`X` đỏ, `Y` xanh lá, `Z` xanh dương) gọn ở mép ngoài cạnh hộp trên các góc nhìn `Top / Side / Front`, giữ thoáng hoàn toàn phần điểm bên trong.
  - Di chuyển đồng bộ khối hộp cùng toàn bộ các điểm điều chỉnh, giữ `Shift` để căn tinh mịn, nháy đúp nút `Z` để chạm đất ngay.
- **Hướng tạo hộp mới & Bộ công cụ gán nhãn thông minh**:
  - Đặt trước góc hướng tạo hộp (`0°`, `+90°`, `-90°`, `180°` hoặc góc bất kỳ) để hộp mới sinh ra khớp ngay chiều xe quy định của dự án.
  - Tích hợp **Fit sát điểm (`T`)**, **Căn thẳng hướng (`Y`)**, **Bám đất (`B`)**, **Áp kích thước chuẩn theo nhãn (`W`)**, **Đồng bộ kích thước theo Track (`S`)**, **Trợ lý bắt vật thể Track (`E` & tự bám khi sang frame mới)**, và **Kiểm lỗi nhanh (`Q`)**.
- **Hiển thị Point Cloud & Cuboid ổn định, sắc nét**:
  - Đổi 3 chế độ màu point cloud (`Màu gốc`, `Trắng #FFF`, `Theo chiều cao Z`), 6 hình dạng điểm, cỡ điểm, độ sáng làm nổi bật điểm nằm trong hộp, cùng 5 kiểu hiển thị hộp không gây chớp nháy.

---

## 2. Cài đặt Extension

1. Tải mã nguồn về máy bằng Git (hoặc tải file ZIP rồi giải nén vào một thư mục cố định):
   ```bash
   git clone https://github.com/Zeus-AIE/cvat-3d-pro-extension.git
   ```
2. Mở trình duyệt và truy cập `chrome://extensions` (Google Chrome / Brave) hoặc `edge://extensions` (Microsoft Edge).
3. Bật **Developer mode** (Chế độ dành cho nhà phát triển).
4. Chọn **Load unpacked** (Tải tiện ích đã giải nén) và trỏ vào thư mục `cvat-3d-pro-extension`.
5. Mở job gán nhãn 3D trên CVAT và tải lại trang (`F5`). Thanh công cụ nhanh sẽ xuất hiện ở phía trên khung 3D, cùng bảng điều khiển **3D Pro** ở cột `Appearance` bên phải.

> **Cập nhật phiên bản mới**: Chạy `git pull` (hoặc giải nén đè phiên bản mới), sau đó vào `chrome://extensions` → bấm **Reload (↻)** trên thẻ **CVAT 3D Pro** rồi tải lại tab CVAT (`F5`).

---

## 3. Hướng dẫn sử dụng

### Thanh công cụ nhanh trên khung 3D

| Nút | Phím tắt | Công dụng |
| :--- | :--- | :--- |
| **`⊹ Fit`** | `T` | Tự co giãn hộp ôm sát cụm điểm đối tượng bên trong và bám mặt đất |
| **`⌖ Yaw`** | `Y` | Tự xoay góc hướng của hộp thẳng hàng theo cạnh đối tượng |
| **`↓ Đất`** | `B` / `Shift+B` | Đặt đáy hộp sát mặt đất và tự nghiêng theo dốc (`Shift` = áp dụng cả frame) |
| **`⊞ Nền`** | `Z` | Bật hoặc tắt lớp mặt đất tham chiếu và lưới ô vuông |
| **`↻ 180°`** | `R` | Lật ngược đầu hộp `180°` (`Shift+R`: `+90°`, `Alt+R`: `-90°`) |
| **`◫ Prior`** | `W` / `Shift+W` | Áp kích thước chuẩn theo nhãn (`Car`, `Bus`, `Truck`, `Pedestrian`...) |
| **`⇄ Track`** | `S` / `Shift+S` | Đồng bộ kích thước `Dài×Rộng×Cao` cho toàn bộ keyframe cùng Tracking ID |
| **`◎ Bắt`** | `E` / `Shift+E` | Dịch chuyển hộp vào đúng cụm điểm đối tượng lân cận khớp kích thước |
| **`✓ QA`** | `Q` | Lần lượt nhảy tới các hộp nghi lỗi (trống điểm, bay, lún đất, ngoài tầm, chồng lấn) |
| **`✕ >50m`** | — | Xóa hàng loạt các hộp nằm ngoài bán kính cảnh báo (có xác nhận) |

### Bảng điều khiển bên phải (`Appearance → 3D Pro`)

#### Tab Hiển thị
1. **Cloud, Hình điểm & Kiểu Box**: Chọn cách tô màu điểm (`Màu gốc`, `Trắng`, `Theo chiều cao`), hình dạng điểm, kiểu vẽ cuboid và kéo thanh trượt **Cỡ Pt / Sáng**.
2. **Nền đất giả & Nghiêng theo dốc**:
   - Bật **Nền đất giả** để hiện bảng chọn màu nền, bật/tắt lưới ô (`⊞ Ô`), chỉnh mật độ ô/m, độ mờ (`Mờ`) và nâng hạ cao độ nền (`Z+`).
   - Bật **Báo lún đất** để tô màu cảnh báo khi cạnh/góc hộp chìm xuống dưới mặt đường (`> 3 cm`).
   - Bật **Nghiêng theo dốc** để các thao tác `B`, `T`, `W`, `E` tự cân chỉnh độ nghiêng dọc/ngang khớp mặt đường dốc.
3. **Khóa trục X/Y/Z**: Bật tay cầm ngoài cạnh ở góc nhìn `Top / Side / Front`:
   - Kéo theo từng trục riêng biệt, không bị lệch sang trục còn lại.
   - Giữ **`Shift`** để di chuyển tinh mịn `5×`; giữ **`Alt`** khi kéo `Z` để bỏ qua hít mặt đất tạm thời; nhấn **`Esc`** để hủy thao tác kéo.
4. **Hướng tạo hộp mới (`Hướng:`)**: Chọn sẵn góc (`0°`, `+90°`, `-90°`, `180°`) hoặc bấm **`⌖ Lấy góc`** từ một hộp chuẩn để mọi hộp tạo mới tự xoay đúng chiều quy định.
5. **Tự bắt Track**: Khi bật, mỗi lần chuyển sang frame tiếp theo, các Track chưa gắn keyframe sẽ tự dịch chuyển theo cụm điểm của đối tượng tương ứng.

#### Tab `2D` — Chiếu 3D → 2D trên CVAT Local

- **Chế độ mặc định (Auto 360° — Không cần file calib)**:
  - Mở task CVAT Local có ảnh camera, khung chiếu 3D → 2D tự bật ngay với nhãn `360·3D+2D` trên góc ảnh.
  - Dùng hai nút **`◀` / `▶`** ngay trên tiêu đề từng khung ảnh (`Shift+Click` để nhích `3°`) để xoay nhanh góc camera tương ứng khớp vào xe, hoặc chỉnh chi tiết **`Yaw°`**, **`FOV°`**, **`Pitch°`** trong tab **`2D`**.
  - Rê chuột lên ảnh 2D để đánh dấu đối tượng; bấm vào hộp 2D để chọn cuboid 3D hoặc **nháy đúp** để đưa camera 3D tới hộp đó.
- **Nâng cấp bằng calib chính xác theo ống kính (tùy chọn)**:
  - **Cách 1 (Offline trên trình duyệt)**: Mở tab **`2D`** → bấm **`↑ calib.json`** → chọn một hoặc nhiều file hiệu chuẩn camera (`cameras`, `cam_to_velo`, hoặc `cvat-image-meta`).
  - **Cách 2 (Local Calib Server)**: Chạy lệnh dưới đây nếu dự án chia nhiều thư mục sequence (`sequence_01/calib.json`, `sequence_02/calib.json`, ...), sau đó bấm icon extension trên thanh công cụ trình duyệt → **Ping** để kiểm tra kết nối:
    ```bash
    python tools/calib_server.py --data /duong/dan/thu_muc_calib --port 5055
    ```

> **Lưu ý trên CVAT Online**: Tab **2D** tự động ẩn khi nền tảng đã tích hợp sẵn lớp chiếu 2D để tránh chồng hình.

---

## 4. Tổng hợp phím tắt

| Phím tắt | Chức năng |
| :--- | :--- |
| `T` | Fit hộp sát cụm điểm & bám đất |
| `Y` | Căn thẳng góc hướng (Yaw) theo điểm trong hộp |
| `B` / `Shift + B` | Bám & nghiêng đáy hộp theo dốc mặt đất / cả frame |
| `E` / `Shift + E` | Bắt Track vào cụm điểm đối tượng lân cận / cả frame |
| `Z` | Bật / tắt lớp mặt đất giả |
| `R` / `Shift + R` / `Alt + R` | Xoay hướng hộp `180°` / `+90°` / `-90°` |
| `W` / `Shift + W` | Áp kích thước chuẩn theo nhãn / cả frame |
| `S` / `Shift + S` | Đồng bộ kích thước Track / nhập ID & kích thước |
| `Alt + C` / `Alt + V` | Sao chép / Dán kích thước `Dài×Rộng×Cao` |
| `Q` | Chuyển tới hộp nghi lỗi tiếp theo |
| `Shift` (lúc kéo X/Y/Z) | Dịch chuyển tinh mịn `5×` |
| `Double-click nút Z` | Chạm đáy hộp xuống mặt đất ngay |

---

## 5. Câu hỏi thường gặp

- **Mở CVAT nhưng chưa thấy bảng `3D Pro`?**
  Mở biểu tượng extension trên thanh công cụ trình duyệt để kiểm tra công tắc **Bật Extension trên CVAT 3D** đã bật và tải lại trang (`F5`) khi đang ở trong giao diện gán nhãn **3D Point Cloud**. Nếu dùng CVAT Local bản tùy biến sẵn UI riêng, bật thêm **Chạy kèm trên CVAT Local tùy biến** trong popup.
- **Khung chiếu `Auto 360°` bị lệch góc so với ảnh camera thực tế?**
  Dùng nút **`◀` / `▶`** ở góc trên khung ảnh camera 2D (`Shift+Click` để chỉnh bước nhỏ `3°`) hoặc chỉnh **`FOV°` / `Pitch°`** ở tab **`2D`**. Để đạt độ chính xác tuyệt đối theo độ méo ống kính, hãy nạp file `calib.json` qua nút **`↑ calib.json`**.
- **Đã cập nhật bản mới nhưng giao diện vẫn như cũ?**
  Vào `chrome://extensions`, nhấn nút **Reload (↻)** trên **CVAT 3D Pro** rồi tải lại tab CVAT (`F5`).

---

## 6. Góp ý & Báo lỗi

Mọi ý kiến đóng góp, yêu cầu bổ sung tính năng hoặc báo lỗi trong quá trình sử dụng đều rất đáng quý để **CVAT 3D Pro** ngày càng hoàn thiện hơn:

- 💡 **[Đề xuất tính năng / Góp ý cải tiến](https://github.com/Zeus-AIE/cvat-3d-pro-extension/issues/new?template=feature_request.md)** — Chia sẻ nhu cầu thực tế hoặc ý tưởng giúp tăng tốc gán nhãn 3D.
- 🐞 **[Báo lỗi khi sử dụng](https://github.com/Zeus-AIE/cvat-3d-pro-extension/issues/new?template=bug_report.md)** — Gửi mô tả tình huống cùng ảnh chụp màn hình để được hỗ trợ xử lý nhanh.
- 💬 **[Xem các góp ý & thảo luận hiện có](https://github.com/Zeus-AIE/cvat-3d-pro-extension/issues)** — Theo dõi tiến độ xử lý hoặc bình luận thêm ý kiến của bạn.

