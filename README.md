# CVAT 3D Pro — Chrome / Edge Extension (Manifest V3)

Extension hỗ trợ gán nhãn 3D Point Cloud Cuboid trên CVAT Online & CVAT Local, tập trung vào độ chính xác cao, thao tác mượt 60 FPS không chớp nháy và đồng bộ hóa toàn bộ công cụ theo mặt đất cục bộ.

## Tính năng chính

- **Anti-Flicker GPU Shader cho Point Cloud & Cuboid**:
  - Tuyệt đối không ghi đè `mat.size` hay `geo.attributes.color` của host (tránh xung đột vòng lặp `300ms` trên CVAT Online).
  - Hỗ trợ 6 hình dạng điểm, chỉnh cỡ điểm, nâng sáng phân tầng (`ngoài hộp / trong hộp / đang chọn`), và tô màu theo chiều cao (`Gốc / Trắng / Chiều cao`).
  - **5 kiểu hiển thị Cuboid**: `Khối (box)` · `Khung (wire)` · `8 Góc (corners)` · `Đáy (footprint)` · `Neon (neon)` kèm thanh chỉnh độ sáng `×0.4–2.2`.
- **Mặt đất giả V5 (`🌐 Nền [Z]`)**:
  - Lưới địa hình mật độ cao `127×127` (bán kính `63 m`), lọc đa tỉ lệ loại bỏ gai nhô lên trên cản xe/lề đường mà vẫn giữ sát mặt đường.
  - Tùy chỉnh **màu nền**, **độ mờ**, nút **bật/tắt ô vuông (`⊞ Ô / ☐ Ô`)**, thanh **mật độ lưới (`0.25–4.0 ô/m`)** và đồng bộ dải đường chân trời trên view `Side / Front`.
- **Cảnh báo lún đất (`Báo lún đất`)**:
  - Cắt mặt phẳng thời gian thực (Sutherland-Hodgman) ở cả 3 góc nhìn `Perspective`, `Side`, `Front` để tô riêng phần cuboid bị lún xuống dưới mặt đất giả (`3–12 cm` màu cam, `> 12 cm` màu đỏ rực, viền mực nước và nhãn `⬇ -XXcm`).
- **Khóa trục X / Y / Z tích hợp trên Top / Side / Front (`Khóa trục X/Y/Z`)**:
  - Nút kéo gọn đặt **bên ngoài các cạnh** giúp giữ trống hoàn toàn vùng điểm bên trong box để canh chính xác.
  - Di chuyển đồng bộ 100% khung cuboid cùng 4 chấm đỏ resize và chấm xanh xoay ở 60 FPS; giữ `Shift` để kéo siêu mịn `5×`, hít từ tính mặt đất trên trục `Z` (`Alt` để tạm bỏ qua, nháy đúp `Z` để chạm đất ngay), `Esc` để hủy.
- **Hướng hộp mới theo Guideline (`Hướng:`) & Xoay nhanh**:
  - Tự định hướng ngay lập tức cả khung xem trước lúc vẽ (`DRAW`) lẫn cuboid mới tạo theo góc đặt sẵn (`0° / +90° / -90° / 180°` hoặc lấy trực tiếp từ hộp đang chọn).
  - Phím tắt xoay nhanh: `R` (`180°`), `Shift+R` (`+90°`), `Alt+R` (`-90°`).
- **Bộ công cụ Smart Labeling (hỗ trợ Undo `Ctrl+Z`)**:
  - `🎯 Fit [T]`: Co giãn 6 mặt sát cụm điểm & bám mặt đất V5.
  - `🧭 Yaw [Y]`: Căn góc xoay L-Shape (`±35°`) khớp cạnh xe/tường.
  - `⬇ Đất [B]` / `Shift+B`: Hạ đáy cuboid sát mặt đất giả + `Z+`.
  - `📐 Prior [W]`: Áp kích thước chuẩn theo nhãn (`Car / Truck / Bus / Pedestrian / Motorbike / Bicycle`) và tự bám đất.
  - `Alt+C` / `Alt+V`: Copy / Paste kích thước `L×W×H` (tự bám đất).
  - `🔗 Track Sync [S]`: Đồng bộ kích thước/hướng trong cùng track.
  - `⚡ QA [Q]` & `🗑 >50m`: Rà soát toàn frame (`EMPTY`, `OUT>50m`, `FLOAT`, `SUNK`, `SIZE?`, `OVERLAP`) và dọn hộp ngoài tầm.
- **Tự động thích ứng CVAT Online vs Local**:
  - Tự động ẩn và tắt module chiếu `2D` trên CVAT Online (`cvat.edufun.ai`, `app.cvat.ai`, ...), đồng thời giữ nguyên tính năng nạp `calib.json` offline trên CVAT Local (`localhost` / `127.0.0.1`).

## Cài đặt trên Chrome / Edge

1. Tải hoặc clone repository này về máy.
2. Mở `chrome://extensions` (hoặc `edge://extensions`) → bật **Developer mode**.
3. Chọn **Load unpacked** và trỏ vào thư mục gốc của repository (`cvat-3d-pro-extension`).

## Kiểm thử tự động

Chạy bộ test kiểm tra toàn bộ logic toán học, shader, gizmo, phát hiện lún đất và đồng bộ công cụ (yêu cầu Node.js):

```bash
node tests/verify_extension.mjs
```
