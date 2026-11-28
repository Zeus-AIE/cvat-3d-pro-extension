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

- **Chiếu 3D → 2D theo thời gian thực trên cả CVAT Online & CVAT Local**:
  - Tự động chiếu hộp 3D (khung dây, mặt đầu xe, hướng mũi tên, hộp bao 2D, khoảng cách và cảnh báo tầm xa) và **vòng cự ly mặt đường (`10/20/30/50m`)** lên các khung ảnh camera 360° 2D ngay khi bạn vẽ mới, kéo, xoay hoặc chỉnh kích thước hộp 3D.
  - Hỗ trợ **Auto 360°** chạy ngay lập tức không cần chuẩn bị file calib, cho phép xoay tinh chỉnh chung hoặc xoay nhanh từng góc camera ngay trên tiêu đề ảnh; tự động phát sáng thẻ camera 360° có chứa cuboid đang chọn (`★ #ID`) và đưa thẻ nhìn rõ nhất lên đầu.
  - Rê chuột xem nổi bật đối tượng, bấm chọn nhanh hoặc nháy đúp vào hộp trên ảnh 2D để khóa tiêu điểm tới đúng cuboid 3D tương ứng; tự động tránh chồng lớp khi host đã tích hợp chiếu 2D sẵn.

  ![Chiếu 3D sang 2D, Vòng cự ly 2D & Vùng màu Camera 360°](docs/images/01_camera_zones_3d_2d.png)

- **Nhật ký thời gian làm việc & Thao tác (`Tab Log`)**:
  - Tự động đếm thời gian làm việc thực tế (**Active**), tự tách thời gian nghỉ (**Idle**), thời gian rời tab (**Away**) và thời gian chi tiết trên từng frame (`s/frame`, `box/giờ`).
  - Ghi nhận toàn bộ lịch sử tạo/sửa/xóa/chọn cuboid, chuyển frame, hoàn tác (`Undo/Redo`), lưu bài (`Save`) và sử dụng công cụ (`T`, `Y`, `A`, `B`, `R`, `W`, `S`, `I`, Gizmo, 2D); xuất dữ liệu dạng **JSON**, **CSV Log**, **CSV Phiên**, **CSV Frame** để phân tích hiệu suất.

  ![Nhật ký thời gian làm việc & Xuất dữ liệu phân tích](docs/images/06_worklog_analytics.png)

- **Mặt đất tham chiếu, Vùng màu Camera 360° & Nghiêng hộp bám dốc tự động**:
  - Hiển thị lớp mặt đất ảo chia **vùng màu theo từng góc camera 360°** (gắn nhãn màu khớp trực tiếp với từng thẻ ảnh 2D để đối chiếu nhanh), kèm lưới ô vuông tùy chỉnh mật độ, độ trong suốt, màu đơn sắc và cao độ `Z+`.
  - Cảnh báo trực quan phần hộp bị chìm dưới mặt đường ở cả góc nhìn 3D (`Perspective`), nhìn ngang (`Side`) và chính diện (`Front`).
  - Hỗ trợ **nghiêng hộp theo độ dốc và nghiêng ngang của mặt đường** để cả 4 góc đáy bám sát địa hình thực tế, tránh lún hoặc hở góc trên đường dốc.

  ![Nền đất giả, Báo lún đỏ & Tự nghiêng bám dốc (Z / B)](docs/images/02_ground_slope_sunken.png)

- **Khóa trục X / Y / Z đặt ngoài khung hộp**:
  - Đặt bộ tay cầm riêng từng trục (`X` đỏ, `Y` xanh lá, `Z` xanh dương) gọn ở mép ngoài cạnh hộp trên các góc nhìn `Top / Side / Front`, giữ thoáng hoàn toàn phần điểm bên trong.
  - Di chuyển đồng bộ khối hộp cùng toàn bộ các điểm điều chỉnh, giữ `Shift` để căn tinh mịn, nháy đúp nút `Z` để chạm đất ngay.

  ![Khóa trục X/Y/Z đặt ngoài khung hộp trên Top, Side, Front](docs/images/04_ortho_axis_gizmo.png)

