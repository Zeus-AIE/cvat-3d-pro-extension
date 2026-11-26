# CVAT 3D Pro Extension — Debug Log (Chống lặp lại lỗi cũ)

Tài liệu này ghi nhận chi tiết từng lần sửa lỗi chớp nháy trên `https://cvat.edufun.ai/` để tuyệt đối không lặp lại các giả định sai cũ.

---

## Tóm tắt diễn biến các lần trước (KHÔNG ĐI THEO LỐI CŨ)

| Lần | Giả định cũ | Thứ đã sửa | Vì sao vẫn chớp |
| --- | --- | --- | --- |
| **1** | Nghĩ cuboid bị Z-fighting khi resize | Bật `depthWrite = false`, `polygonOffset = (1,1)` trên cuboid + throttle `180ms` lúc drag | Thực tế người dùng nhìn **points** bị chớp khi đổi thông số (`Cỡ Pt`, v.v.), không phải do mặt cuboid |
| **2** | Nghĩ `cuboid_fx.js` và `ui_panel.js` gây nhấp nháy | Gỡ `needsUpdate = true` mỗi frame trên cuboid & cập nhật slider `{ fromSlider: true }` tại chỗ | `point_cloud_fx.js` vẫn tạo overlay trùng tọa độ và vẫn ghi đè `mat.size` |
| **3** | Nghĩ overlay `cvat3dpro_hl_inside/selected` gây Z-fighting | Gỡ 2 overlay trùng tọa độ, vá `PointsMaterial` qua `onBeforeCompile`, giữ `aPointBoost` | **`point_cloud_fx.js` vẫn ghi `mat.size = origSize * mul` và vẫn ghi vào `geo.attributes.color`** |

---

## Nguyên nhân gốc rễ ĐÃ CHỨNG MINH trực tiếp từ `cvat.edufun.ai`

Khi tải và giải mã trực tiếp bundle thật của host tại `https://cvat.edufun.ai/assets/plugin_1.08b2da6525a03e18f13d.min.js` (dòng `127–199`), host đang chạy vòng lặp **`window.setInterval(e, 300)`** gọi hàm `X(canvas, l)` liên tục trên mọi Job 3D:

```js
// Code gốc của cvat.edufun.ai (plugin_1, chạy mỗi 300ms):
const u = child.material;
if (u && typeof u.size === "number") {
  Y.has(u) || Y.set(u, u.size);          // Cache size gốc: 0.05 (persp) / 0.5 (ortho)
  const target = Y.get(u) * (a / 100);   // Mặc định a = 100 -> 0.05 / 0.5
  u.size !== target && (u.size = target); // GHI ĐÈ mat.size VỀ 0.05 MỖI 300ms!
}
```

- Extension trước đó ghi `mat.size = 0.05 * 4.5` trong `requestAnimationFrame` (~16ms/lần), còn `plugin_1` của host **kéo `mat.size` tụt về `0.05` mỗi `300ms`** -> Điểm bị co giãn chớp nháy liên tục ở tần số `~3.3 Hz`!
- Tương tự, `plugin_1` cũng giữ WeakMap `H`/`K` cho `geo.attributes.color` và có thể ghi đè buffer màu của Three.js khi plugin host đồng bộ.

---

## Kiến trúc bắt buộc (BẤT BIẾN — KHÔNG BAO GIỜ VI PHẠM)

Trong [point_cloud_fx.js](page/point_cloud_fx.js):
1. **TUYỆT ĐỐI KHÔNG BAO GIỜ ghi** vào `mat.size`, `mat.vertexColors`, `mat.color`, hoặc `geo.attributes.color`.
2. **Toàn bộ phóng to/thu nhỏ điểm, đổi màu (`Gốc / Trắng / Chiều cao`), độ sáng phân tầng và 6 hình dạng điểm** phải nằm hoàn toàn trong:
   - Vertex attribute riêng của extension: `aC3pColor` (`vec3`) và `aPointBoost` (`float`: `0` ngoài box, `1` trong box, `2` trong box đang chọn).
   - Shader uniform riêng của extension: `uPointSizeMul`, `uUseCustomColor`, `uPointShape`, `uHighlightOn`, `uOutGain`, `uInGain`, `uSelGain`, `uBaseLift`.
3. Kiểm tra tự động bắt buộc bằng test giả lập đúng vòng lặp `300ms` của `plugin_1` trong [verify_extension.mjs](tests/verify_extension.mjs): khẳng định `mat.size` không bao giờ bị đụng chạm và `geo.attributes.color.uploads === 0`.

---

## Lỗi lệch ảnh Camera 2D (`CAM_BACK`, `CAM_BACK_LEFT`, `CAM_BACK_RIGHT`)

### Nguyên nhân gốc rễ đã xác minh từ bundle `cvat-ui.8ca8c4514e9811c11ff5.min.js`
- CVAT bọc mỗi camera 2D trong `.cvat-context-image-wrapper { width: 100%; height: 100%; display: flex; justify-content: center; }` và đặt CSS `.cvat-context-image-wrapper > canvas { position: relative; top: calc(50% + 16px); transform: translateY(-50%); width: 100%; height: calc(100% - 32px); }`.
- Selector `.cvat-context-image-wrapper > canvas` có specificity `(0, 1, 1)`, cao hơn `.cvat3dpro-proj2d-canvas` `(0, 1, 0)`. Khi [projection2d_overlay.js](page/projection2d_overlay.js) tạo thêm `<canvas class="cvat3dpro-proj2d-canvas">` làm phần tử con trực tiếp bên trong `wrapper` (dù chưa có `calib.json`), canvas overlay bị kéo vào flex row với `position: relative; width: 100%`, đẩy cả `origCanvas` (và `cvat-cuboid-projection-overlay` của host) lệch sang trái tràn sang khung 3D Perspective.
- Ngoài ra `origCanvas.offsetTop` không tính `transform: translateY(-50%)`, nên tọa độ `top` của overlay khi bật offline `calib.json` cũng bị lệch dọc theo chiều cao.

### Kiến trúc bắt buộc (BẤT BIẾN)
1. Trong [ui_styles.css](page/ui_styles.css): `.cvat-context-image-wrapper > canvas.cvat3dpro-proj2d-canvas, canvas.cvat3dpro-proj2d-canvas` phải dùng `position: absolute !important; transform: none !important; margin: 0 !important;` để không bao giờ chen vào flex flow.
2. Trong [projection2d_overlay.js](page/projection2d_overlay.js):
   - Khi `!camsMap || mode === 'off' || !camCal`: tuyệt đối không chèn `canvas.cvat3dpro-proj2d-canvas` (và gỡ bỏ nếu đã tồn tại), giữ nguyên 100% DOM gốc của `cvat.edufun.ai`.
   - Khi có calib & cần vẽ: luôn căn theo `getBoundingClientRect()` so với `offsetParent` (tính cả `clientLeft/Top` và `scrollLeft/Top`), đồng thời loại trừ cả `.cvat-cuboid-projection-overlay` của host khi tìm `origCanvas`.
