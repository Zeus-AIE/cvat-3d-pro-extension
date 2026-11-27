/* CVAT 3D Pro UI Panel & Perspective Action Dock (MAIN world)
 * - Compact Tabbed 3D Pro Panel inside .cvat-objects-appearance-content ('Hiển thị' | '2D')
 * - Floating Dark-Glass Action Dock anchored top-center of .cvat-canvas3d-perspective
 * - Floating Toast pill directly under the dock (never bloats the sidebar)
 * - In-place slider updates (zero DOM wipe / zero WebGL flicker)
 */
(() => {
  const M = window.__CVAT3DPRO_MATH__;
  const B = window.__CVAT3DPRO_BRIDGE__;
  if (!M || !B) return;

  const DOCK_COLLAPSE_KEY = 'cvat3dpro_dock_collapsed';
  let activeStore = null;
  let editingRings = false;
  let drawerOpen = false;
  let sidebarTab = 'display'; // 'display' | 'proj2d'
  let dockCollapsed = false;
  try {
    dockCollapsed = window.localStorage.getItem(DOCK_COLLAPSE_KEY) === '1';
  } catch {
    dockCollapsed = false;
  }
  let calibFileInput = null;
  let lastMountHost = null;
  let lastDockHost = null;
  let lastHostSig = '';
  let toastClearTimer = null;

  function ensureHiddenFileInput() {
    if (calibFileInput) return calibFileInput;
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.json,application/json';
    inp.multiple = true;
    inp.style.display = 'none';
    inp.setAttribute('aria-label', 'Chọn file calib.json');
    inp.addEventListener('change', async () => {
      if (inp.files && inp.files.length && window.__CVAT3DPRO_PROJ2D__) {
        const res = await window.__CVAT3DPRO_PROJ2D__.importCalibFiles(inp.files);
        if (!res) {
          window.alert('Không đọc được file calib.json (cần chuẩn { cameras: { T, K, D } } hoặc { calib: { cam_to_velo, cam_intrinsic } }).');
        }
        rerenderPanels();
      }
      inp.value = '';
    });
    document.body.appendChild(inp);
    calibFileInput = inp;
    return inp;
  }

  function applyCompactBodyClass() {
    const s = B.getSettings();
    document.body.classList.toggle('cvat3dpro-compact-ui', Boolean(s.compactSidebar));
  }

  function isHostAppearanceVisible() {
    const appBody = document.querySelector('.cvat-objects-appearance-content');
    return Boolean(appBody && appBody.offsetParent !== null && appBody.getBoundingClientRect().height > 10);
  }

  function buildPanelDom(inDarkDrawer = false) {
    const s = B.getSettings();
    const host = B.detectHostAppearanceFeatures();
    const hideProj2D = typeof B.isCvatOnlineHost === 'function' && B.isCvatOnlineHost();
    if (hideProj2D && sidebarTab === 'proj2d') {
      sidebarTab = 'display';
    }
    const proj = !hideProj2D ? window.__CVAT3DPRO_PROJ2D__ : null;
    const projMode = proj ? proj.getProjMode() : '3d+2d';
    const calSum = proj ? proj.getCalibSummary() : { loaded: false, seqCount: 0, camCount: 0 };

    const root = document.createElement('div');
    root.className = 'cvat3dpro-panel';

    // Compact Header: [3D Pro]  ([Hiển thị | 2D •] on local)  [↺]
    const hdr = document.createElement('div');
    hdr.className = 'cvat3dpro-hdr-bar';

    const brand = document.createElement('span');
    brand.className = 'cvat3dpro-brand-pill';
    brand.textContent = '3D Pro';

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'cvat3dpro-reset-mini';
    resetBtn.title = 'Khôi phục mặc định 3D Pro';
    resetBtn.setAttribute('aria-label', 'Khôi phục mặc định 3D Pro');
    resetBtn.textContent = '↺';
    resetBtn.addEventListener('click', () => {
      B.resetSettings();
      rerenderPanels();
    });

    if (!hideProj2D) {
      const tabWrap = document.createElement('div');
      tabWrap.className = 'cvat3dpro-tabs';
      tabWrap.setAttribute('role', 'tablist');
      tabWrap.setAttribute('aria-label', 'Nhóm điều khiển 3D Pro');

      const mkTab = (id, label, showDot = false) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `cvat3dpro-tab-btn${sidebarTab === id ? ' active' : ''}`;
        btn.setAttribute('role', 'tab');
        btn.setAttribute('aria-selected', sidebarTab === id ? 'true' : 'false');
        btn.textContent = label;
        if (showDot) {
          const dot = document.createElement('span');
          dot.className = `cvat3dpro-dot${calSum.loaded ? ' ok' : ''}`;
          dot.title = calSum.loaded ? 'Đã nạp calib.json offline' : 'Chưa nạp calib offline';
          btn.appendChild(dot);
        }
        btn.addEventListener('click', () => {
          sidebarTab = id;
          rerenderPanels();
        });
        return btn;
      };
      tabWrap.append(mkTab('display', 'Hiển thị'), mkTab('proj2d', '2D', true));
      hdr.append(brand, tabWrap, resetBtn);
    } else {
      hdr.append(brand, resetBtn);
    }
    root.appendChild(hdr);

    const makeChk = (label, key, title) => {
      const lbl = document.createElement('label');
      lbl.className = 'cvat3dpro-chk';
      lbl.title = title || '';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = Boolean(s[key]);
      cb.setAttribute('aria-label', label);
      cb.addEventListener('change', () => B.updateSettings({ [key]: cb.checked }));
      const sp = document.createElement('span');
      sp.textContent = label;
      lbl.append(cb, sp);
      return lbl;
    };

    const makeSelectEl = ({ role, ariaLabel, title, value, options, onChange }) => {
      const sel = document.createElement('select');
      sel.className = 'cvat3dpro-select';
      if (role) sel.dataset.role = role;
      if (ariaLabel) sel.setAttribute('aria-label', ariaLabel);
      if (title) sel.title = title;
      options.forEach(([optVal, optLabel, optTip]) => {
        const opt = document.createElement('option');
        opt.value = optVal;
        opt.textContent = optLabel;
        if (optTip) opt.title = optTip;
        sel.appendChild(opt);
      });
      sel.value = value;
      sel.addEventListener('change', () => onChange(sel.value));
      return sel;
    };

    function makeSliderStepperRow(cfg) {
      const row = document.createElement('div');
      row.className = 'cvat3dpro-row';
      const lbl = document.createElement('span');
      lbl.className = 'cvat3dpro-row-label';
      lbl.textContent = cfg.label;

      const slider = document.createElement('input');
      slider.type = 'range';
      slider.className = 'cvat3dpro-slider';
      slider.dataset.role = cfg.sliderRole;
      slider.setAttribute('aria-label', cfg.ariaLabel);
      slider.min = String(cfg.min);
      slider.max = String(cfg.max);
      slider.step = String(cfg.sliderStep);
      if (cfg.title) slider.title = cfg.title;
      slider.value = String(cfg.initialValue);

      const stepper = document.createElement('div');
      stepper.className = 'cvat3dpro-stepper';

      const decBtn = document.createElement('button');
      decBtn.type = 'button';
      decBtn.className = 'cvat3dpro-step-btn';
      decBtn.textContent = '−';
      decBtn.setAttribute('aria-label', `Giảm ${cfg.ariaLabel}`);
      decBtn.title = `Giảm ${cfg.clickStep} (Shift+Click: ${cfg.shiftStep})`;

      const numInput = document.createElement('input');
      numInput.type = 'number';
      numInput.className = 'cvat3dpro-step-input';
      numInput.dataset.role = cfg.inputRole;
      numInput.setAttribute('aria-label', `Nhập trực tiếp ${cfg.ariaLabel}`);
      numInput.min = String(cfg.min);
      numInput.max = String(cfg.max);
      numInput.step = 'any';
      numInput.inputMode = 'decimal';
      numInput.title = `Nhập số (${cfg.min}–${cfg.max}) rồi Enter`;
      numInput.value = String(Math.round(cfg.initialValue * 100) / 100);

      const incBtn = document.createElement('button');
      incBtn.type = 'button';
      incBtn.className = 'cvat3dpro-step-btn';
      incBtn.textContent = '+';
      incBtn.setAttribute('aria-label', `Tăng ${cfg.ariaLabel}`);
      incBtn.title = `Tăng ${cfg.clickStep} (Shift+Click: ${cfg.shiftStep})`;

      const clampRound = (raw) => {
        const clamped = Math.max(cfg.min, Math.min(cfg.max, raw));
        return Math.round(clamped * 100) / 100;
      };

      const commitValue = (nextVal, updateInputText) => {
        const val = clampRound(nextVal);
        slider.value = String(val);
        if (updateInputText) numInput.value = String(val);
        B.updateSettings({ ...(cfg.extraPatch || {}), [cfg.settingKey]: val }, { fromSlider: true });
      };

      slider.addEventListener('input', () => {
        const raw = Number(slider.value);
        if (Number.isFinite(raw)) commitValue(raw, true);
      });

      decBtn.addEventListener('click', (ev) => {
        const delta = ev.shiftKey ? cfg.shiftStep : cfg.clickStep;
        const cur = Number.isFinite(Number(numInput.value)) ? Number(numInput.value) : Number(slider.value);
        commitValue((Number.isFinite(cur) ? cur : cfg.fallbackValue) - delta, true);
      });

      incBtn.addEventListener('click', (ev) => {
        const delta = ev.shiftKey ? cfg.shiftStep : cfg.clickStep;
        const cur = Number.isFinite(Number(numInput.value)) ? Number(numInput.value) : Number(slider.value);
        commitValue((Number.isFinite(cur) ? cur : cfg.fallbackValue) + delta, true);
      });

      numInput.addEventListener('input', () => {
        const rawStr = numInput.value.trim();
        if (!rawStr) return;
        const parsed = Number(rawStr);
        if (Number.isFinite(parsed)) {
          commitValue(parsed, false);
        }
      });

      const finalizeTyped = () => {
        const parsed = Number(numInput.value.trim());
        if (Number.isFinite(parsed) && numInput.value.trim() !== '') {
          commitValue(parsed, true);
        } else {
          const cur = Number(slider.value);
          numInput.value = String(Number.isFinite(cur) ? clampRound(cur) : cfg.fallbackValue);
        }
      };

      numInput.addEventListener('change', finalizeTyped);
      numInput.addEventListener('blur', finalizeTyped);
      numInput.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          finalizeTyped();
          numInput.blur();
        }
      });

      stepper.append(decBtn, numInput, incBtn);
      row.append(lbl, slider, stepper);
      return row;
    }

    if (!hideProj2D && sidebarTab === 'proj2d') {
      // Tab 2: 2D Calibration & Projection Mode
      const calibSrc = proj && typeof proj.getCalibSource === 'function' ? proj.getCalibSource() : (calSum.loaded ? 'exact' : 'none');

      const modeRow = document.createElement('div');
      modeRow.className = 'cvat3dpro-row';
      const modeLbl = document.createElement('span');
      modeLbl.className = 'cvat3dpro-row-label';
      modeLbl.textContent = 'Chiếu:';

      const modeSelect = makeSelectEl({
        role: 'proj-mode-select',
        ariaLabel: 'Chế độ chiếu 3D sang 2D',
        title: 'Chọn chế độ chiếu khung 3D lên camera 2D',
        value: projMode,
        options: [
          ['3d+2d', '3D + 2D (Đầy đủ)'],
          ['3d', 'Chỉ khung 3D'],
          ['2d', 'Chỉ hộp 2D'],
          ['off', 'Tắt chiếu 2D'],
        ],
        onChange: (mv) => {
          if (proj) {
            proj.setProjMode(mv);
            rerenderPanels();
          }
        },
      });
      modeRow.append(modeLbl, modeSelect);
      root.appendChild(modeRow);

      if (!host.hasSelectedOnly) {
        const selRow = document.createElement('div');
        selRow.className = 'cvat3dpro-row';
        selRow.appendChild(makeChk('Selected 2D', 'projectSelectedOnly', 'Chỉ chiếu hộp 3D đang chọn lên camera 2D'));
        root.appendChild(selRow);
      }

      const focusRow = document.createElement('div');
      focusRow.className = 'cvat3dpro-row';
      focusRow.append(
        makeChk('Phát sáng khung', 'highlightActiveCameraCard', 'Làm nổi bật viền & nhãn ở khung ảnh 360° có chứa cuboid đang chọn'),
        makeChk('Đưa lên đầu', 'autoFocusActiveCamera', 'Tự chuyển hoặc hoán đổi khung ảnh 360° nhìn rõ cuboid nhất lên vị trí đầu tiên'),
      );
      root.appendChild(focusRow);

      const calRow = document.createElement('div');
      calRow.className = 'cvat3dpro-row';
      const calLeft = document.createElement('div');
      calLeft.className = 'cvat3dpro-inline';

      const calibBtn = document.createElement('button');
      calibBtn.type = 'button';
      calibBtn.className = 'cvat3dpro-tag-btn';
      calibBtn.title = 'Nạp 1 hoặc nhiều file calib.json / cvat-image-meta để chiếu chính xác theo ống kính';
      calibBtn.textContent = '↑ calib.json';
      calibBtn.addEventListener('click', () => ensureHiddenFileInput().click());
      calLeft.appendChild(calibBtn);

      if (calSum.loaded) {
        const clrBtn = document.createElement('button');
        clrBtn.type = 'button';
        clrBtn.className = 'cvat3dpro-tag-btn';
        clrBtn.title = 'Xóa cache calib.json đã nạp';
        clrBtn.setAttribute('aria-label', 'Xóa cache calib');
        clrBtn.textContent = '✕';
        clrBtn.addEventListener('click', async () => {
          if (proj) {
            await proj.clearCalibStore();
            rerenderPanels();
          }
        });
        calLeft.appendChild(clrBtn);
      }

      const calibStatus = document.createElement('span');
      if (calSum.loaded || calibSrc === 'exact') {
        calibStatus.className = 'cvat3dpro-calib-pill is-exact';
        calibStatus.textContent = calSum.seqCount > 0 ? `Calib chuẩn (${calSum.seqCount} seq)` : 'Calib chuẩn';
      } else if (calibSrc === 'auto360' || s.auto360Fallback !== false) {
        calibStatus.className = 'cvat3dpro-calib-pill is-auto';
        calibStatus.textContent = 'Auto 360°';
      } else {
        calibStatus.className = 'cvat3dpro-calib-pill is-off';
        calibStatus.textContent = 'Chưa bật';
      }
      calRow.append(calLeft, calibStatus);
      root.appendChild(calRow);

      const autoRow = document.createElement('div');
      autoRow.className = 'cvat3dpro-row';
      autoRow.appendChild(makeChk('Auto 360° (không cần file)', 'auto360Fallback', 'Tự ước lượng chiếu 3D→2D tức thì khi chưa có calib.json / Server'));
      root.appendChild(autoRow);

      if (s.auto360Fallback !== false && !calSum.loaded && calibSrc !== 'exact') {
        const autoPanel = document.createElement('div');
        autoPanel.className = 'cvat3dpro-auto360-panel';

        const yawRow = document.createElement('div');
        yawRow.className = 'cvat3dpro-row';
        const yawLbl = document.createElement('span');
        yawLbl.className = 'cvat3dpro-row-label';
        yawLbl.textContent = 'Yaw°:';
        const presets = document.createElement('div');
        presets.className = 'cvat3dpro-yaw-presets';
        const curAutoYaw = M.normalizeYawDeg(s.auto360YawOffsetDeg || 0);
        [0, 90, -90, 180].forEach((deg) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `cvat3dpro-yaw-preset${Math.abs(curAutoYaw - deg) < 0.05 ? ' active' : ''}`;
          btn.dataset.autoYawPreset = String(deg);
          btn.textContent = `${deg > 0 ? `+${deg}` : deg}°`;
          btn.title = `Bù hướng Yaw Auto 360°: ${deg}°`;
          btn.addEventListener('click', () => {
            B.updateSettings({ auto360YawOffsetDeg: deg }, { fromSlider: true });
          });
          presets.appendChild(btn);
        });
        const yawInput = document.createElement('input');
        yawInput.type = 'number';
        yawInput.className = 'cvat3dpro-step-input';
        yawInput.dataset.role = 'auto360-yaw-input';
        yawInput.setAttribute('aria-label', 'Bù góc Yaw Auto 360 độ');
        yawInput.min = '-180';
        yawInput.max = '180';
        yawInput.step = 'any';
        yawInput.value = String(curAutoYaw);
        const commitYaw = () => {
          const raw = Number(yawInput.value.trim());
          if (Number.isFinite(raw)) {
            const norm = M.normalizeYawDeg(raw);
            yawInput.value = String(norm);
            B.updateSettings({ auto360YawOffsetDeg: norm }, { fromSlider: true });
          } else {
            yawInput.value = String(M.normalizeYawDeg(B.getSettings().auto360YawOffsetDeg || 0));
          }
        };
        yawInput.addEventListener('change', commitYaw);
        yawInput.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter') {
            ev.preventDefault();
            commitYaw();
            yawInput.blur();
          }
        });
        yawRow.append(yawLbl, presets, yawInput);

        autoPanel.append(
          yawRow,
          makeSliderStepperRow({
            label: 'FOV°:',
            ariaLabel: 'Góc mở FOV Auto 360 độ',
            settingKey: 'auto360FovDeg',
            sliderRole: 'auto360-fov-slider',
            inputRole: 'auto360-fov-input',
            min: 45,
            max: 145,
            sliderStep: 1,
            clickStep: 5,
            shiftStep: 10,
            initialValue: Number(s.auto360FovDeg || 90),
            fallbackValue: 90,
            title: 'Chỉnh FOV ống kính ước lượng (45°–145°)',
          }),
          makeSliderStepperRow({
            label: 'Pitch°:',
            ariaLabel: 'Góc ngẩng Pitch Auto 360 độ',
            settingKey: 'auto360PitchDeg',
            sliderRole: 'auto360-pitch-slider',
            inputRole: 'auto360-pitch-input',
            min: -25,
            max: 25,
            sliderStep: 0.5,
            clickStep: 1,
            shiftStep: 5,
            initialValue: Number(s.auto360PitchDeg || 0),
            fallbackValue: 0,
            title: 'Chỉnh góc ngẩng / chúi camera (-25°..+25°)',
          }),
        );
        const camOffsetCount = s.auto360CamOffsets && typeof s.auto360CamOffsets === 'object'
          ? Object.keys(s.auto360CamOffsets).length
          : 0;
        const hasAutoAdjustments = Math.abs(Number(s.auto360YawOffsetDeg) || 0) >= 0.05
          || Math.abs((Number(s.auto360FovDeg) || 90) - 90) >= 0.05
          || Math.abs(Number(s.auto360PitchDeg) || 0) >= 0.05
          || camOffsetCount > 0;
        if (hasAutoAdjustments) {
          const rstRow = document.createElement('div');
          rstRow.className = 'cvat3dpro-row';
          const rstBtn = document.createElement('button');
          rstBtn.type = 'button';
          rstBtn.className = 'cvat3dpro-tag-btn';
          rstBtn.textContent = '↺ Đặt lại góc 360°';
          rstBtn.title = 'Đưa toàn bộ góc bù Yaw, FOV, Pitch và từng camera về mặc định';
          rstBtn.addEventListener('click', () => {
            B.updateSettings({
              auto360YawOffsetDeg: 0,
              auto360FovDeg: 90,
              auto360PitchDeg: 0,
              auto360CamOffsets: {},
            });
          });
          rstRow.appendChild(rstBtn);
          autoPanel.appendChild(rstRow);
        }
        root.appendChild(autoPanel);
      }

      const hint = document.createElement('div');
      hint.className = 'cvat3dpro-hint-txt';
      hint.textContent = 'Đồng bộ tức thì ngay khi vẽ hoặc kéo cuboid. Chưa có calib vẫn chiếu bằng Auto 360°; nạp calib.json hoặc chạy :5055 để khớp ống kính thật.';
      root.appendChild(hint);
    } else {
      // Tab 1 (Default): Clean Display & Visibility Controls using compact <select> dropdowns
      const colorMode = s.pointColorMode || (s.whitePointCloud ? 'white' : 'original');
      const colorRow = document.createElement('div');
      colorRow.className = 'cvat3dpro-row';
      const colorLbl = document.createElement('span');
      colorLbl.className = 'cvat3dpro-row-label';
      colorLbl.textContent = 'Cloud:';

      const bar = document.createElement('div');
      bar.className = 'cvat3dpro-height-bar';
      bar.dataset.role = 'height-bar';
      bar.style.display = colorMode === 'height' ? 'flex' : 'none';
      const lMin = document.createElement('span');
      lMin.textContent = '0m';
      const grad = document.createElement('span');
      grad.className = 'cvat3dpro-height-grad';
      const lMax = document.createElement('span');
      lMax.textContent = '3.5m+';
      bar.append(lMin, grad, lMax);

      const colorSelect = makeSelectEl({
        role: 'cloud-select',
        ariaLabel: 'Chế độ màu Point Cloud',
        title: 'Chọn cách tô màu point cloud',
        value: colorMode,
        options: [
          ['original', 'Màu gốc (Intensity)'],
          ['white', 'Trắng (#FFF)'],
          ['height', 'Theo chiều cao (Z)'],
        ],
        onChange: (mVal) => {
          bar.style.display = mVal === 'height' ? 'flex' : 'none';
          B.updateSettings({ pointColorMode: mVal, whitePointCloud: mVal === 'white' }, { fromSlider: true });
        },
      });
      colorRow.append(colorLbl, colorSelect);
      root.append(colorRow, bar);

      // 2-column compact <select> grid: Hình điểm | Kiểu Box
      const selGrid = document.createElement('div');
      selGrid.className = 'cvat3dpro-select-grid';

      const ptShapeField = document.createElement('div');
      ptShapeField.className = 'cvat3dpro-field';
      const ptShapeLbl = document.createElement('span');
      ptShapeLbl.className = 'cvat3dpro-field-label';
      ptShapeLbl.textContent = 'Hình điểm';
      const ptShapeSel = makeSelectEl({
        role: 'pt-shape-select',
        ariaLabel: 'Hình dạng điểm Point Cloud',
        title: 'Đổi hình dạng điểm LiDAR trên GPU',
        value: s.pointShape || 'square',
        options: [
          ['square', '■ Vuông'],
          ['circle', '● Tròn'],
          ['soft', '◎ Tròn mờ'],
          ['diamond', '◆ Hình thoi'],
          ['ring', '○ Vòng rỗng'],
          ['cross', '✚ Dấu cộng'],
          ['heart', '♥ Trái tim'],
          ['heartRing', '♡ Tim rỗng'],
          ['star', '★ Ngôi sao'],
          ['triangle', '▲ Tam giác'],
          ['pentagon', '⬟ Ngũ giác'],
          ['hexagon', '⬢ Lục giác'],
          ['squareRing', '□ Vuông rỗng'],
          ['bullseye', '◉ Bia tròn'],
          ['xmark', '✖ Dấu nhân'],
          ['flower', '✿ Bông hoa'],
          ['clover', '♣ Cỏ 4 lá'],
          ['sparkle', '✦ Lấp lánh'],
        ],
        onChange: (psVal) => {
          B.updateSettings({ pointShape: psVal }, { fromSlider: true });
        },
      });
      ptShapeField.append(ptShapeLbl, ptShapeSel);

      const styleField = document.createElement('div');
      styleField.className = 'cvat3dpro-field';
      const styleLbl = document.createElement('span');
      styleLbl.className = 'cvat3dpro-field-label';
      styleLbl.textContent = 'Kiểu Box';
      const styleSel = makeSelectEl({
        role: 'cuboid-style-select',
        ariaLabel: 'Kiểu hiển thị hộp 3D',
        title: 'Đổi kiểu hiển thị khung cuboid 3D',
        value: s.cuboidStyle || 'box',
        options: [
          ['box', 'Khối (Chống chớp)'],
          ['wire', 'Khung dây'],
          ['corners', '8 Góc (L)'],
          ['footprint', 'Khung đáy'],
          ['neon', 'Neon phát sáng'],
        ],
        onChange: (stVal) => {
          B.updateSettings({ cuboidStyle: stVal }, { fromSlider: true });
        },
      });
      styleField.append(styleLbl, styleSel);

      selGrid.append(ptShapeField, styleField);
      root.appendChild(selGrid);

      root.appendChild(makeSliderStepperRow({
        label: 'Cỡ Pt:',
        ariaLabel: 'Kích thước điểm Point Cloud',
        settingKey: 'pointSizeMultiplier',
        sliderRole: 'pt-slider',
        inputRole: 'pt-input',
        min: 0.5,
        max: 8,
        sliderStep: 0.25,
        clickStep: 0.5,
        shiftStep: 1.0,
        initialValue: Number(s.pointSizeMultiplier) || 1.0,
        fallbackValue: 1.0,
      }));

      root.appendChild(makeSliderStepperRow({
        label: 'Sáng:',
        ariaLabel: 'Độ sáng điểm Point Cloud',
        settingKey: 'pointBrightness',
        sliderRole: 'bri-slider',
        inputRole: 'bri-input',
        min: 0.4,
        max: 2.2,
        sliderStep: 0.05,
        clickStep: 0.1,
        shiftStep: 0.3,
        title: 'Độ sáng toàn bộ points (0.4x – 2.2x); khi bật Box points thì điểm trong box (nhất là box đang chọn) sáng hơn hẳn điểm bên ngoài',
        initialValue: Number(s.pointBrightness) || 1.0,
        fallbackValue: 1.0,
      }));

      // Feature Checkboxes Grid
      const grid = document.createElement('div');
      grid.className = 'cvat3dpro-grid2';
      if (!host.hasDistance) {
        grid.appendChild(makeChk('Distance (m)', 'showDistanceToEgo', 'Hiện khoảng cách tới ego trên hộp 3D & camera 2D'));
      }
      grid.appendChild(makeChk('Box points', 'highlightBoxPoints', 'Tô sáng & phóng to điểm LiDAR bên trong cuboid'));
      grid.appendChild(makeChk('Nền đất giả', 'showGroundPlane', 'Dựng lớp mặt đất mờ 3D từ các điểm LiDAR thấp nhất để căn đáy box chuẩn xác (Phím Z)'));
      grid.appendChild(makeChk('Nghiêng theo dốc', 'tiltBoxToGround', 'Tự nghiêng góc Roll/Pitch hộp theo độ dốc mặt đường khi bám đất (B), Fit (T), Prior (W) hoặc Khớp L (A)'));
      grid.appendChild(makeChk('Báo lún đất', 'highlightSunkenBoxes', 'Tô đỏ/cam & viền nét đứt phần cuboid bị lún xuống dưới mặt đất đường (> 3 cm)'));
      grid.appendChild(makeChk('Khóa trục X/Y/Z', 'showAxisGizmo', 'Hiện mũi tên kéo khóa riêng trục X / Y / Z trên khung Top / Side / Front (giữ Shift để chỉnh siêu mịn, double-click Z để hạ sát đất)'));
      grid.appendChild(makeChk('Box L×W×H', 'showDimensionsOnBox', 'Hiện kích thước Dài×Rộng×Cao trên cuboid 3D'));
      grid.appendChild(makeChk('Compact UI', 'compactSidebar', 'Thu gọn khoảng cách các thẻ sidebar CVAT'));

      const warnBox = document.createElement('div');
      warnBox.className = 'cvat3dpro-inline';
      const warnLbl = document.createElement('label');
      warnLbl.className = 'cvat3dpro-chk';
      warnLbl.title = 'Cảnh báo đỏ các hộp vượt quá bán kính này (0 = tắt)';
      const warnCb = document.createElement('input');
      warnCb.type = 'checkbox';
      warnCb.checked = s.highlightOutOfRangeM > 0;
      warnCb.setAttribute('aria-label', 'Bật cảnh báo ngoài bán kính');
      warnCb.addEventListener('change', () => B.updateSettings({ highlightOutOfRangeM: warnCb.checked ? 50 : 0 }));
      const warnTxt = document.createElement('span');
      warnTxt.textContent = 'Warn >';
      warnLbl.append(warnCb, warnTxt);

      const warnNum = document.createElement('input');
      warnNum.type = 'number';
      warnNum.className = 'cvat3dpro-num cvat3dpro-num-sm';
      warnNum.setAttribute('aria-label', 'Bán kính cảnh báo mét');
      warnNum.min = '5';
      warnNum.max = '500';
      warnNum.step = '5';
      warnNum.disabled = s.highlightOutOfRangeM <= 0;
      warnNum.value = String(s.highlightOutOfRangeM || 50);
      warnNum.addEventListener('change', () => B.updateSettings({ highlightOutOfRangeM: Number(warnNum.value) || 50 }));
      const warnUnit = document.createElement('span');
      warnUnit.textContent = 'm';
      warnBox.append(warnLbl, warnNum, warnUnit);
      grid.appendChild(warnBox);
      root.appendChild(grid);

      const groundPanel = document.createElement('div');
      groundPanel.className = 'cvat3dpro-ground-panel';
      groundPanel.dataset.role = 'ground-subpanel';
      groundPanel.style.display = s.showGroundPlane ? 'flex' : 'none';

      const activeGroundColor = M.parseHexColorRgb(s.groundPlaneColor).hex;
      const groundColorRow = document.createElement('div');
      groundColorRow.className = 'cvat3dpro-row cvat3dpro-color-row';
      const groundColorLbl = document.createElement('span');
      groundColorLbl.className = 'cvat3dpro-row-label';
      groundColorLbl.textContent = 'Màu:';
      const groundColorInput = document.createElement('input');
      groundColorInput.type = 'color';
      groundColorInput.className = 'cvat3dpro-color-input';
      groundColorInput.dataset.role = 'ground-color-input';
      groundColorInput.setAttribute('aria-label', 'Chọn màu lớp nền mặt đất giả');
      groundColorInput.title = 'Chọn màu tùy ý cho lớp nền mặt đất giả';
      groundColorInput.value = activeGroundColor;
      const onColorPick = () => {
        const picked = M.parseHexColorRgb(groundColorInput.value).hex;
        B.updateSettings({ groundPlaneColor: picked }, { fromSlider: true });
      };
      groundColorInput.addEventListener('input', onColorPick);
      groundColorInput.addEventListener('change', onColorPick);

      const swatchesWrap = document.createElement('div');
      swatchesWrap.className = 'cvat3dpro-swatches';
      const groundPresets = [
        ['#22d3ee', 'Xanh ngọc'],
        ['#22c55e', 'Xanh lá'],
        ['#f59e0b', 'Vàng cam'],
        ['#f43f5e', 'Đỏ hồng'],
        ['#cbd5e1', 'Trắng xám'],
      ];
      groundPresets.forEach(([hex, name]) => {
        const sw = document.createElement('button');
        sw.type = 'button';
        sw.className = `cvat3dpro-swatch${hex === activeGroundColor ? ' active' : ''}`;
        sw.dataset.color = hex;
        sw.style.backgroundColor = hex;
        sw.setAttribute('aria-label', `Màu nền ${name}`);
        sw.title = `Màu nền ${name} (${hex})`;
        sw.addEventListener('click', () => {
          B.updateSettings({ groundPlaneColor: hex }, { fromSlider: true });
        });
        swatchesWrap.appendChild(sw);
      });
      const gridOn = s.showGroundGrid !== false;
      const gridToggleBtn = document.createElement('button');
      gridToggleBtn.type = 'button';
      gridToggleBtn.className = `cvat3dpro-grid-toggle-btn${gridOn ? ' active' : ''}`;
      gridToggleBtn.dataset.role = 'ground-grid-toggle';
      gridToggleBtn.setAttribute('aria-pressed', String(gridOn));
      gridToggleBtn.setAttribute('aria-label', 'Bật hoặc tắt lưới ô vuông mặt đất giả');
      gridToggleBtn.title = 'Bật / tắt lưới ô vuông trên lớp nền mặt đất giả';
      gridToggleBtn.textContent = gridOn ? '⊞ Ô' : '☐ Ô';
      gridToggleBtn.addEventListener('click', () => {
        const cur = B.getSettings().showGroundGrid !== false;
        B.updateSettings({ showGroundGrid: !cur }, { fromSlider: true });
      });

      groundColorRow.append(groundColorLbl, groundColorInput, swatchesWrap, gridToggleBtn);
      groundPanel.appendChild(groundColorRow);

      const groundDensRow = makeSliderStepperRow({
        label: 'Ô/m:',
        ariaLabel: 'Mật độ ô vuông mặt đất giả',
        settingKey: 'groundGridDensity',
        sliderRole: 'ground-dens-slider',
        inputRole: 'ground-dens-input',
        min: 0.25,
        max: 4.0,
        sliderStep: 0.25,
        clickStep: 0.25,
        shiftStep: 0.5,
        title: 'Mật độ ô vuông (số ô trên 1m: 0.25 = ô 4m thưa, 1 = ô 1m, 2 = ô 0.5m, 4 = ô 0.25m dày)',
        initialValue: Number(s.groundGridDensity) || 2.0,
        fallbackValue: 2.0,
        extraPatch: { showGroundGrid: true },
      });
      groundDensRow.dataset.role = 'ground-density-row';
      groundDensRow.classList.toggle('cvat3dpro-row-muted', !gridOn);
      groundPanel.appendChild(groundDensRow);

      groundPanel.appendChild(makeSliderStepperRow({
        label: 'Mờ:',
        ariaLabel: 'Độ mờ lớp nền mặt đất giả',
        settingKey: 'groundPlaneOpacity',
        sliderRole: 'ground-op-slider',
        inputRole: 'ground-op-input',
        min: 0.05,
        max: 0.95,
        sliderStep: 0.02,
        clickStep: 0.05,
        shiftStep: 0.15,
        title: 'Độ mờ / trong suốt lớp nền mặt đất giả (0.05 = rất trong suốt, 0.95 = gần đặc)',
        initialValue: Number(s.groundPlaneOpacity) || 0.26,
        fallbackValue: 0.26,
      }));
      groundPanel.appendChild(makeSliderStepperRow({
        label: 'Z+:',
        ariaLabel: 'Độ lệch cao độ Z mặt đất',
        settingKey: 'rangeRingGroundZOffset',
        sliderRole: 'ground-z-slider',
        inputRole: 'ground-z-input',
        min: -2,
        max: 2,
        sliderStep: 0.02,
        clickStep: 0.05,
        shiftStep: 0.20,
        title: 'Tinh chỉnh nâng/hạ mặt đất giả theo mét (áp dụng đồng bộ cho Nền 3D, vạch Side/Front & phím B/T/W)',
        initialValue: Number(s.rangeRingGroundZOffset) || 0,
        fallbackValue: 0,
      }));
      root.appendChild(groundPanel);

      const smart = window.__CVAT3DPRO_SMART__;
      const curYawDeg = M.normalizeYawDeg(s.newBoxYawDeg || 0);
      const yawPanel = document.createElement('div');
      yawPanel.className = 'cvat3dpro-yaw-panel';

      const yawRow1 = document.createElement('div');
      yawRow1.className = 'cvat3dpro-row';
      const yawLbl = document.createElement('span');
      yawLbl.className = 'cvat3dpro-row-label';
      yawLbl.textContent = 'Hướng:';

      const presetsWrap = document.createElement('div');
      presetsWrap.className = 'cvat3dpro-yaw-presets';
      [
        [0, '0°'],
        [90, '+90°'],
        [-90, '-90°'],
        [180, '180°'],
      ].forEach(([degVal, txt]) => {
        const pBtn = document.createElement('button');
        pBtn.type = 'button';
        pBtn.className = `cvat3dpro-yaw-preset${Math.abs(curYawDeg - degVal) < 0.05 ? ' active' : ''}`;
        pBtn.dataset.yawPreset = String(degVal);
        pBtn.textContent = txt;
        pBtn.title = degVal === 0
          ? 'Mặc định theo CVAT/xe Ego (tắt tự xoay box mới)'
          : `Tự đặt hướng đầu xe (${degVal > 0 ? '+' : ''}${degVal}°) khi tạo box mới theo Guideline`;
        pBtn.setAttribute('aria-label', `Đặt hướng tạo box mới ${txt}`);
        pBtn.addEventListener('click', () => {
          B.updateSettings({ newBoxYawDeg: degVal }, { fromSlider: true });
        });
        presetsWrap.appendChild(pBtn);
      });

      const yawNum = document.createElement('input');
      yawNum.type = 'number';
      yawNum.className = 'cvat3dpro-num cvat3dpro-num-sm';
      yawNum.dataset.role = 'spawn-yaw-input';
      yawNum.setAttribute('aria-label', 'Góc Yaw mặc định khi tạo box mới (độ)');
      yawNum.min = '-180';
      yawNum.max = '180';
      yawNum.step = '1';
      yawNum.value = String(curYawDeg);
      yawNum.title = 'Nhập góc Yaw Guideline (-180°..+180°) cho box mới tạo';
      yawNum.addEventListener('change', () => {
        const norm = M.normalizeYawDeg(Number(yawNum.value) || 0);
        yawNum.value = String(norm);
        B.updateSettings({ newBoxYawDeg: norm }, { fromSlider: true });
      });
      const yawUnit = document.createElement('span');
      yawUnit.textContent = '°';
      yawRow1.append(yawLbl, presetsWrap, yawNum, yawUnit);

      const yawRow2 = document.createElement('div');
      yawRow2.className = 'cvat3dpro-yaw-actions';
      const mkYawAction = (text, title, onClick) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cvat3dpro-tag-btn';
        b.textContent = text;
        b.title = title;
        b.addEventListener('click', onClick);
        return b;
      };
      yawRow2.append(
        mkYawAction('⌖ Lấy góc', 'Lấy góc Yaw của box đang chọn làm hướng mặc định khi tạo box mới', () => smart && smart.captureNewBoxYawFromSelected()),
        mkYawAction('↺ -90°', 'Xoay box đang chọn -90° (Alt+R · Shift+Click = cả frame)', (e) => smart && smart.rotateSelectedYawByDeg(-90, Boolean(e.shiftKey))),
        mkYawAction('↻ +90°', 'Xoay box đang chọn +90° (Shift+R · Shift+Click = cả frame)', (e) => smart && smart.rotateSelectedYawByDeg(90, Boolean(e.shiftKey))),
        mkYawAction('Áp góc', 'Xoay box đang chọn về đúng góc Hướng tạo mới đang cấu hình', () => smart && smart.applyNewBoxYawToSelected()),
      );
      yawPanel.append(yawRow1, yawRow2);
      root.appendChild(yawPanel);

      if (!host.hasRangeRings) {
        const ringRow = document.createElement('div');
        ringRow.className = 'cvat3dpro-row';
        const ringLeft = document.createElement('div');
        ringLeft.className = 'cvat3dpro-inline';
        ringLeft.appendChild(makeChk('Rings', 'showRangeRings', 'Hiển thị vòng tròn mốc khoảng cách quanh xe ego'));

        const ringTag = document.createElement('button');
        ringTag.type = 'button';
        ringTag.className = 'cvat3dpro-tag-btn';
        ringTag.textContent = `${s.rangeRingRadii.join('/')}m ✎`;
        ringTag.title = 'Chỉnh bán kính các vòng tròn & cao độ Z+';
        ringTag.addEventListener('click', () => {
          editingRings = !editingRings;
          rerenderPanels();
        });
        ringLeft.appendChild(ringTag);
        ringRow.appendChild(ringLeft);
        root.appendChild(ringRow);

        if (editingRings) {
          const sub = document.createElement('div');
          sub.className = 'cvat3dpro-subpanel';
          const subRow = document.createElement('div');
          subRow.className = 'cvat3dpro-inline';
          const rLbl = document.createElement('span');
          rLbl.textContent = 'Radii:';
          const rInput = document.createElement('input');
          rInput.type = 'text';
          rInput.className = 'cvat3dpro-text';
          rInput.setAttribute('aria-label', 'Bán kính Range Rings');
          rInput.value = s.rangeRingRadii.join(',');
          const applyRadii = () => {
            const parsed = M.parseRadiiString(rInput.value);
            rInput.value = parsed.join(',');
            B.updateSettings({ rangeRingRadii: parsed });
          };
          rInput.addEventListener('blur', applyRadii);
          rInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') applyRadii();
          });

          const zLbl = document.createElement('span');
          zLbl.textContent = 'Z+';
          const zInput = document.createElement('input');
          zInput.type = 'number';
          zInput.className = 'cvat3dpro-num cvat3dpro-num-sm';
          zInput.setAttribute('aria-label', 'Độ lệch Z mặt đất');
          zInput.min = '-5';
          zInput.max = '5';
          zInput.step = '0.1';
          zInput.value = String(s.rangeRingGroundZOffset);
          zInput.addEventListener('change', () => B.updateSettings({ rangeRingGroundZOffset: Number(zInput.value) || 0 }));
          subRow.append(rLbl, rInput, zLbl, zInput);
          sub.appendChild(subRow);
          root.appendChild(sub);
        }
      }

      if (!host.hasKeyboardNudge) {
        const keyRow = document.createElement('div');
        keyRow.className = 'cvat3dpro-row';
        const keyLeft = document.createElement('div');
        keyLeft.className = 'cvat3dpro-inline';
        keyLeft.appendChild(makeChk('Keys', 'keyboardMoveRotateFront', 'Mũi tên, [ ], , . chỉnh nhanh'));

        const stepIn = document.createElement('input');
        stepIn.type = 'number';
        stepIn.className = 'cvat3dpro-num';
        stepIn.setAttribute('aria-label', 'Bước dịch chuyển mét');
        stepIn.min = '0.001';
        stepIn.max = '5';
        stepIn.step = '0.01';
        stepIn.value = String(s.moveStepM);
        stepIn.addEventListener('change', () => B.updateSettings({ moveStepM: Math.max(0.001, Number(stepIn.value) || 0.01) }));
        const mUnit = document.createElement('span');
        mUnit.textContent = 'm';

        const rotIn = document.createElement('input');
        rotIn.type = 'number';
        rotIn.className = 'cvat3dpro-num cvat3dpro-num-sm';
        rotIn.setAttribute('aria-label', 'Bước xoay độ');
        rotIn.min = '0.1';
        rotIn.max = '90';
        rotIn.step = '0.5';
        rotIn.value = String(s.rotateStepDeg);
        rotIn.addEventListener('change', () => B.updateSettings({ rotateStepDeg: Math.max(0.1, Number(rotIn.value) || 1.0) }));
        const degUnit = document.createElement('span');
        degUnit.textContent = '°';
        keyLeft.append(stepIn, mUnit, rotIn, degUnit);
        keyRow.appendChild(keyLeft);
        root.appendChild(keyRow);
      }
    }

    if (inDarkDrawer) {
      root.style.marginTop = '0';
      root.style.borderTop = 'none';
      root.style.paddingTop = '0';
    }
    return root;
  }

  function buildDockDom(s) {
    const smart = window.__CVAT3DPRO_SMART__;
    const dock = document.createElement('div');
    dock.className = 'cvat3dpro-dock';
    dock.setAttribute('role', 'toolbar');
    dock.setAttribute('aria-label', 'Thanh công cụ thao tác nhanh 3D Pro');
    ['mousedown', 'pointerdown', 'mouseup', 'dblclick'].forEach((evt) => {
      dock.addEventListener(evt, (e) => e.stopPropagation());
    });

    if (dockCollapsed) {
      dock.className = 'cvat3dpro-dock is-collapsed';
      const expBtn = document.createElement('button');
      expBtn.type = 'button';
      expBtn.className = 'cvat3dpro-dock-toggle';
      expBtn.textContent = '3D Pro ▾';
      expBtn.title = 'Mở rộng thanh công cụ 3D Pro';
      expBtn.setAttribute('aria-label', 'Mở rộng thanh công cụ 3D Pro');
      expBtn.addEventListener('click', () => {
        dockCollapsed = false;
        try { window.localStorage.setItem(DOCK_COLLAPSE_KEY, '0'); } catch { /* ignore */ }
        syncPerspectiveDock();
      });
      dock.appendChild(expBtn);
      return dock;
    }

    const mkBtn = (label, keyHint, title, onClick, optsOrDanger = false) => {
      const opts = typeof optsOrDanger === 'boolean' ? { danger: optsOrDanger } : (optsOrDanger || {});
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cvat3dpro-dock-btn${opts.danger ? ' danger' : ''}${opts.active ? ' active' : ''}`;
      if (typeof opts.active === 'boolean') {
        btn.setAttribute('aria-pressed', opts.active ? 'true' : 'false');
      }
      btn.title = title;
      btn.setAttribute('aria-label', title);
      const sp = document.createElement('span');
      sp.textContent = label;
      btn.appendChild(sp);
      if (keyHint) {
        const k = document.createElement('kbd');
        k.textContent = keyHint;
        btn.appendChild(k);
      }
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        onClick(e);
      });
      return btn;
    };

    dock.append(
      mkBtn('⊹ Fit', 'T', 'Tự co giãn sát cụm điểm LiDAR & bám đất (Phím T)', () => smart && smart.fitSelectedBox()),
      mkBtn('⌖ Yaw', 'Y', 'Tự xoay góc Yaw L-shape bám cạnh xe/tường (Phím Y)', () => smart && smart.alignSelectedYaw()),
      mkBtn(
        '⌜ Khớp L',
        'A',
        'Tự đặt box cố định L×W×H khớp sát góc chữ L (đầu/đuôi + hông xe) & bám đất khi tracking (Phím A · Shift+A / Shift+Click = cả frame)',
        (e) => smart && smart.snapSelectedLCorner(Boolean(e.shiftKey)),
      ),
      mkBtn(
        '↓ Đất',
        'B',
        'Đưa đáy box sát mặt đất giả — xóa cảnh báo lún (Phím B · Shift+Click = cả frame)',
        (e) => window.dispatchEvent(new CustomEvent('cvat:3d-snap-ground', { detail: { all: Boolean(e.shiftKey) } })),
      ),
      mkBtn(
        '⊞ Nền',
        'Z',
        'Bật/tắt lớp mặt đất giả mờ dựng từ các điểm LiDAR thấp nhất (Phím Z)',
        () => {
          const nextOn = !B.getSettings().showGroundPlane;
          B.updateSettings({ showGroundPlane: nextOn });
          if (smart && typeof smart.notifyToast === 'function') {
            smart.notifyToast(
              nextOn
                ? '⊞ Nền mặt đất giả: BẬT (kéo Mờ / Z+ ở bảng phải)'
                : '⊞ Nền mặt đất giả: TẮT',
              'info',
            );
          }
        },
        { active: Boolean(s.showGroundPlane) },
      ),
      mkBtn('↻ 180°', 'R', 'Lật ngược 180° (Phím R · Shift+R: +90° · Alt+R: -90°)', () => window.dispatchEvent(new CustomEvent('cvat:3d-flip-180'))),
    );

    const sep = document.createElement('span');
    sep.className = 'cvat3dpro-dock-sep';
    dock.appendChild(sep);

    const warnLimit = s.highlightOutOfRangeM || 50;
    dock.append(
      mkBtn(
        '◫ Prior',
        'W',
        'Áp kích thước L×W×H chuẩn theo class (Phím W · Shift+W / Shift+Click = cả frame)',
        (e) => smart && smart.applyPriorSize(Boolean(e.shiftKey)),
      ),
      mkBtn(
        '⇄ Track',
        'S',
        'Đồng bộ L×W×H cho toàn bộ keyframe cùng Tracking ID (Phím S · Shift+Click / Shift+S: nhập ID hoặc ID L W H)',
        (e) => smart && smart.syncTrackDimensions({ promptForId: Boolean(e.shiftKey) }),
      ),
      mkBtn('✓ QA', 'Q', 'Nhảy tới box nghi lỗi: Trống / Bay / Chìm / Chồng / Ngoài tầm (Phím Q)', () => smart && smart.jumpNextQAIssue()),
      mkBtn(
        `✕ >${warnLimit}m`,
        '',
        `Xóa các cuboid vượt >${warnLimit}m trên frame hiện tại (có xác nhận)`,
        () => smart && smart.deleteOutOfRangeBoxes(),
        true,
      ),
    );

    const colBtn = document.createElement('button');
    colBtn.type = 'button';
    colBtn.className = 'cvat3dpro-dock-toggle';
    colBtn.textContent = '▴';
    colBtn.title = 'Thu gọn thanh công cụ 3D Pro';
    colBtn.setAttribute('aria-label', 'Thu gọn thanh công cụ 3D Pro');
    colBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      dockCollapsed = true;
      try { window.localStorage.setItem(DOCK_COLLAPSE_KEY, '1'); } catch { /* ignore */ }
      syncPerspectiveDock();
    });
    dock.appendChild(colBtn);
    return dock;
  }

  function computeDockTopOffset(perspEl) {
    const defaultTop = 40;
    if (!perspEl || typeof perspEl.getBoundingClientRect !== 'function') return defaultTop;
    const perspRect = perspEl.getBoundingClientRect();
    if (!perspRect || perspRect.width <= 0 || perspRect.height <= 0) return defaultTop;
    const scope = (typeof perspEl.closest === 'function' && perspEl.closest('.cvat-canvas3d-views'))
      || perspEl.parentElement
      || document;
    const toolbar = scope.querySelector('.cvat-grid-layout-common-setups')
      || document.querySelector('.cvat-grid-layout-common-setups');
    if (!toolbar || typeof toolbar.getBoundingClientRect !== 'function') return defaultTop;
    const toolbarRect = toolbar.getBoundingClientRect();
    if (!toolbarRect || toolbarRect.height <= 0 || toolbarRect.width <= 0) return defaultTop;
    const horizOverlap = toolbarRect.right > perspRect.left && toolbarRect.left < perspRect.right;
    if (!horizOverlap) return defaultTop;
    return Math.min(64, Math.max(defaultTop, Math.ceil(toolbarRect.bottom - perspRect.top) + 6));
  }

  function syncDockToast(perspEl) {
    if (!perspEl) return;
    const smart = window.__CVAT3DPRO_SMART__;
    const toast = smart ? smart.getToastState() : { msg: '', kind: 'info' };
    let toastEl = perspEl.querySelector('.cvat3dpro-dock-toast');
    if (toast && toast.msg) {
      if (!toastEl) {
        toastEl = document.createElement('div');
        perspEl.appendChild(toastEl);
      }
      toastEl.className = `cvat3dpro-dock-toast ${toast.kind}`;
      toastEl.textContent = toast.msg;
      const dock = perspEl.querySelector('.cvat3dpro-dock');
      if (dock && dock.offsetHeight > 0) {
        toastEl.style.top = `${(dock.offsetTop || 40) + dock.offsetHeight + 6}px`;
      } else {
        toastEl.style.top = '';
      }
      if (toastClearTimer) clearTimeout(toastClearTimer);
      toastClearTimer = setTimeout(() => syncDockToast(perspEl), 4200);
    } else if (toastEl) {
      toastEl.remove();
    }
  }

  function syncPerspectiveDock() {
    const perspEl = document.querySelector('.cvat-canvas3d-perspective');
    if (!perspEl) return;
    lastDockHost = perspEl;
    if (window.getComputedStyle(perspEl).position === 'static') {
      perspEl.style.position = 'relative';
    }
    const existing = perspEl.querySelector('.cvat3dpro-dock');
    const nextDock = buildDockDom(B.getSettings());
    if (existing) {
      existing.replaceWith(nextDock);
    } else {
      perspEl.appendChild(nextDock);
    }
    nextDock.style.top = `${computeDockTopOffset(perspEl)}px`;
    syncDockToast(perspEl);
  }

  function syncSliderControlsInPlace(nextSettings) {
    if (!nextSettings) return;
    const cm = nextSettings.pointColorMode || (nextSettings.whitePointCloud ? 'white' : 'original');
    document.querySelectorAll('.cvat3dpro-panel').forEach((panel) => {
      const ptVal = Math.round(Number(nextSettings.pointSizeMultiplier || 1) * 100) / 100;
      const ptLbl = panel.querySelector('[data-role="pt-lbl"]');
      const ptSlider = panel.querySelector('[data-role="pt-slider"]');
      const ptInput = panel.querySelector('[data-role="pt-input"]');
      if (ptLbl) ptLbl.textContent = `×${ptVal.toFixed(1)}`;
      if (ptSlider && document.activeElement !== ptSlider) {
        ptSlider.value = String(ptVal);
      }
      if (ptInput && document.activeElement !== ptInput) {
        ptInput.value = String(ptVal);
      }
      const briVal = Math.round(Number(nextSettings.pointBrightness || 1) * 100) / 100;
      const briLbl = panel.querySelector('[data-role="bri-lbl"]');
      const briSlider = panel.querySelector('[data-role="bri-slider"]');
      const briInput = panel.querySelector('[data-role="bri-input"]');
      if (briLbl) briLbl.textContent = `×${briVal.toFixed(1)}`;
      if (briSlider && document.activeElement !== briSlider) {
        briSlider.value = String(briVal);
      }
      if (briInput && document.activeElement !== briInput) {
        briInput.value = String(briVal);
      }
      const cloudSel = panel.querySelector('[data-role="cloud-select"]');
      if (cloudSel && document.activeElement !== cloudSel) {
        cloudSel.value = cm;
      }
      const heightBar = panel.querySelector('[data-role="height-bar"]');
      if (heightBar) {
        heightBar.style.display = cm === 'height' ? 'flex' : 'none';
      }
      const ptShapeSel = panel.querySelector('[data-role="pt-shape-select"]');
      if (ptShapeSel && document.activeElement !== ptShapeSel) {
        ptShapeSel.value = nextSettings.pointShape || 'square';
      }
      const cuboidStyleSel = panel.querySelector('[data-role="cuboid-style-select"]');
      if (cuboidStyleSel && document.activeElement !== cuboidStyleSel) {
        cuboidStyleSel.value = nextSettings.cuboidStyle || 'box';
      }
      const groundSub = panel.querySelector('[data-role="ground-subpanel"]');
      if (groundSub) {
        groundSub.style.display = nextSettings.showGroundPlane ? 'flex' : 'none';
      }
      const gColorHex = M.parseHexColorRgb(nextSettings.groundPlaneColor).hex;
      const gColorInput = panel.querySelector('[data-role="ground-color-input"]');
      if (gColorInput && document.activeElement !== gColorInput) {
        gColorInput.value = gColorHex;
      }
      panel.querySelectorAll('.cvat3dpro-swatch[data-color]').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.color === gColorHex);
      });
      const gGridOn = nextSettings.showGroundGrid !== false;
      const gGridBtn = panel.querySelector('[data-role="ground-grid-toggle"]');
      if (gGridBtn) {
        gGridBtn.classList.toggle('active', gGridOn);
        gGridBtn.setAttribute('aria-pressed', String(gGridOn));
        gGridBtn.textContent = gGridOn ? '⊞ Ô' : '☐ Ô';
      }
      const gDensRow = panel.querySelector('[data-role="ground-density-row"]');
      if (gDensRow) {
        gDensRow.classList.toggle('cvat3dpro-row-muted', !gGridOn);
      }
      const gDensVal = Math.round(Number(nextSettings.groundGridDensity || 2.0) * 100) / 100;
      const gDensSlider = panel.querySelector('[data-role="ground-dens-slider"]');
      const gDensInput = panel.querySelector('[data-role="ground-dens-input"]');
      if (gDensSlider && document.activeElement !== gDensSlider) gDensSlider.value = String(gDensVal);
      if (gDensInput && document.activeElement !== gDensInput) gDensInput.value = String(gDensVal);
      const gOpVal = Math.round(Number(nextSettings.groundPlaneOpacity || 0.26) * 100) / 100;
      const gOpSlider = panel.querySelector('[data-role="ground-op-slider"]');
      const gOpInput = panel.querySelector('[data-role="ground-op-input"]');
      if (gOpSlider && document.activeElement !== gOpSlider) gOpSlider.value = String(gOpVal);
      if (gOpInput && document.activeElement !== gOpInput) gOpInput.value = String(gOpVal);
      const gZVal = Math.round(Number(nextSettings.rangeRingGroundZOffset || 0) * 100) / 100;
      const gZSlider = panel.querySelector('[data-role="ground-z-slider"]');
      const gZInput = panel.querySelector('[data-role="ground-z-input"]');
      if (gZSlider && document.activeElement !== gZSlider) gZSlider.value = String(gZVal);
      if (gZInput && document.activeElement !== gZInput) gZInput.value = String(gZVal);
      const yawVal = M.normalizeYawDeg(nextSettings.newBoxYawDeg || 0);
      const yawInput = panel.querySelector('[data-role="spawn-yaw-input"]');
      if (yawInput && document.activeElement !== yawInput) yawInput.value = String(yawVal);
      panel.querySelectorAll('.cvat3dpro-yaw-preset[data-yaw-preset]').forEach((btn) => {
        const pv = Number(btn.dataset.yawPreset);
        btn.classList.toggle('active', Number.isFinite(pv) && Math.abs(pv - yawVal) < 0.05);
      });
      const autoYawVal = M.normalizeYawDeg(nextSettings.auto360YawOffsetDeg || 0);
      const autoYawInput = panel.querySelector('[data-role="auto360-yaw-input"]');
      if (autoYawInput && document.activeElement !== autoYawInput) autoYawInput.value = String(autoYawVal);
      panel.querySelectorAll('.cvat3dpro-yaw-preset[data-auto-yaw-preset]').forEach((btn) => {
        const pv = Number(btn.dataset.autoYawPreset);
        btn.classList.toggle('active', Number.isFinite(pv) && Math.abs(pv - autoYawVal) < 0.05);
      });
      const fovVal = Math.round(Number(nextSettings.auto360FovDeg || 90) * 10) / 10;
      const fovSlider = panel.querySelector('[data-role="auto360-fov-slider"]');
      const fovInput = panel.querySelector('[data-role="auto360-fov-input"]');
      if (fovSlider && document.activeElement !== fovSlider) fovSlider.value = String(fovVal);
      if (fovInput && document.activeElement !== fovInput) fovInput.value = String(fovVal);
      const pitchVal = Math.round(Number(nextSettings.auto360PitchDeg || 0) * 10) / 10;
      const pitchSlider = panel.querySelector('[data-role="auto360-pitch-slider"]');
      const pitchInput = panel.querySelector('[data-role="auto360-pitch-input"]');
      if (pitchSlider && document.activeElement !== pitchSlider) pitchSlider.value = String(pitchVal);
      if (pitchInput && document.activeElement !== pitchInput) pitchInput.value = String(pitchVal);
    });
  }

  function rerenderPanels() {
    applyCompactBodyClass();
    syncPerspectiveDock();

    const appBody = document.querySelector('.cvat-objects-appearance-content');
    const host = B.detectHostAppearanceFeatures();
    lastHostSig = JSON.stringify(host);
    if (window.__CVAT3DPRO_NUDGE__ && window.__CVAT3DPRO_NUDGE__.updateFrontHeaderVisibility) {
      window.__CVAT3DPRO_NUDGE__.updateFrontHeaderVisibility();
    }

    if (appBody) {
      let slot = appBody.querySelector('.cvat3dpro-sidebar-slot');
      if (!slot) {
        slot = document.createElement('div');
        slot.className = 'cvat3dpro-sidebar-slot';
        appBody.appendChild(slot);
        lastMountHost = appBody;
      }
      slot.replaceChildren(buildPanelDom(false));
    }

    const sidebarVisible = isHostAppearanceVisible();
    let fab = document.querySelector('.cvat3dpro-fab');
    if (sidebarVisible) {
      if (fab) fab.remove();
      drawerOpen = false;
    } else if (!fab) {
      fab = document.createElement('button');
      fab.type = 'button';
      fab.className = 'cvat3dpro-fab';
      fab.textContent = '3D Pro';
      fab.title = 'Mở nhanh bảng CVAT 3D Pro';
      fab.setAttribute('aria-label', 'Mở nhanh bảng CVAT 3D Pro');
      fab.addEventListener('click', () => {
        drawerOpen = !drawerOpen;
        rerenderPanels();
      });
      document.body.appendChild(fab);
    }

    let drawer = document.querySelector('.cvat3dpro-drawer');
    if (drawerOpen && !sidebarVisible) {
      if (!drawer) {
        drawer = document.createElement('div');
        drawer.className = 'cvat3dpro-drawer';
        document.body.appendChild(drawer);
      }
      drawer.replaceChildren();
      const hdr = document.createElement('div');
      hdr.className = 'cvat3dpro-drawer-hdr';
      const title = document.createElement('span');
      title.textContent = 'CVAT 3D Pro';
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'cvat3dpro-tag-btn';
      closeBtn.setAttribute('aria-label', 'Đóng bảng nổi 3D Pro');
      closeBtn.textContent = '✕';
      closeBtn.addEventListener('click', () => {
        drawerOpen = false;
        rerenderPanels();
      });
      hdr.append(title, closeBtn);
      drawer.appendChild(hdr);
      drawer.appendChild(buildPanelDom(true));
    } else if (drawer) {
      drawer.remove();
    }
  }

  function ensureMounted() {
    const appBody = document.querySelector('.cvat-objects-appearance-content');
    const perspEl = document.querySelector('.cvat-canvas3d-perspective');
    const hostSig = JSON.stringify(B.detectHostAppearanceFeatures());
    const sidebarVisible = isHostAppearanceVisible();
    const fabMissing = !sidebarVisible && !document.querySelector('.cvat3dpro-fab');
    const fabStale = sidebarVisible && Boolean(document.querySelector('.cvat3dpro-fab'));
    const dockMissing = Boolean(perspEl && (perspEl !== lastDockHost || !perspEl.querySelector('.cvat3dpro-dock')));

    if (
      (appBody && (appBody !== lastMountHost || !appBody.querySelector('.cvat3dpro-sidebar-slot'))) ||
      dockMissing ||
      hostSig !== lastHostSig ||
      fabMissing ||
      fabStale
    ) {
      rerenderPanels();
    }
  }

  function onSettingsEvent(ev) {
    const detail = ev && ev.detail;
    if (detail && detail.__fromSlider) {
      syncSliderControlsInPlace(detail);
      return;
    }
    rerenderPanels();
  }

  function onToastEvent() {
    syncDockToast(document.querySelector('.cvat-canvas3d-perspective'));
  }

  function startUIPanel(store) {
    activeStore = store;
    document.body.classList.add('cvat3dpro-active');
    applyCompactBodyClass();
    rerenderPanels();
    window.addEventListener(B.SETTINGS_EVENT, onSettingsEvent);
    window.addEventListener('cvat:vf3d-proj-mode', rerenderPanels);
    window.addEventListener('cvat3dpro:storage-changed', rerenderPanels);
    window.addEventListener('cvat3dpro:toast', onToastEvent);
  }

  function stopUIPanel() {
    activeStore = null;
    drawerOpen = false;
    lastMountHost = null;
    lastDockHost = null;
    lastHostSig = '';
    if (toastClearTimer) {
      clearTimeout(toastClearTimer);
      toastClearTimer = null;
    }
    window.removeEventListener(B.SETTINGS_EVENT, onSettingsEvent);
    window.removeEventListener('cvat:vf3d-proj-mode', rerenderPanels);
    window.removeEventListener('cvat3dpro:storage-changed', rerenderPanels);
    window.removeEventListener('cvat3dpro:toast', onToastEvent);
    document.body.classList.remove('cvat3dpro-active', 'cvat3dpro-compact-ui');
    document.querySelectorAll('.cvat3dpro-sidebar-slot, .cvat3dpro-fab, .cvat3dpro-drawer, .cvat3dpro-dock, .cvat3dpro-dock-toast').forEach((el) => el.remove());
  }

  window.__CVAT3DPRO_UI__ = {
    startUIPanel,
    stopUIPanel,
    ensureMounted,
    rerenderPanels,
    syncPerspectiveDock,
  };
})();