- **Thanh công cụ kéo thả (`⋮⋮`), Tạo hộp bám đất & Bộ công cụ gán nhãn thông minh**:
  - **Khóa bóng preview sát mặt đất ngay khi tạo hộp mới (`Bám đất khi tạo`)**: Chiếu thẳng tia chuột 3D xuống mặt đường thực tế (kể cả đường dốc, kèm khung chân chữ nhật & mũi tên hướng `+X`), không còn cảnh hộp bay lơ lửng trên bầu trời; giữ **`Alt`** nếu muốn đặt tự do trên cao, hỗ trợ thêm **`Cỡ chuẩn`** & **`Tự Fit`** gọn trong 1 bước `Undo`.
  - Đặt trước góc hướng tạo hộp (`0°`, `+90°`, `-90°`, `180°` hoặc góc bất kỳ) để hộp mới sinh ra khớp ngay chiều xe quy định của dự án; kéo thả biểu tượng **`⋮⋮`** để đặt thanh công cụ nhanh ở bất kỳ đâu trên khung `Perspective`.
  - Tích hợp **Fit sát điểm (`T`)**, **Căn thẳng hướng (`Y`)**, **Khớp sát góc chữ L cố định kích thước (`A`)**, **Bám đất (`B`)**, **Áp kích thước chuẩn theo nhãn (`W`)**, **Đồng bộ kích thước theo Track (`S`)**, và **Kiểm & tắt lỗi QA (`I` / `Shift+I`)**.

  ![Thanh công cụ nhanh kéo thả, Fit (T) & Khớp góc chữ L (A)](docs/images/03_smart_fit_lshape_dock.png)

- **Hiển thị Point Cloud & Cuboid ổn định, sắc nét**:
  - Đổi 3 chế độ màu point cloud (`Màu gốc`, `Trắng #FFF`, `Theo chiều cao Z`), 18 hình dạng điểm (vuông, tròn, thoi, trái tim, tim rỗng, ngôi sao, tam giác, ngũ giác, lục giác, bông hoa, cỏ 4 lá...), cỡ điểm, độ sáng làm nổi bật điểm nằm trong hộp, cùng 5 kiểu hiển thị hộp không gây chớp nháy.

  ![3 chế độ màu Point Cloud, 18 hình dạng điểm GPU & 5 kiểu hiển thị Cuboid](docs/images/05_pointcloud_styles.png)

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

> **Trang CVAT riêng (domain khác)**: Extension chỉ tự chạy trên `*.cvat.ai`, `cvat.edufun.ai`, `localhost` và `127.0.0.1`. Với CVAT ở domain khác (VD: `https://cvat.congty.vn`, `http://192.168.1.10:8080`), mở trang đó → bấm icon extension → **`+ Bật trên trang này`** → cho phép → tải lại trang (`F5`). Danh sách domain đã bật hiện ngay trong popup (bấm `×` để gỡ). Popup cũng hiển thị trạng thái tab hiện tại: job, số module đang chạy và nguồn calib 2D (`Calib host` / `Calib chuẩn` / `Auto 360°`).
>
> **Cập nhật phiên bản mới**: Chạy `git pull` (hoặc giải nén đè phiên bản mới), sau đó vào `chrome://extensions` → bấm **Reload (↻)** trên thẻ **CVAT 3D Pro** rồi tải lại tab CVAT (`F5`).

---

## 3. Hướng dẫn sử dụng

### Thanh công cụ nhanh trên khung 3D (kéo thả `⋮⋮` để di chuyển tự do, nháy đúp `⋮⋮` để về giữa)

| Nút | Phím tắt | Công dụng |
| :--- | :--- | :--- |
| **`⊹ Fit`** | `T` | Tự co giãn hộp ôm sát cụm điểm đối tượng bên trong và bám mặt đất |
| **`⌖ Yaw`** | `Y` | Tự xoay góc hướng của hộp thẳng hàng theo cạnh đối tượng |
| **`⌜ Khớp L`** | `A` / `Shift+A` | Tự đặt box cố định kích thước khớp sát góc chữ L (đầu/đuôi + hông xe) & bám đất khi tracking |
| **`↓ Đất`** | `B` / `Shift+B` | Đặt đáy hộp sát mặt đất và tự nghiêng theo dốc (`Shift` = áp dụng cả frame) |
| **`⊞ Nền`** | `Z` | Bật hoặc tắt lớp mặt đất tham chiếu và lưới ô vuông |
| **`↻ 180°`** | `R` | Lật ngược đầu hộp `180°` (`Shift+R`: `+90°`, `Alt+R`: `-90°`) |
| **`◫ Prior`** | `W` / `Shift+W` | Áp kích thước chuẩn theo nhãn (`Car`, `Bus`, `Truck`, `Pedestrian`...) |
| **`⇄ Track`** | `S` / `Shift+S` | Đồng bộ kích thước `Dài×Rộng×Cao` cho toàn bộ keyframe cùng Tracking ID |
| **`↤ Nối`** | `E` / `Shift+E` | Kéo track về frame hiện tại khi vật thể xuất hiện **sớm hơn** keyframe đầu (VD: track tạo ở frame 26 nhưng frame 24 đã thấy xe): chọn track ở frame 26 → lùi về frame 24 → bấm `E`. Giữ nguyên ID, kích thước & hướng, Undo được (`Shift+E`: chọn ID track) |
| **`✓ QA`** | `I` / `Shift+I` | Nhảy tới Issue / hộp nghi lỗi (`I`); đóng CVAT Issue hoặc tắt lỗi thủ công (`Shift+I`; `Alt+Click` để khôi phục) |
| **`✕ >50m`** | — | Xóa hàng loạt các hộp nằm ngoài bán kính cảnh báo (có xác nhận) |

