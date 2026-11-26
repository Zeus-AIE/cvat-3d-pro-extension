<div align="center">
  <img src="icons/icon128.png" width="76" height="76" alt="CVAT 3D Pro Icon" />
  <h1>CVAT 3D Pro</h1>
  <p><strong>Extension gán nhãn 3D Point Cloud Cuboid hiệu suất cao cho CVAT (Online &amp; Local)</strong></p>
  <p>
    <code>Manifest V3</code> · <code>Chrome / Edge / Brave</code> · <code>Zero-Flicker GPU Shader</code> · <code>Instant 3D → 2D Projection</code>
  </p>
</div>

---

## Mục lục

1. [Tính năng nổi bật](#1-tính-năng-nổi-bật)
2. [Hướng dẫn cài đặt](#2-hướng-dẫn-cài-đặt)
3. [Cấu hình chiếu 3D → 2D cho CVAT Local](#3-cấu-hình-chiếu-3d--2d-cho-cvat-local)
4. [Hướng dẫn sử dụng chi tiết](#4-hướng-dẫn-sử-dụng-chi-tiết)
5. [Bảng phím tắt](#5-bảng-phím-tắt)
6. [Kiểm thử & Cấu trúc mã nguồn](#6-kiểm-thử--cấu-trúc-mã-nguồn)
7. [Xử lý sự cố thường gặp](#7-xử-lý-sự-cố-thường-gặp)

---

## 1. Tính năng nổi bật

- **Hiển thị Point Cloud & Cuboid mượt theo VSync không chớp nháy**:
  - Patch GPU shader trực tiếp qua vertex attributes riêng (`aC3pColor`, `aPointBoost`) và uniforms, tuyệt đối không ghi đè state render gốc của host.
  - Hỗ trợ **3 chế độ màu Cloud** (`Màu gốc`, `Trắng #FFF`, `Theo chiều cao Z`), **6 hình dạng điểm** (`Vuông`, `Tròn`, `Tròn mờ`, `Thoi`, `Vòng rỗng`, `Dấu cộng`), chỉnh **Cỡ Pt** (`0.5–8×`) và **Sáng** (`0.4–2.2×`) có nâng sáng phân tầng điểm trong box.
  - **5 kiểu hiển thị Cuboid**: `Khối (Chống chớp)`, `Khung dây`, `8 Góc (L)`, `Khung đáy`, `Neon phát sáng`.
- **Mặt đất giả V5 & Lưới ô vuông (`⊞ Nền [Z]`)**:
  - Lưới địa hình mật độ cao `127×127` (bán kính `63 m`), lọc đa tỉ lệ loại bỏ gai nhô từ cản xe/vỉa hè trong khi bám sát mặt đường.
  - Tùy chỉnh màu nền, độ mờ (`0.05–0.95`), bật/tắt lưới ô vuông (`⊞ Ô / ☐ Ô`), chỉnh mật độ lưới (`0.25–4.0 ô/m`), bù cao độ `Z+`, đồng bộ dải chân trời trên `Side` & `Front`.
- **Cảnh báo lún đất theo thời gian thực (`Báo lún đất`)**:
  - Cắt mặt phẳng (Sutherland-Hodgman) ở cả 3 khung nhìn `Perspective`, `Side`, `Front` để tô cảnh báo riêng phần cuboid bị chìm dưới mặt đường (`3–12 cm` cam, `> 12 cm` đỏ, viền mực nước và nhãn `⬇ -XXcm`).
- **Khóa trục X / Y / Z trên Top / Side / Front (`Khóa trục X/Y/Z`)**:
  - Nút kéo gọn đặt **bên ngoài cạnh hộp**, giữ trống hoàn toàn vùng điểm bên trong để canh sát cạnh.
  - Di chuyển đồng bộ khung cuboid cùng 4 chấm đỏ resize và chấm xanh xoay tức thì theo từng khung hình; giữ `Shift` để kéo siêu mịn `5×`, tự hít mặt đất trên trục `Z` (`Alt` để bỏ qua tạm thời, double-click `Z` để chạm đất ngay), `Esc` để hủy kéo.
- **Hướng tạo hộp mới theo Guideline (`Hướng:`) & Xoay nhanh**:
  - Tự xoay khung xem trước (`DRAW`) lẫn cuboid mới tạo theo góc đặt sẵn (`0°`, `+90°`, `-90°`, `180°`, hoặc nhập bất kỳ `-180°..+180°` / lấy góc từ hộp mẫu). Không tác động tới frame cũ hay thao tác Undo/Redo.
- **Bộ công cụ gán nhãn thông minh (hỗ trợ `Ctrl+Z`)**:
  - `⊹ Fit [T]` (lọc voxel 3D liên thông theo không gian, giữ nguyên đầu/đuôi xe buýt/xe tải dài có điểm thưa và đo chiều cao sát mặt đường → nóc), `⌖ Yaw [Y]` (Zhang Closeness bất biến, không bị trôi hướng về phía ego khi bấm lặp lại), `↓ Đất [B / Shift+B]`, `◫ Prior [W]`, `⇄ Track [S]`, `✓ QA [Q]`, `✕ >50m`.
- **Chiếu 3D → 2D tức thì không cần nạp file cho CVAT Local**:
  - Mặc định bật **Auto 360°** tự ước lượng chiếu ngay khi mở job chưa có `calib.json`, đồng bộ tức thì (vẽ lại đồng bộ ngay khi tạo/sửa box và bám nhịp VSync màn hình khi kéo tay cầm — không bị giới hạn tốc độ khung hình) trên cả Camera 2D chính lẫn Gallery; hỗ trợ tinh chỉnh live `Yaw°`, `FOV°`, `Pitch°`.
  - Tự động nâng cấp sang chiếu chính xác khi có file `calib.json` / `cvat-image-meta` (`3×4` extrinsic) hoặc chạy Local Calib Server (`tools/calib_server.py`); tự động ẩn tab `2D` trên CVAT Online.

---

## 2. Hướng dẫn cài đặt

### Yêu cầu
- Trình duyệt nhân Chromium: **Google Chrome**, **Microsoft Edge**, hoặc **Brave** (phiên bản hỗ trợ Manifest V3).

### Các bước cài đặt Extension
1. Tải mã nguồn về máy bằng Git hoặc tải file ZIP từ GitHub rồi giải nén vào một thư mục cố định (không xóa thư mục sau khi nạp):
   ```bash
   git clone https://github.com/Zeus-AIE/cvat-3d-pro-extension.git
   ```
2. Mở trình duyệt và truy cập:
   - Chrome: `chrome://extensions`
   - Edge: `edge://extensions`
3. Bật công tắc **Developer mode** (Chế độ dành cho nhà phát triển) ở góc phải trên.
4. Bấm **Load unpacked** (Tải tiện ích đã giải nén) và chọn thư mục `cvat-3d-pro-extension`.
5. Ghim biểu tượng **CVAT 3D Pro** lên thanh công cụ trình duyệt để bật/tắt nhanh và kiểm tra kết nối Calib Server.
6. Mở trang công việc gán nhãn 3D trên CVAT và tải lại trang (`Ctrl + R` hoặc `F5`). Bảng điều khiển **3D Pro** sẽ tự động xuất hiện ở thanh phải (`Appearance`) và thanh công cụ nổi ở đỉnh khung nhìn **Perspective**.

### Cập nhật phiên bản mới
1. Chạy `git pull` (hoặc giải nén đè phiên bản mới vào cùng thư mục).
2. Vào `chrome://extensions` → bấm nút **Reload (↻)** trên thẻ **CVAT 3D Pro**.
3. Tải lại tab CVAT (`F5`).

---

## 3. Cấu hình chiếu 3D → 2D tức thì trên CVAT Local

Extension đồng bộ **tức thì không cần nạp file** (mọi thay đổi tạo/sửa cuboid trên giao diện 3D được chiếu ngay lên các ảnh Camera 360° ở tab/góc nhìn 2D trong cùng khung hình VSync mà không bị giới hạn tốc độ khung hình):

### Mặc định — Auto 360° (Không cần chuẩn bị file)
- Ngay khi mở task CVAT Local có ảnh camera 360°/đa hướng nhưng chưa có `calib.json`, extension tự bật **Auto 360°** (hiển thị nhãn `360·3D+2D` trên góc ảnh) và chiếu trực tiếp khung 3D lên ảnh camera 2D.
- Mở tab **2D** ở bảng **3D Pro** bên phải để tinh chỉnh trực tiếp **`Yaw°`** (`0° / +90° / -90° / 180°` hoặc nhập tay), **`FOV°`** (`45–145°`), và **`Pitch°`** (`-25°..+25°`) khớp với góc lắp camera thực tế của xe.

### Nâng cấp lên Calib chuẩn theo ống kính (tùy chọn)
Bạn có thể nạp thêm calib thật bất kỳ lúc nào (extension tự nâng cấp từ `Auto 360°` sang `Calib chuẩn`):

#### Cách A — Nạp trực tiếp file `calib.json` trên trình duyệt (Offline, không cần chạy server)
1. Mở tab **2D** ngay trong bảng **3D Pro** ở thanh bên phải.
2. Bấm nút **`↑ calib.json`** và chọn một hoặc nhiều file `.json` hiệu chuẩn (hỗ trợ cả chuẩn `cameras`, `calib`/`cam_to_velo`, và chuẩn **`cvat-image-meta`** ma trận `3×4`).
3. Extension tự lưu cấu hình vào `chrome.storage.local` để dùng cho những lần mở lại.
4. Trên góc phải mỗi khung ảnh Camera 2D sẽ xuất hiện cụm điều khiển **`◎`** (bật/tắt nhanh) và **`3D+2D`** (chuyển đổi giữa `3D+2D` → `3D` → `2D` → `OFF`).

#### Cách B — Chạy Local Calib Server đi kèm (tự động nâng cấp & nạp theo từng Sequence/Frame)
Phù hợp khi dự án có nhiều sequence (`sequence_01/`, `sequence_02/`, ...), mỗi thư mục chứa một file `calib.json`:

1. Chuẩn bị Python 3 (không cần cài thêm thư viện ngoài):
   ```bash
   python tools/calib_server.py --data /duong/dan/thu_muc_du_lieu --port 5055
   ```
   Cấu trúc thư mục dữ liệu hỗ trợ:
   ```text
   thu_muc_du_lieu/
   ├── calib.json                 # (tùy chọn) dùng chung nếu không chia sequence
   ├── sequence_01/calib.json
   └── sequence_02/calib.json
   ```
2. Bấm icon **CVAT 3D Pro** trên thanh trình duyệt → nhấn **Ping** để xác nhận trạng thái **`Sẵn sàng`**.

### Định dạng `calib.json` được hỗ trợ
Hỗ trợ cả hai chuẩn cấu trúc JSON phổ biến (và tên camera dạng số `cam01` hoặc dạng tên `cam_front`, `cam_back_left`, ...):

**Chuẩn 1 (`cameras` — ma trận Extrinsic `T` thế giới → camera & Intrinsic `K`):**
```json
{
  "cameras": {
    "cam01": {
      "K": [[fx, 0, cx], [0, fy, cy], [0, 0, 1]],
      "T": [[r00, r01, r02, tx], [r10, r11, r12, ty], [r20, r21, r22, tz], [0, 0, 0, 1]],
      "D": [k1, k2, p1, p2, k3],
      "size": [1920, 1020]
    }
  }
}
```

**Chuẩn 2 (`calib` — ma trận `cam_to_velo` camera → LiDAR):**
```json
{
  "meta_info": { "image_size": [1920, 1020] },
  "calib": {
    "cam01": {
      "cam_intrinsic": [[fx, 0, cx], [0, fy, cy], [0, 0, 1]],
      "cam_to_velo": [[...], [...], [...], [0, 0, 0, 1]],
      "distortion": [k1, k2, p1, p2, k3]
    }
  }
}
```

> **Lưu ý trên CVAT Online**: Tab **2D** sẽ tự động ẩn để nhường hoàn toàn lớp chiếu 2D gốc của hệ thống, tránh chồng lặp hoặc lệch khung ảnh.

---

## 4. Hướng dẫn sử dụng chi tiết

### Thanh công cụ Perspective Dock (phía trên khung 3D)
- **`⊹ Fit [T]`**: Tự co giãn 6 mặt hộp sát cụm điểm LiDAR bên trong, tự bám & nghiêng theo dốc mặt đường (tự neo mặt gần xe ego nếu vật thể bị khuất đuôi).
- **`⌖ Yaw [Y]`**: Căn góc xoay `Yaw` bám sát cạnh phẳng của vật thể bên trong hộp (ưu tiên điểm bên trong cuboid, không bị hút bởi vòng LiDAR mặt đất hay lề đường xung quanh khi bấm nhiều lần).
- **`↓ Đất [B]`**: Hạ đáy và tự **nghiêng box theo độ dốc/nghiêng ngang mặt đường (`Roll/Pitch`)** để cả 4 góc đáy bám sát mặt đất giả V5 + `Z+`, triệt tiêu lún và hở góc ở đường dốc (`Shift + B` / `Shift + Click` = cả frame). Có thể tắt bật ở checkbox **`Nghiêng theo dốc`**.
- **`⊞ Nền [Z]`**: Bật/tắt nhanh lớp mặt đất giả 3D và lưới ô vuông căn lề đường.
- **`↻ 180° [R]`**: Lật ngược hướng đầu hộp `180°`. Dùng `Shift + R` / `Alt + R` để xoay nhanh `+90°` / `-90°`.
- **`◫ Prior [W]`**: Áp kích thước chuẩn (`Car`, `Pickup`, `Van`, `SUV`, `Truck`, `Bus`, `Pedestrian`, `Motorcycle`, `Bicycle`, `Cone`, `Barrier`) dựa trên nhãn của hộp và tự bám đất (`Shift + W` áp cả frame).
- **`⇄ Track [S]`**: Đồng bộ kích thước `L×W×H` của hộp hiện tại sang tất cả keyframe trong cùng Tracking ID (`Shift + S` để nhập ID hoặc nhập `ID L W H`).
- **`◎ Bắt [E]`**: **Trợ lý Tracking thông minh** — giữ nguyên kích thước `L×W×H`, tự tìm cụm điểm vật thể tương ứng ở lân cận (tự loại bỏ điểm mặt đường, cột cao & các box lân cận đã gán), dịch chuyển + căn góc Yaw + nghiêng bám dốc vào đúng vật thể (`Shift + E` / `Shift + Click` bắt cả frame). Khi bật **`Tự bắt Track`** ở bảng phải, các Track chưa gán keyframe sẽ tự bám theo xe khi chuyển frame kế tiếp.
- **`✓ QA [Q]`**: Rà soát toàn frame để phát hiện hộp rỗng (`EMPTY`), ngoài tầm (`OUT`), lơ lửng (`FLOAT`), lún đất (`SUNK`), kích thước bất thường (`SIZE?`) hoặc chồng lấn (`OVERLAP`), đồng thời nhảy camera tới đối tượng cần kiểm tra tiếp theo.
- **`✕ >50m`**: Xóa hàng loạt cuboid vượt quá bán kính cảnh báo trên frame hiện tại (có hộp thoại xác nhận).

### Bảng điều khiển bên phải (`Appearance` → `3D Pro`)
1. **Cloud & Hình điểm & Kiểu Box**: Đổi màu point cloud, hình dạng điểm và kiểu vẽ cuboid không gây giật màn hình. Nếu dùng màu `Theo chiều cao (Z)`, thanh chú giải `0m → 3.5m+` sẽ hiển thị ngay bên dưới.
2. **Mặt đất giả (`Nền đất giả`)**: Khi bật, bảng mở rộng cho phép chọn màu nhanh hoặc picker tùy ý, bật/tắt lưới ô vuông (`⊞ Ô / ☐ Ô`), chỉnh mật độ lưới (`0.25–4.0 ô/m`), độ mờ (`Mờ`), và bù cao độ (`Z+`). Mọi chỉnh sửa `Z+` đều đồng bộ sang `Fit [T]`, `Đất [B]`, `Prior [W]`, `Báo lún đất` và hít trục `Z`.
3. **Báo lún đất**: Tự động đánh dấu trực quan những phần cuboid bị chìm dưới mặt đường `> 3 cm` ở cả Perspective, Side và Front.
4. **Khóa trục X/Y/Z**: Bật các chấm kéo màu đỏ (`X`), xanh lá (`Y`), xanh dương (`Z`) nằm gọn bên ngoài cạnh khung ở `Top / Side / Front`:
   - Kéo theo một trục duy nhất, không bị lệch trục còn lại do rung chuột.
   - Giữ **`Shift`** trong khi kéo để giảm tốc độ di chuyển `5×` (căn chuẩn đến từng milimet).
   - Khi kéo trục **`Z`**, hộp sẽ tự hít từ tính khi chạm mặt đất (`±3 cm`); giữ **`Alt`** để đi xuyên tự do, hoặc **nháy đúp** vào chấm `Z` để chạm đất ngay lập tức.
   - Nhấn **`Esc`** khi đang kéo để hủy về vị trí ban đầu.
5. **Hướng tạo hộp mới (`Hướng:`)**:
   - Chọn preset **`0°`**, **`+90°`**, **`-90°`**, **`180°`**, nhập góc tùy ý (`-180°..+180°`), hoặc bấm **`⌖ Lấy góc`** từ một hộp chuẩn trên đường.
   - Khi bạn chuyển sang chế độ vẽ mới hoặc tạo hộp mới, hướng đầu xe được xoay sẵn theo Guideline (rất hữu ích khi xe ego di chuyển ngang/vuông góc với hướng Guideline yêu cầu).

---

## 5. Bảng phím tắt

| Phím tắt | Chức năng |
| :--- | :--- |
| `T` | Auto Tight-Fit box sát điểm LiDAR & bám đất |
| `Y` | Căn góc Yaw L-shape theo điểm trong box |
| `B` / `Shift + B` | Bám & nghiêng đáy box sát dốc nền đất / cả frame |
| `E` / `Shift + E` | Bắt Track vào cụm điểm vật thể gần nhất / cả frame |
| `Z` | Bật / tắt mặt đất giả V5 |
| `R` | Lật ngược hướng đầu xe `180°` |
| `Shift + R` / `Alt + R` | Xoay nhanh `+90°` / `-90°` |
| `W` / `Shift + W` | Áp kích thước Prior theo nhãn / cả frame |
| `S` / `Shift + S` | Đồng bộ kích thước Track hiện tại / nhập ID |
| `Q` | Nhảy tới hộp nghi lỗi tiếp theo (QA) |
| `Alt + C` / `Alt + V` | Copy / Paste kích thước `L×W×H` |
| `Shift` (lúc kéo X/Y/Z) | Chế độ kéo siêu mịn `5×` |
| `Double-click Z` | Đặt đáy cuboid sát nền đất ngay |
| `← ↑ → ↓`, `[ ]`, `, .` | Dịch chuyển & xoay tinh trên Front View (khi host chưa có) |

---

## 6. Kiểm thử & Cấu trúc mã nguồn

```text
cvat-3d-pro-extension/
├── manifest.json              # Manifest V3
├── background.js              # Local Calib Bridge proxy (:5055)
├── content.js                 # Relay giữa MAIN world & chrome.storage
├── popup.html / .css / .js    # Popup cài đặt & kiểm tra Calib Server
├── icons/                     # Icon extension (16 / 48 / 128 px)
├── page/
│   ├── shared_math.js         # Toán 3D, L-shape Yaw, mặt đất V5, chiếu 3D→2D
│   ├── cvat_bridge.js         # Bridge Redux store & live Three.js mesh CVAT
│   ├── cuboid_fx.js           # Anti-flicker cuboid, brightness & 5 kiểu box
│   ├── point_cloud_fx.js      # Single-pass GPU shader & lưới mặt đất V5
│   ├── ortho_gizmo.js         # Khóa trục X/Y/Z ngoài cạnh trên Top/Side/Front
│   ├── overlay3d_hud.js       # Range Rings, khoảng cách, cảnh báo lún đất
│   ├── projection2d_overlay.js# Chiếu 3D→2D offline/local + Gallery modal
│   ├── smart_tools.js         # Fit, Yaw, Prior, Track Sync, QA, Auto-Orient
│   ├── keyboard_nudge.js      # Bộ phím tắt thao tác nhanh
│   ├── ui_panel.js            # Thanh công cụ Perspective & bảng Sidebar
│   ├── ui_styles.css          # Stylesheet cô lập namespace `.cvat3dpro-*`
│   └── main.js                # Điều phối vòng đời Extension trên CVAT 3D
├── tools/
│   └── calib_server.py        # HTTP server nhẹ cấp calib.json cho CVAT Local
└── tests/
    └── verify_extension.mjs   # Bộ kiểm thử tự động (Node.js)
```

Chạy toàn bộ bộ kiểm thử tự động (yêu cầu Node.js `>= 18` và Python 3):

```bash
node tests/verify_extension.mjs
python -m py_compile tools/calib_server.py
```

---

## 7. Xử lý sự cố thường gặp

- **Không thấy bảng `3D Pro` sau khi cài**: Kiểm tra công tắc **Bật Extension trên CVAT 3D** trong popup, đảm bảo bạn đang mở Job dạng **3D (`Point Cloud`)**, rồi tải lại trang (`F5`). Nếu đang chạy CVAT Local bản tự build có UI tùy biến, hãy bật thêm tùy chọn **Chạy kèm trên CVAT Local tùy biến** trong popup.
- **Mục chiếu `2D` không hiện trên CVAT Local**: Xác nhận đang truy cập qua `http://localhost` hoặc `http://127.0.0.1` / mạng LAN, đã nạp `calib.json` trong tab **2D** hoặc đang chạy `tools/calib_server.py` (trạng thái **`Sẵn sàng`** trong popup), và tên camera trong file calib khớp với tên ảnh camera của job (`cam01`, `cam_front`, ...).
- **Cập nhật code xong nhưng chưa thấy thay đổi**: Nhớ bấm **Reload (↻)** tại `chrome://extensions` trước khi tải lại tab CVAT.