### Bảng điều khiển bên phải (`Appearance → 3D Pro`)

#### Tab Hiển thị
1. **Cloud, Hình điểm & Kiểu Box**: Chọn cách tô màu điểm (`Màu gốc`, `Trắng`, `Theo chiều cao`), hình dạng điểm, kiểu vẽ cuboid và kéo thanh trượt **Cỡ Pt / Sáng**.
2. **Nền đất giả, Vùng màu 360°, Độ sâu địa hình & Nghiêng theo dốc**:
   - Bật **Nền đất giả** để chọn 4 chế độ màu: **`🎨 Cam 360°`** (tô màu mặt đất tương ứng từng thẻ camera 2D), **`⛰ Lồi lõm (ΔZ)`** (đo độ gồ/trũng địa hình `±0.5m` đã trừ độ dốc chung của mặt đường để nổi rõ vỉa hè, hố trũng mà không bị sọc chéo), **`◎ Cự ly (Xa)`** (thể hiện độ sâu khoảng cách `0–55m`), hoặc **`■ Đơn sắc`**; hỗ trợ bật/tắt lưới ô (`⊞ Ô`), mật độ ô/m, độ mờ (`Mờ`) và nâng hạ `Z+`.
   - Bật **Báo lún đất** để tô màu cảnh báo khi cạnh/góc hộp chìm xuống dưới mặt đường (`> 3 cm`).
   - Bật **Nghiêng theo dốc** để các thao tác `B`, `T`, `W`, `A` tự cân chỉnh độ nghiêng dọc/ngang khớp mặt đường dốc.
3. **Khóa trục X/Y/Z**: Bật tay cầm ngoài cạnh ở góc nhìn `Top / Side / Front`:
   - Kéo theo từng trục riêng biệt, không bị lệch sang trục còn lại.
   - Giữ **`Shift`** để di chuyển tinh mịn `5×`; giữ **`Alt`** khi kéo `Z` để bỏ qua hít mặt đất tạm thời; nhấn **`Esc`** để hủy thao tác kéo.
4. **Hướng & Tạo hộp mới (`Hướng:`)**:
   - Chọn sẵn góc (`0°`, `+90°`, `-90°`, `180°`) hoặc bấm **`⌖ Lấy góc`** từ một hộp chuẩn để mọi hộp tạo mới tự xoay đúng chiều quy định.
   - Tích **`Bám đất khi tạo`** (bật mặc định) để khóa bóng preview sát mặt đất ngay trước khi click (giữ **`Alt`** để đặt tự do trên cao); tùy chọn bật thêm **`Cỡ chuẩn`** (tự áp `L×W×H` theo nhãn) hoặc **`Tự Fit`** ngay khi vừa đặt hộp.

#### Tab `2D` — Chiếu 3D → 2D (CVAT Online & CVAT Local)

- **Chế độ mặc định (Auto 360° — Không cần file calib)**:
  - Mở task CVAT Online hoặc CVAT Local có ảnh camera, khung chiếu 3D → 2D tự bật ngay với nhãn `360·3D+2D` trên góc ảnh (hoặc tự nhường lớp vẽ nếu host đã có overlay 2D sẵn, vẫn giữ tính năng phát sáng & đưa thẻ camera 360° lên đầu).
  - Bật/tắt **`Vòng cự ly 2D`** trong tab **`2D`** để chiếu trực tiếp các vòng khoảng cách (`10/20/30/50m` hoặc bộ bán kính tùy chỉnh) bám mặt đất lên từng ảnh camera 360°.
  - Dùng nút **`◀` / `▶`** ở góc trên khung ảnh (`2°`/lần bấm; `Shift+Click`: `0.5°`, `Alt+Click`: `10°`) hoặc **nhập trực tiếp số độ** vào ô giữa `◀ / ▶` (nháy đúp để reset về `0°`) để xoay khớp góc từng camera, hoặc chỉnh **`Yaw°`**, **`FOV°`**, **`Pitch°`** trong tab **`2D`**.
  - Rê chuột lên ảnh 2D để đánh dấu đối tượng; bấm vào hộp 2D để chọn cuboid 3D hoặc **nháy đúp** để đưa camera 3D tới hộp đó.
- **Nâng cấp bằng calib chính xác theo ống kính (tùy chọn)**:
  - **Cách 1 (Offline trên trình duyệt)**: Mở tab **`2D`** → bấm **`↑ calib.json`** → chọn một hoặc nhiều file hiệu chuẩn camera (`cameras`, `cam_to_velo`, hoặc `cvat-image-meta`).
  - **Cách 2 (Local Calib Server)**: Chạy lệnh dưới đây nếu dự án chia nhiều thư mục sequence (`sequence_01/calib.json`, `sequence_02/calib.json`, ...), sau đó bấm icon extension trên thanh công cụ trình duyệt → **Ping** để kiểm tra kết nối:
    ```bash
    python tools/calib_server.py --data /duong/dan/thu_muc_calib --port 5055
    ```

#### Tab `Log` — Ghi nhận thời gian & Lưu xuống máy local

1. **Bộ đếm thông minh (`Active / Idle / Away`)**: Tự động cộng thời gian tập trung khi bạn đang thao tác trong CVAT, tạm dừng cộng **Active** khi không có tương tác quá ngưỡng (`30s / 60s / 2m / 5m`) hoặc khi chuyển sang tab khác; hỗ trợ nút **Tạm dừng / Tiếp tục** thủ công.
2. **Thống kê hiệu suất trực tiếp & Tăng dung lượng (`unlimitedStorage`)**: Theo dõi số thao tác, số box tạo/sửa/xóa (`+/✎/✕`), thời gian trung bình mỗi frame (`s/f`), tốc độ xử lý (`box/h`); chọn mức lưu **`10k / 50k / 200k / 500k`** sự kiện ngay trong Tab `Log` hoặc Popup.
3. **Lưu thẳng xuống ổ cứng (2 cách) & Xuất phân tích**:
   - **Cách 1 — `📁 Thư mục local` (Không cần chạy server)**: Chọn 1 thư mục trên máy trong Tab `Log` để tự động ghi cập nhật 4 file `cvat3dpro_worklog.json`, `cvat3dpro_sessions.csv`, `cvat3dpro_frames.csv`, `cvat3dpro_events.csv` mỗi 10s.
   - **Cách 2 — `Sync :5055` (Lưu nối đuôi không giới hạn qua Local Server)**: Chạy lệnh dưới đây trên máy rồi tích **`Sync :5055`** để ghi nối đuôi vĩnh viễn vào `events.jsonl` & các file CSV:
     ```bash
     python tools/calib_server.py --log-dir ./cvat3dpro_logs --port 5055
     ```
   - Ngoài ra luôn có 4 nút tải về nhanh: **`↓ JSON`**, **`↓ CSV Log`**, **`↓ Phiên`** và **`↓ Frame`**.

---

## 4. Tổng hợp phím tắt

| Phím tắt | Chức năng |
| :--- | :--- |
| `T` | Fit hộp sát cụm điểm & bám đất |
| `Y` | Căn thẳng góc hướng (Yaw) theo điểm trong hộp |
| `A` / `Shift + A` | Tự đặt box cố định kích thước khớp sát góc chữ L khi tracking / cả frame |
| `B` / `Shift + B` | Bám & nghiêng đáy hộp theo dốc mặt đất / cả frame |
| `Z` | Bật / tắt lớp mặt đất giả |
| `R` / `Shift + R` / `Alt + R` | Xoay hướng hộp `180°` / `+90°` / `-90°` |
| `W` / `Shift + W` | Áp kích thước chuẩn theo nhãn / cả frame |
| `S` / `Shift + S` | Đồng bộ kích thước Track / nhập ID & kích thước |
| `E` / `Shift + E` | Kéo track đã chọn về frame hiện tại (nối track sớm/muộn hơn) / chọn ID track |
| `Alt + C` / `Alt + V` | Sao chép / Dán kích thước `Dài×Rộng×Cao` |
| `I` / `Shift + I` | Nhảy tới lỗi QA / CVAT Issue (`I`) · Đóng Issue hoặc tắt lỗi thủ công (`Shift + I`, giữ nguyên `Q` cho CVAT Occluded) |
| `Shift` (lúc kéo X/Y/Z) | Dịch chuyển tinh mịn `5×` |
| `Alt` (giữ lúc tạo hộp mới) | Tạm bỏ qua khóa bám đất để đặt hộp tự do trên cao |
| `Double-click nút Z` | Chạm đáy hộp xuống mặt đất ngay |

---

## 5. Câu hỏi thường gặp

- **Mở CVAT nhưng chưa thấy bảng `3D Pro`?**
  Mở biểu tượng extension trên thanh công cụ trình duyệt để kiểm tra công tắc **Bật Extension trên CVAT 3D** đã bật và tải lại trang (`F5`) khi đang ở trong giao diện gán nhãn **3D Point Cloud**. Nếu dùng CVAT Local bản tùy biến sẵn UI riêng, bật thêm **Chạy kèm trên CVAT Local tùy biến** trong popup.
- **Khung chiếu `Auto 360°` bị lệch góc so với ảnh camera thực tế?**
  Dùng nút **`◀` / `▶`** (`2°`/bước, `Shift+Click`: `0.5°`, `Alt+Click`: `10°`) hoặc **nhập trực tiếp số độ** ở ô giữa góc trên khung ảnh camera 2D, hay chỉnh **`FOV°` / `Pitch°`** ở tab **`2D`**. Để đạt độ chính xác tuyệt đối theo độ méo ống kính, hãy nạp file `calib.json` qua nút **`↑ calib.json`**.
- **Đã cập nhật bản mới nhưng giao diện vẫn như cũ?**
  Vào `chrome://extensions`, nhấn nút **Reload (↻)** trên **CVAT 3D Pro** rồi tải lại tab CVAT (`F5`).

---

## 6. Góp ý & Báo lỗi

Mọi ý kiến đóng góp, yêu cầu bổ sung tính năng hoặc báo lỗi trong quá trình sử dụng đều rất đáng quý để **CVAT 3D Pro** ngày càng hoàn thiện hơn:

- 💡 **[Đề xuất tính năng / Góp ý cải tiến](https://github.com/Zeus-AIE/cvat-3d-pro-extension/issues/new?template=feature_request.md)** — Chia sẻ nhu cầu thực tế hoặc ý tưởng giúp tăng tốc gán nhãn 3D.
- 🐞 **[Báo lỗi khi sử dụng](https://github.com/Zeus-AIE/cvat-3d-pro-extension/issues/new?template=bug_report.md)** — Gửi mô tả tình huống cùng ảnh chụp màn hình để được hỗ trợ xử lý nhanh.
- 💬 **[Xem các góp ý & thảo luận hiện có](https://github.com/Zeus-AIE/cvat-3d-pro-extension/issues)** — Theo dõi tiến độ xử lý hoặc bình luận thêm ý kiến của bạn.


---

## 7. Phát triển

- **Chạy test**: `node tests/verify_extension.mjs` (tất cả) hoặc `node tests/verify_extension.mjs ground` (chỉ suite có tên chứa `ground`). Các suite nằm trong `tests/suites/*.test.mjs`, dùng chung `tests/_harness.mjs`. GitHub Actions (`.github/workflows/test.yml`) chạy test, kiểm cú pháp và `calib_server.py` mỗi lần push / PR.
- **Sửa phần toán (`page/shared_math.js`)**: file này được ghép tự động từ các phần theo chủ đề trong `page/math/` (mặt đất, chiếu 2D, vùng camera, công cụ box...). Sửa file trong `page/math/` rồi chạy `node tools/build_math.mjs` để ghép lại; CI báo lỗi nếu quên ghép.
- **Bảo mật cầu nối**: trang web chỉ đọc được các khóa `cvat3dpro_*`, chỉ ghi được calib & nhật ký; proxy localhost chỉ tới đúng Calib Server đã cấu hình (`/health`, `/api/vf3d/*`).
