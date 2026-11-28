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
  const DOCK_POS_KEY = 'cvat3dpro_dock_pos';
  let activeStore = null;
  let editingRings = false;
  let drawerOpen = false;
  let sidebarTab = 'display'; // 'display' | 'proj2d'
  let dockCollapsed = false;
  let dockCustomPos = null;
  let activeDockDragCleanup = null;
  try {
    dockCollapsed = window.localStorage.getItem(DOCK_COLLAPSE_KEY) === '1';
    const rawPos = window.localStorage.getItem(DOCK_POS_KEY);
    if (rawPos) {
      const parsedPos = JSON.parse(rawPos);
      if (parsedPos && Number.isFinite(Number(parsedPos.x)) && Number.isFinite(Number(parsedPos.y))) {
        dockCustomPos = { x: Math.round(Number(parsedPos.x)), y: Math.round(Number(parsedPos.y)) };
      }
    }
  } catch {
    dockCollapsed = false;
    dockCustomPos = null;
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
          B.showDialog({
            title: 'Không đọc được calib.json',
            message: 'File cần theo chuẩn { cameras: { T, K, D } }, { cameras: { K, lidar_to_cam, width, height } } hoặc { calib: { cam_to_velo, cam_intrinsic } }.',
            alertOnly: true,
          });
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
    const proj = window.__CVAT3DPRO_PROJ2D__ || null;
    const projMode = proj ? proj.getProjMode() : '3d+2d';
    const calSum = proj ? proj.getCalibSummary() : { loaded: false, seqCount: 0, camCount: 0 };
    const logger = window.__CVAT3DPRO_LOGGER__ || null;
    const logSnap = logger && typeof logger.getLiveSnapshot === 'function' ? logger.getLiveSnapshot() : null;

    const root = document.createElement('div');
    root.className = 'cvat3dpro-panel';

    // Compact Header: [3D Pro]  [Hiển thị | 2D • | Log •]  [↺]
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

    const tabWrap = document.createElement('div');
    tabWrap.className = 'cvat3dpro-tabs';
    tabWrap.setAttribute('role', 'tablist');
    tabWrap.setAttribute('aria-label', 'Nhóm điều khiển 3D Pro');

    const dotClassForLogState = (st) => {
      if (st === 'active') return 'rec';
      if (st === 'idle' || st === 'away') return 'idle';
      return 'paused';
    };

    const mkTab = (id, label, dotMode = '') => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cvat3dpro-tab-btn${sidebarTab === id ? ' active' : ''}`;
      btn.dataset.tab = id;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', sidebarTab === id ? 'true' : 'false');
      btn.textContent = label;
      if (dotMode === 'calib') {
        const dot = document.createElement('span');
        dot.className = `cvat3dpro-dot${calSum.loaded ? ' ok' : ''}`;
        dot.title = calSum.loaded ? 'Đã nạp calib.json offline' : 'Chưa nạp calib offline';
        btn.appendChild(dot);
      } else if (dotMode === 'log') {
        const dot = document.createElement('span');
        const stName = logSnap ? logSnap.state : 'paused';
        dot.className = `cvat3dpro-dot ${dotClassForLogState(stName)}`;
        dot.dataset.role = 'log-tab-dot';
        dot.title = stName === 'active'
          ? 'Đang ghi thời gian & thao tác'
          : (stName === 'idle' || stName === 'away' ? 'Đang tạm nghỉ / chờ thao tác' : 'Đang tạm dừng hoặc tắt log');
        btn.appendChild(dot);
      }
      btn.addEventListener('click', () => {
        sidebarTab = id;
        rerenderPanels();
      });
      return btn;
    };
    tabWrap.append(mkTab('display', 'Hiển thị'), mkTab('proj2d', '2D', 'calib'), mkTab('worklog', 'Log', 'log'));
    hdr.append(brand, tabWrap, resetBtn);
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

    if (sidebarTab === 'proj2d') {
      // Tab 2: 2D Calibration & Projection Mode (CVAT Online & Local)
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

      const projOptRow = document.createElement('div');
      projOptRow.className = 'cvat3dpro-row';
      if (!host.hasSelectedOnly) {
        projOptRow.appendChild(makeChk('Selected 2D', 'projectSelectedOnly', 'Chỉ chiếu hộp 3D đang chọn lên camera 2D'));
      }
      projOptRow.appendChild(makeChk('Vòng cự ly 2D', 'showRangeRings2D', 'Chiếu các vòng mốc khoảng cách (10/20/30/50m) lên mặt đường trong ảnh camera 360°'));
      root.appendChild(projOptRow);

      const focusRow = document.createElement('div');
      focusRow.className = 'cvat3dpro-row';
      focusRow.append(
        makeChk('Phát sáng khung', 'highlightActiveCameraCard', 'Làm nổi bật viền & nhãn ở khung ảnh 360° có chứa cuboid đang chọn'),
        makeChk('Đưa lên đầu', 'autoFocusActiveCamera', 'Tự chuyển hoặc hoán đổi khung ảnh 360° nhìn rõ cuboid nhất lên vị trí đầu tiên'),
      );
      root.appendChild(focusRow);

      const zone2DRow = document.createElement('div');
      zone2DRow.className = 'cvat3dpro-row';
      const z2dLbl = document.createElement('label');
      z2dLbl.className = 'cvat3dpro-chk';
      z2dLbl.title = 'Tô màu mặt đất 3D theo góc nhìn từng camera 360° và gắn nhãn màu tương ứng lên thẻ 2D (tự bật Nền đất giả)';
      const z2dCb = document.createElement('input');
      z2dCb.type = 'checkbox';
      z2dCb.dataset.role = 'ground-cam-zones-chk';
      z2dCb.checked = Boolean(s.showGroundPlane && (s.groundColorMode || (s.groundCameraZones === false ? 'solid' : 'cam360')) === 'cam360');
      z2dCb.setAttribute('aria-label', 'Bật hoặc tắt vùng màu 360 độ trên mặt đất');
      z2dCb.addEventListener('change', () => {
        B.updateSettings(
          z2dCb.checked ? { showGroundPlane: true, groundColorMode: 'cam360', groundCameraZones: true } : { groundColorMode: 'solid', groundCameraZones: false },
        );
      });
      const z2dTxt = document.createElement('span');
      z2dTxt.textContent = 'Vùng màu 360° (Đất ↔ 2D)';
      z2dLbl.append(z2dCb, z2dTxt);
      zone2DRow.appendChild(z2dLbl);
      root.appendChild(zone2DRow);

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
      if (!calSum.loaded && calibSrc === 'exact' && proj && typeof proj.isUsingHostCalib === 'function' && proj.isUsingHostCalib()) {
        calibStatus.className = 'cvat3dpro-calib-pill is-exact';
        calibStatus.textContent = 'Calib host';
      } else if (calSum.loaded || calibSrc === 'exact') {
        calibStatus.className = 'cvat3dpro-calib-pill is-exact';
        calibStatus.textContent = calSum.seqCount > 0 ? `Calib chuẩn (${calSum.seqCount} seq)` : 'Calib chuẩn';
      } else if (calibSrc === 'host') {
        calibStatus.className = 'cvat3dpro-calib-pill is-exact';
        calibStatus.textContent = 'Host 2D';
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

        const rigRow = document.createElement('div');
        rigRow.className = 'cvat3dpro-row';
        const rigLbl = document.createElement('span');
        rigLbl.className = 'cvat3dpro-row-label';
        rigLbl.textContent = 'Rig:';
        const rigSel = makeSelectEl({
          role: 'auto360-rig-select',
          ariaLabel: 'Bộ camera & hệ trục LiDAR Auto 360 độ',
          title: 'Chọn hệ tọa độ LiDAR & bố trí camera (Auto tự nhận diện nuScenes / VinFast / 360°)',
          value: s.auto360RigPreset || 'auto',
          options: [
            ['auto', 'Tự nhận diện (VF / nuScenes / 360°)'],
            ['nuscenes_y', 'nuScenes 6-Cam (+Y Trước)'],
            ['nuscenes_x', 'nuScenes 6-Cam (+X Trước)'],
            ['vf7', 'VinFast 7-Cam (-Y Trước)'],
            ['generic_x', '360° Chuẩn (+X Trước)'],
            ['generic_y', '360° Chuẩn (+Y Trước)'],
          ],
          onChange: (rv) => {
            B.updateSettings({ auto360RigPreset: rv });
          },
        });
        rigRow.append(rigLbl, rigSel);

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
          rigRow,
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
          || (s.auto360RigPreset && s.auto360RigPreset !== 'auto')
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
              auto360RigPreset: 'auto',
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
      hint.textContent = 'Hỗ trợ cả CVAT Online & Local: đồng bộ tức thì khi vẽ/kéo box, phát sáng & đưa thẻ 360° lên đầu. Tự tránh đè nếu host đã có lớp 2D sẵn; nạp calib.json hoặc chạy :5055 để khớp ống kính thật.';
      root.appendChild(hint);
    } else if (sidebarTab === 'worklog') {
      // Tab 3: Work Time & Action Telemetry Logger
      const U = window.__CVAT3DPRO_LOG_UTILS__;
      const fmtHms = U && typeof U.formatDurationHms === 'function' ? U.formatDurationHms : ((ms) => `${Math.floor((ms || 0) / 1000)}s`);
      const fmtShort = U && typeof U.formatDurationShort === 'function' ? U.formatDurationShort : ((ms) => `${Math.floor((ms || 0) / 1000)}s`);
      const labelsVi = (U && U.ACTION_LABELS_VI) || {};

      const card = document.createElement('div');
      card.className = 'cvat3dpro-log-card';

      const topRow = document.createElement('div');
      topRow.className = 'cvat3dpro-row';
      const statusBadge = document.createElement('span');
      statusBadge.className = 'cvat3dpro-log-status';
      statusBadge.dataset.role = 'log-status';
      const timerEl = document.createElement('span');
      timerEl.className = 'cvat3dpro-log-timer';
      timerEl.dataset.role = 'log-timer';
      const pauseBtn = document.createElement('button');
      pauseBtn.type = 'button';
      pauseBtn.className = 'cvat3dpro-tag-btn';
      pauseBtn.dataset.role = 'log-pause-btn';
      pauseBtn.addEventListener('click', () => {
        if (logger && typeof logger.togglePaused === 'function') {
          logger.togglePaused();
          syncWorklogPanelInPlace();
        }
      });
      topRow.append(statusBadge, timerEl, pauseBtn);

      const jobMeta = document.createElement('div');
      jobMeta.className = 'cvat3dpro-log-meta';
      jobMeta.dataset.role = 'log-job-meta';
      card.append(topRow, jobMeta);
      root.appendChild(card);

      const kpiGrid = document.createElement('div');
      kpiGrid.className = 'cvat3dpro-log-kpi-grid';
      const mkKpi = (titleText, role) => {
        const box = document.createElement('div');
        box.className = 'cvat3dpro-log-kpi';
        const lbl = document.createElement('span');
        lbl.className = 'cvat3dpro-log-kpi-lbl';
        lbl.textContent = titleText;
        const val = document.createElement('strong');
        val.className = 'cvat3dpro-log-kpi-val';
        val.dataset.role = role;
        val.textContent = '0';
        box.append(lbl, val);
        return box;
      };
      kpiGrid.append(
        mkKpi('Thao tác', 'log-kpi-actions'),
        mkKpi('Box (+/✎/✕)', 'log-kpi-boxes'),
        mkKpi('Frame (s/f)', 'log-kpi-frames'),
        mkKpi('Tốc độ', 'log-kpi-rate'),
      );
      root.appendChild(kpiGrid);

      const cfgRow = document.createElement('div');
      cfgRow.className = 'cvat3dpro-row';
      const enabledLbl = document.createElement('label');
      enabledLbl.className = 'cvat3dpro-chk';
      enabledLbl.title = 'Tự động ghi nhận thời gian làm việc thực tế & lịch sử thao tác vào trình duyệt';
      const enabledCb = document.createElement('input');
      enabledCb.type = 'checkbox';
      enabledCb.dataset.role = 'log-enabled-cb';
      enabledCb.checked = logSnap ? logSnap.config.enabled !== false : true;
      enabledCb.setAttribute('aria-label', 'Tự ghi log thời gian và thao tác');
      enabledCb.addEventListener('change', () => {
        if (logger && typeof logger.updateConfig === 'function') {
          logger.updateConfig({ enabled: enabledCb.checked });
        }
      });
      const enabledTxt = document.createElement('span');
      enabledTxt.textContent = 'Tự ghi log';
      enabledLbl.append(enabledCb, enabledTxt);

      const idleSel = makeSelectEl({
        role: 'log-idle-select',
        ariaLabel: 'Ngưỡng nhàn rỗi trước khi dừng tính Active',
        title: 'Khoảng thời gian không thao tác trước khi chuyển từ Active sang Idle',
        value: String(logSnap ? logSnap.config.idleThresholdSec : 60),
        options: [
          ['30', 'Nghỉ: 30s'],
          ['60', 'Nghỉ: 60s'],
          ['120', 'Nghỉ: 2m'],
          ['300', 'Nghỉ: 5m'],
        ],
        onChange: (val) => {
          if (logger && typeof logger.updateConfig === 'function') {
            logger.updateConfig({ idleThresholdSec: Number(val) || 60 });
          }
        },
      });
      idleSel.style.maxWidth = '86px';

      const limitMap = { 10000: 500, 50000: 2000, 200000: 5000, 500000: 10000 };
      const curLimit = String(logSnap ? (limitMap[logSnap.config.maxEvents] ? logSnap.config.maxEvents : 50000) : 50000);
      const limitSel = makeSelectEl({
        role: 'log-limit-select',
        ariaLabel: 'Giới hạn số sự kiện lưu trữ trong trình duyệt',
        title: 'Số lượng sự kiện tối đa lưu trong chrome.storage.local (đã bật unlimitedStorage)',
        value: curLimit,
        options: [
          ['10000', 'Lưu: 10k'],
          ['50000', 'Lưu: 50k'],
          ['200000', 'Lưu: 200k'],
          ['500000', 'Lưu: 500k'],
        ],
        onChange: (val) => {
          const evLim = Number(val) || 50000;
          if (logger && typeof logger.updateConfig === 'function') {
            logger.updateConfig({ maxEvents: evLim, maxSessions: limitMap[evLim] || 2000 });
          }
        },
      });
      limitSel.style.maxWidth = '86px';
      cfgRow.append(enabledLbl, idleSel, limitSel);
      root.appendChild(cfgRow);

      const localCard = document.createElement('div');
      localCard.className = 'cvat3dpro-log-local';
      const localTop = document.createElement('div');
      localTop.className = 'cvat3dpro-row';
      const localBtns = document.createElement('div');
      localBtns.className = 'cvat3dpro-inline';

      const pickDirBtn = document.createElement('button');
      pickDirBtn.type = 'button';
      pickDirBtn.className = 'cvat3dpro-tag-btn';
      pickDirBtn.dataset.role = 'log-pick-dir-btn';
      pickDirBtn.textContent = '📁 Thư mục local';
      pickDirBtn.title = 'Chọn 1 thư mục trên máy để tự động ghi đè cập nhật JSON & CSV mỗi 10s (không cần server)';
      pickDirBtn.setAttribute('aria-label', 'Chọn thư mục trên máy để tự lưu log');
      pickDirBtn.addEventListener('click', async () => {
        if (logger && typeof logger.pickLocalLogDirectory === 'function') {
          await logger.pickLocalLogDirectory();
          syncWorklogPanelInPlace();
        }
      });

      const clearDirBtn = document.createElement('button');
      clearDirBtn.type = 'button';
      clearDirBtn.className = 'cvat3dpro-tag-btn';
      clearDirBtn.dataset.role = 'log-clear-dir-btn';
      clearDirBtn.textContent = '✕';
      clearDirBtn.title = 'Ngắt tự lưu vào thư mục local';
      clearDirBtn.setAttribute('aria-label', 'Ngắt thư mục tự lưu log');
      clearDirBtn.style.display = (logSnap && logSnap.localSync && logSnap.localSync.dirConnected) ? 'inline-flex' : 'none';
      clearDirBtn.addEventListener('click', () => {
        if (logger && typeof logger.disconnectLocalLogDirectory === 'function') {
          logger.disconnectLocalLogDirectory();
          syncWorklogPanelInPlace();
        }
      });

      const syncNowBtn = document.createElement('button');
      syncNowBtn.type = 'button';
      syncNowBtn.className = 'cvat3dpro-tag-btn';
      syncNowBtn.dataset.role = 'log-sync-now-btn';
      syncNowBtn.textContent = '↻';
      syncNowBtn.title = 'Ghi ngay xuống thư mục local / Server :5055';
      syncNowBtn.setAttribute('aria-label', 'Đồng bộ log xuống máy ngay');
      syncNowBtn.addEventListener('click', async () => {
        if (logger && typeof logger.syncLocalNow === 'function') {
          await logger.syncLocalNow();
          syncWorklogPanelInPlace();
        }
      });
      localBtns.append(pickDirBtn, clearDirBtn, syncNowBtn);

      const srvLbl = document.createElement('label');
      srvLbl.className = 'cvat3dpro-chk';
      srvLbl.title = 'Tự đẩy log không giới hạn (append JSONL + CSV) sang calib_server.py trên máy (:5055)';
      const srvCb = document.createElement('input');
      srvCb.type = 'checkbox';
      srvCb.dataset.role = 'log-server-sync-cb';
      srvCb.checked = Boolean(logSnap && logSnap.config && logSnap.config.localServerSync);
      srvCb.setAttribute('aria-label', 'Đồng bộ log sang server local 5055');
      srvCb.addEventListener('change', () => {
        if (logger && typeof logger.updateConfig === 'function') {
          logger.updateConfig({ localServerSync: srvCb.checked });
        }
      });
      const srvTxt = document.createElement('span');
      srvTxt.textContent = 'Sync :5055';
      srvLbl.append(srvCb, srvTxt);

      localTop.append(localBtns, srvLbl);
      const localStatus = document.createElement('div');
      localStatus.className = 'cvat3dpro-log-local-status';
      localStatus.dataset.role = 'log-local-status';
      localCard.append(localTop, localStatus);
      root.appendChild(localCard);

      const expRow = document.createElement('div');
      expRow.className = 'cvat3dpro-log-actions';
      const mkExpBtn = (text, title, role, onClick) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'cvat3dpro-tag-btn';
        b.dataset.role = role;
        b.textContent = text;
        b.title = title;
        b.setAttribute('aria-label', title);
        b.addEventListener('click', onClick);
        return b;
      };
      expRow.append(
        mkExpBtn('↓ JSON', 'Xuất toàn bộ phiên, từng frame & sự kiện dạng JSON', 'log-export-json', () => logger && logger.exportJson()),
        mkExpBtn('↓ CSV Log', 'Xuất từng sự kiện thao tác dạng CSV (Excel/Python)', 'log-export-events', () => logger && logger.exportEventsCsv()),
        mkExpBtn('↓ Phiên', 'Xuất tổng hợp theo phiên làm việc (CSV)', 'log-export-sessions', () => logger && logger.exportSessionsCsv()),
        mkExpBtn('↓ Frame', 'Xuất chi tiết thời gian & thao tác theo từng frame (CSV)', 'log-export-frames', () => logger && logger.exportFramesCsv()),
        mkExpBtn('🗑', 'Xóa toàn bộ nhật ký làm việc đã lưu', 'log-clear-btn', async () => {
          if (!logger || typeof logger.clearAllLogs !== 'function') return;
          const ok = await B.showDialog({
            title: '🗑 Xóa nhật ký làm việc',
            message: 'Xóa toàn bộ nhật ký thời gian & thao tác đã lưu? Không thể hoàn tác.',
            confirmText: 'Xóa',
            danger: true,
          });
          if (ok) {
            await logger.clearAllLogs();
            syncWorklogPanelInPlace();
          }
        }),
      );
      root.appendChild(expRow);

      const ovLine = document.createElement('div');
      ovLine.className = 'cvat3dpro-log-overview';
      ovLine.dataset.role = 'log-overview';
      root.appendChild(ovLine);

      const feedHdr = document.createElement('div');
      feedHdr.className = 'cvat3dpro-field-label';
      feedHdr.textContent = 'Thao tác gần đây';
      const feedList = document.createElement('div');
      feedList.className = 'cvat3dpro-log-feed';
      feedList.dataset.role = 'log-recent';
      root.append(feedHdr, feedList);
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

      const gColorMode = s.groundColorMode || (s.groundCameraZones === false ? 'solid' : 'cam360');
      const camZonesOn = gColorMode === 'cam360';
      const gridOn = s.showGroundGrid !== false;

      const groundModeRow = document.createElement('div');
      groundModeRow.className = 'cvat3dpro-row';
      const groundModeLbl = document.createElement('span');
      groundModeLbl.className = 'cvat3dpro-row-label';
      groundModeLbl.textContent = 'Chế độ:';
      const groundModeSel = makeSelectEl({
        role: 'ground-mode-select',
        ariaLabel: 'Chế độ tô màu lớp nền mặt đất giả',
        title: 'Chọn kiểu tô màu mặt đất: Vùng màu Camera 360°, Bản đồ lồi lõm địa hình ΔZ (đã trừ độ dốc chung của mặt đường), Cự ly xa hay Màu đơn sắc',
        value: gColorMode,
        options: [
          ['cam360', '🎨 Cam 360°'],
          ['depth', '⛰ Lồi lõm (ΔZ)'],
          ['range', '◎ Cự ly (Xa)'],
          ['solid', '■ Đơn sắc'],
        ],
        onChange: (gmVal) => {
          B.updateSettings({ groundColorMode: gmVal, groundCameraZones: gmVal === 'cam360' }, { fromSlider: true });
        },
      });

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
      groundModeRow.append(groundModeLbl, groundModeSel, gridToggleBtn);
      groundPanel.appendChild(groundModeRow);

      const mkGroundLegend = (role, gradClass, leftTxt, rightTxt, visible) => {
        const barEl = document.createElement('div');
        barEl.className = 'cvat3dpro-height-bar';
        barEl.dataset.role = role;
        barEl.style.display = visible ? 'flex' : 'none';
        const lSpan = document.createElement('span');
        lSpan.textContent = leftTxt;
        const gSpan = document.createElement('span');
        gSpan.className = gradClass;
        const rSpan = document.createElement('span');
        rSpan.textContent = rightTxt;
        barEl.append(lSpan, gSpan, rSpan);
        return barEl;
      };
      groundPanel.append(
        mkGroundLegend('ground-depth-legend', 'cvat3dpro-ground-depth-grad', '-0.5m', '+0.5m', gColorMode === 'depth'),
        mkGroundLegend('ground-range-legend', 'cvat3dpro-ground-range-grad', '0m', '55m+', gColorMode === 'range'),
      );

      const activeGroundColor = M.parseHexColorRgb(s.groundPlaneColor).hex;
      const groundColorRow = document.createElement('div');
      groundColorRow.className = 'cvat3dpro-row cvat3dpro-color-row';
      groundColorRow.dataset.role = 'ground-color-row';
      groundColorRow.classList.toggle('cvat3dpro-row-muted', gColorMode !== 'solid');
      const groundColorLbl = document.createElement('span');
      groundColorLbl.className = 'cvat3dpro-row-label';
      groundColorLbl.textContent = 'Màu:';
      const groundColorInput = document.createElement('input');
      groundColorInput.type = 'color';
      groundColorInput.className = 'cvat3dpro-color-input';
      groundColorInput.dataset.role = 'ground-color-input';
      groundColorInput.setAttribute('aria-label', 'Chọn màu lớp nền mặt đất giả');
      groundColorInput.title = 'Chọn màu đơn sắc tùy ý (tự chuyển sang chế độ Đơn sắc)';
      groundColorInput.value = activeGroundColor;
      const onColorPick = () => {
        const picked = M.parseHexColorRgb(groundColorInput.value).hex;
        B.updateSettings({ groundPlaneColor: picked, groundColorMode: 'solid', groundCameraZones: false }, { fromSlider: true });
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
          B.updateSettings({ groundPlaneColor: hex, groundColorMode: 'solid', groundCameraZones: false }, { fromSlider: true });
        });
        swatchesWrap.appendChild(sw);
      });

      groundColorRow.append(groundColorLbl, groundColorInput, swatchesWrap);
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
      const spawnOptRow = document.createElement('div');
      spawnOptRow.className = 'cvat3dpro-checks';
      spawnOptRow.dataset.role = 'spawn-assist-options';
      spawnOptRow.append(
        makeChk('Bám đất khi tạo', 'autoGroundOnSpawn', 'Khóa bóng preview sát mặt đường theo tia chuột & tự đáp đất khi click tạo cuboid mới (giữ Alt để đặt tự do trên cao)'),
        makeChk('Cỡ chuẩn', 'autoPriorOnSpawn', 'Tự áp kích thước chuẩn L×W×H theo nhãn (Car/Truck/Pedestrian...) ngay khi tạo box mới'),
        makeChk('Tự Fit', 'autoFitOnSpawn', 'Tự co giãn hộp sát cụm điểm LiDAR ngay khi tạo box mới (nếu có >=8 điểm)'),
      );
      yawPanel.append(yawRow1, yawRow2, spawnOptRow);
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

      const initQaSum = smart && typeof smart.getQAIssueSummary === 'function' ? smart.getQAIssueSummary() : null;
      const initDismissed = Number(initQaSum && initQaSum.dismissedJobCount) || 0;
      const restoreRow = document.createElement('div');
      restoreRow.className = 'cvat3dpro-row';
      restoreRow.dataset.role = 'qa-restore-row';
      restoreRow.style.display = initDismissed > 0 ? 'flex' : 'none';
      const restoreBtn = document.createElement('button');
      restoreBtn.type = 'button';
      restoreBtn.className = 'cvat3dpro-tag-btn';
      restoreBtn.dataset.role = 'qa-restore-btn';
      restoreBtn.textContent = `↺ Khôi phục ${initDismissed} lỗi QA đã tắt`;
      restoreBtn.title = 'Hiện lại toàn bộ cảnh báo QA hình học đã tắt thủ công bằng Shift+I trong job này';
      restoreBtn.addEventListener('click', () => {
        if (smart && typeof smart.restoreDismissedQAIssues === 'function') {
          smart.restoreDismissedQAIssues(false);
        }
      });
      restoreRow.appendChild(restoreBtn);
      root.appendChild(restoreRow);
    }

    if (inDarkDrawer) {
      root.style.marginTop = '0';
      root.style.borderTop = 'none';
      root.style.paddingTop = '0';
    }
    return root;
  }

  function syncWorklogPanelInPlace() {
    const logger = window.__CVAT3DPRO_LOGGER__;
    if (!logger || typeof logger.getLiveSnapshot !== 'function') return;
    const snap = logger.getLiveSnapshot();
    const U = window.__CVAT3DPRO_LOG_UTILS__;
    const fmtHms = U && typeof U.formatDurationHms === 'function' ? U.formatDurationHms : ((ms) => `${Math.floor((ms || 0) / 1000)}s`);
    const fmtShort = U && typeof U.formatDurationShort === 'function' ? U.formatDurationShort : ((ms) => `${Math.floor((ms || 0) / 1000)}s`);
    const labelsVi = (U && U.ACTION_LABELS_VI) || {};

    const stateLabelMap = {
      active: '● Đang ghi',
      idle: '◐ Nhàn rỗi',
      away: '◌ Rời tab',
      paused: '❚❚ Tạm dừng',
      disabled: '○ Đã tắt',
    };
    const dotCls = snap.state === 'active' ? 'rec' : ((snap.state === 'idle' || snap.state === 'away') ? 'idle' : 'paused');
    const sess = snap.currentSession;
    const ov = snap.overview || {};

    document.querySelectorAll('.cvat3dpro-panel').forEach((panel) => {
      const tabDot = panel.querySelector('[data-role="log-tab-dot"]');
      if (tabDot) tabDot.className = `cvat3dpro-dot ${dotCls}`;

      const timerEl = panel.querySelector('[data-role="log-timer"]');
      if (!timerEl) return;

      const statusEl = panel.querySelector('[data-role="log-status"]');
      if (statusEl) {
        statusEl.textContent = stateLabelMap[snap.state] || '● Đang ghi';
        statusEl.className = `cvat3dpro-log-status is-${snap.state}`;
      }
      timerEl.textContent = fmtHms(sess ? sess.activeMs : 0);

      const pauseBtn = panel.querySelector('[data-role="log-pause-btn"]');
      if (pauseBtn) {
        pauseBtn.textContent = snap.manualPaused ? '▶ Tiếp' : '❚❚ Tạm dừng';
      }

      const jobMeta = panel.querySelector('[data-role="log-job-meta"]');
      if (jobMeta) {
        const jobTxt = sess ? `Job #${sess.jobId || 0}` : 'Chưa vào job';
        const frameTxt = snap.currentFrame !== null && snap.currentFrame !== undefined
          ? `F#${snap.currentFrame} (${fmtShort(snap.currentFrameStats ? snap.currentFrameStats.activeMs : 0)})`
          : 'F#--';
        const modeTxt = sess && sess.hostMode === 'online' ? 'Online' : 'Local';
        // "Idle Ns" read like idle time was being counted while Active was still ticking: it is really the time since
        // the last input, measured against the idle threshold.
        const idleSec = snap.idleSecNow || 0;
        const limitSec = (snap.config && snap.config.idleThresholdSec) || 60;
        const idleTxt = ({
          idle: `Đang nghỉ · ${idleSec}s không thao tác`,
          away: 'Rời tab',
          paused: 'Tạm dừng',
          disabled: 'Tắt ghi log',
        })[snap.state] || `Chưa thao tác ${idleSec}s / ${limitSec}s`;
        jobMeta.textContent = `${jobTxt} · ${modeTxt} · ${frameTxt} · ${idleTxt}`;
        jobMeta.title = `Active chỉ dừng khi không thao tác quá ${limitSec}s (đổi ở ô "Nghỉ") hoặc khi rời tab.`;
      }

      const kpiAct = panel.querySelector('[data-role="log-kpi-actions"]');
      if (kpiAct) kpiAct.textContent = String(sess ? sess.totalActions : 0);

      const kpiBox = panel.querySelector('[data-role="log-kpi-boxes"]');
      if (kpiBox) {
        kpiBox.textContent = sess
          ? `+${sess.boxesCreated} / ✎${sess.boxesModified} / ✕${sess.boxesDeleted}`
          : '+0 / ✎0 / ✕0';
      }

      const kpiFrames = panel.querySelector('[data-role="log-kpi-frames"]');
      if (kpiFrames && sess) {
        const fCnt = Math.max(sess.framesVisitedCount || 0, Object.keys(sess.perFrame || {}).length);
        const avgS = fCnt > 0 ? ((sess.activeMs / 1000) / fCnt).toFixed(1) : '0.0';
        kpiFrames.textContent = `${fCnt}f (${avgS}s/f)`;
      }

      const kpiRate = panel.querySelector('[data-role="log-kpi-rate"]');
      if (kpiRate && sess) {
        const bph = sess.activeMs > 0
          ? (((sess.boxesCreated + sess.boxesModified) / (sess.activeMs / 3600000))).toFixed(1)
          : '0.0';
        kpiRate.textContent = `${bph} box/h`;
      }

      const ovLine = panel.querySelector('[data-role="log-overview"]');
      if (ovLine) {
        const evMaxK = Math.round(((snap.config && snap.config.maxEvents) || 50000) / 1000);
        ovLine.textContent = `Tổng lưu: ${ov.totalSessions || 0} phiên · ${ov.totalActions || 0}/${evMaxK}k log · ${fmtHms(ov.totalActiveMs || 0)}`;
      }

      const ls = snap.localSync || {};
      const clearDirBtn = panel.querySelector('[data-role="log-clear-dir-btn"]');
      if (clearDirBtn) {
        clearDirBtn.style.display = ls.dirConnected ? 'inline-flex' : 'none';
      }
      const srvCb = panel.querySelector('[data-role="log-server-sync-cb"]');
      if (srvCb && document.activeElement !== srvCb) {
        srvCb.checked = Boolean(snap.config && snap.config.localServerSync);
      }
      const localStatEl = panel.querySelector('[data-role="log-local-status"]');
      if (localStatEl) {
        const parts = [];
        if (ls.dirConnected) {
          parts.push(`📁 ${ls.dirName}${ls.dirLastSavedAt ? ` (${ls.dirLastSavedAt})` : ''}`);
        } else if (ls.dirError) {
          parts.push(`📁 ${ls.dirError}`);
        } else {
          parts.push('📁 Chưa chọn thư mục');
        }
        if (ls.serverEnabled) {
          if (ls.serverStatus === 'ok') {
            parts.push(`🖥 :5055 OK${ls.serverLastSavedAt ? ` (${ls.serverLastSavedAt})` : ''}`);
          } else if (ls.serverStatus === 'offline') {
            parts.push('🖥 :5055 Offline');
          } else {
            parts.push('🖥 :5055 Chờ');
          }
        }
        localStatEl.textContent = parts.join(' · ');
      }

      const feedList = panel.querySelector('[data-role="log-recent"]');
      if (feedList) {
        const recent = Array.isArray(snap.recentEvents) ? snap.recentEvents : [];
        if (!recent.length) {
          const emptyEl = document.createElement('div');
          emptyEl.className = 'cvat3dpro-log-empty';
          emptyEl.textContent = 'Chưa có thao tác nào được ghi trong phiên này.';
          feedList.replaceChildren(emptyEl);
        } else {
          const rows = recent.map((ev) => {
            const item = document.createElement('div');
            item.className = 'cvat3dpro-log-item';
            const tStr = String(ev.tsIso || '').slice(11, 19) || '--:--:--';
            const nameStr = labelsVi[ev.type] || ev.type;
            const idPart = ev.clientID !== null && ev.clientID !== undefined ? ` #${ev.clientID}` : '';
            const fPart = ev.frame !== null && ev.frame !== undefined ? `F${ev.frame}` : '';
            const left = document.createElement('span');
            left.className = 'cvat3dpro-log-item-main';
            left.textContent = `${tStr} · ${nameStr}${idPart}`;
            const right = document.createElement('span');
            right.className = 'cvat3dpro-log-item-sub';
            right.textContent = fPart;
            item.append(left, right);
            return item;
          });
          feedList.replaceChildren(...rows);
        }
      }
    });
  }

  function saveDockPos(pos) {
    if (pos && Number.isFinite(Number(pos.x)) && Number.isFinite(Number(pos.y))) {
      dockCustomPos = { x: Math.round(Number(pos.x)), y: Math.round(Number(pos.y)) };
      try { window.localStorage.setItem(DOCK_POS_KEY, JSON.stringify(dockCustomPos)); } catch { /* ignore */ }
    } else {
      dockCustomPos = null;
      try { window.localStorage.removeItem(DOCK_POS_KEY); } catch { /* ignore */ }
    }
  }

  function clampDockPos(x, y, perspEl, dock) {
    const pRect = perspEl && typeof perspEl.getBoundingClientRect === 'function' ? perspEl.getBoundingClientRect() : null;
    const dRect = dock && typeof dock.getBoundingClientRect === 'function' ? dock.getBoundingClientRect() : null;
    const pw = (pRect && pRect.width > 0) ? pRect.width : (perspEl && (perspEl.offsetWidth || perspEl.clientWidth)) || 0;
    const ph = (pRect && pRect.height > 0) ? pRect.height : (perspEl && (perspEl.offsetHeight || perspEl.clientHeight)) || 0;
    const dw = (dRect && dRect.width > 0) ? dRect.width : (dock && (dock.offsetWidth || dock.clientWidth)) || 0;
    const dh = (dRect && dRect.height > 0) ? dRect.height : (dock && (dock.offsetHeight || dock.clientHeight)) || 0;
    const margin = 8;
    const maxX = pw > 0 ? Math.max(margin, pw - dw - margin) : Math.max(margin, x);
    const maxY = ph > 0 ? Math.max(margin, ph - dh - margin) : Math.max(margin, y);
    return {
      x: Math.round(Math.max(margin, Math.min(maxX, Number(x) || 0))),
      y: Math.round(Math.max(margin, Math.min(maxY, Number(y) || 0))),
    };
  }

  function applyDockPosition(perspEl, dock) {
    if (!perspEl || !dock || !dock.style) return;
    if (dockCustomPos && Number.isFinite(dockCustomPos.x) && Number.isFinite(dockCustomPos.y)) {
      const c = clampDockPos(dockCustomPos.x, dockCustomPos.y, perspEl, dock);
      dockCustomPos = c;
      dock.style.left = `${c.x}px`;
      dock.style.top = `${c.y}px`;
      dock.style.transform = 'none';
      if (dock.classList && typeof dock.classList.add === 'function') dock.classList.add('is-custom-pos');
    } else {
      dock.style.left = '';
      dock.style.transform = '';
      dock.style.top = `${computeDockTopOffset(perspEl)}px`;
      if (dock.classList && typeof dock.classList.remove === 'function') dock.classList.remove('is-custom-pos');
    }
  }

  function bindDockDrag(dock, handleEl) {
    if (!dock || !handleEl) return;
    const startDrag = (ev) => {
      if (ev && ev.button !== undefined && ev.button !== 0) return;
      if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
      if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
      if (activeDockDragCleanup) {
        activeDockDragCleanup();
        activeDockDragCleanup = null;
      }
      const perspEl = dock.parentElement || document.querySelector('.cvat-canvas3d-perspective');
      if (!perspEl) return;
      const pRect = typeof perspEl.getBoundingClientRect === 'function' ? perspEl.getBoundingClientRect() : null;
      const dRect = typeof dock.getBoundingClientRect === 'function' ? dock.getBoundingClientRect() : null;
      const pw = (pRect && pRect.width > 0) ? pRect.width : (perspEl.offsetWidth || perspEl.clientWidth || 800);
      const dw = (dRect && dRect.width > 0) ? dRect.width : (dock.offsetWidth || dock.clientWidth || 300);
      const parsedLeft = parseFloat(dock.style && dock.style.left);
      const parsedTop = parseFloat(dock.style && dock.style.top);
      const startRelX = (dRect && pRect && dRect.width > 0 && pRect.width > 0)
        ? (dRect.left - pRect.left)
        : (Number.isFinite(parsedLeft) ? parsedLeft : Math.max(8, (pw - dw) * 0.5));
      const startRelY = (dRect && pRect && dRect.height > 0 && pRect.height > 0)
        ? (dRect.top - pRect.top)
        : (Number.isFinite(parsedTop) ? parsedTop : computeDockTopOffset(perspEl));
      const startClientX = Number(ev && ev.clientX) || 0;
      const startClientY = Number(ev && ev.clientY) || 0;

      if (dock.classList && typeof dock.classList.add === 'function') dock.classList.add('is-dragging');

      const onMove = (moveEv) => {
        if (moveEv && typeof moveEv.preventDefault === 'function') moveEv.preventDefault();
        const dx = (Number(moveEv && moveEv.clientX) || 0) - startClientX;
        const dy = (Number(moveEv && moveEv.clientY) || 0) - startClientY;
        const clamped = clampDockPos(startRelX + dx, startRelY + dy, perspEl, dock);
        dockCustomPos = clamped;
        applyDockPosition(perspEl, dock);
        syncDockToast(perspEl);
      };
      const cleanup = () => {
        window.removeEventListener('pointermove', onMove, true);
        window.removeEventListener('pointerup', onUp, true);
        window.removeEventListener('pointercancel', onUp, true);
        if (dock.classList && typeof dock.classList.remove === 'function') dock.classList.remove('is-dragging');
        activeDockDragCleanup = null;
      };
      const onUp = () => {
        cleanup();
        saveDockPos(dockCustomPos);
      };
      activeDockDragCleanup = cleanup;
      window.addEventListener('pointermove', onMove, true);
      window.addEventListener('pointerup', onUp, true);
      window.addEventListener('pointercancel', onUp, true);
    };

    handleEl.addEventListener('pointerdown', startDrag);
    handleEl.addEventListener('dblclick', (ev) => {
      if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
      const perspEl = dock.parentElement || document.querySelector('.cvat-canvas3d-perspective');
      saveDockPos(null);
      if (perspEl) {
        applyDockPosition(perspEl, dock);
        syncDockToast(perspEl);
      }
    });
    dock.addEventListener('pointerdown', (ev) => {
      if (ev && ev.target === dock) startDrag(ev);
    });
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

    const dragHandle = document.createElement('span');
    dragHandle.className = 'cvat3dpro-dock-drag-handle';
    dragHandle.dataset.role = 'dock-drag-handle';
    dragHandle.setAttribute('aria-label', 'Kéo để di chuyển thanh công cụ');
    dragHandle.title = 'Kéo để di chuyển thanh công cụ · Nháy đúp để đưa về mặc định';
    dragHandle.textContent = '⋮⋮';
    bindDockDrag(dock, dragHandle);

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
      const colBadge = document.createElement('span');
      colBadge.className = 'cvat3dpro-qa-badge is-hidden';
      colBadge.dataset.role = 'qa-badge';
      colBadge.setAttribute('aria-hidden', 'true');
      expBtn.appendChild(colBadge);
      dock.append(dragHandle, expBtn);
      return dock;
    }

    dock.appendChild(dragHandle);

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
    const qaBtn = mkBtn(
      '✓ QA',
      'I',
      'Nhảy tới CVAT Issue / lỗi hộp (Phím I · Shift+I / Shift+Click: Đóng Issue hoặc tắt lỗi thủ công · Alt+Click: Khôi phục lỗi QA đã tắt)',
      (e) => {
        if (!smart) return;
        if (e && e.altKey && typeof smart.restoreDismissedQAIssues === 'function') {
          smart.restoreDismissedQAIssues(false);
        } else if (e && e.shiftKey && typeof smart.resolveActiveCvatIssue === 'function') {
          smart.resolveActiveCvatIssue();
        } else {
          smart.jumpNextQAIssue();
        }
      },
    );
    qaBtn.dataset.role = 'qa-btn';
    const qaBadge = document.createElement('span');
    qaBadge.className = 'cvat3dpro-qa-badge is-hidden';
    qaBadge.dataset.role = 'qa-badge';
    qaBadge.setAttribute('aria-hidden', 'true');
    qaBtn.appendChild(qaBadge);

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
      mkBtn(
        '↤ Nối',
        'E',
        'Kéo track đã chọn về frame hiện tại khi vật thể xuất hiện sớm hơn (hoặc muộn hơn) keyframe đầu — giữ nguyên ID & kích thước, Undo được (Phím E · Shift+E: chọn ID track)',
        (e) => smart && smart.extendTrackHere({ promptForId: Boolean(e.shiftKey) }),
      ),
      qaBtn,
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
    const scope = (typeof perspEl.closest === 'function' && perspEl.closest('.cvat-canvas-grid-root, .cvat-canvas3d-views'))
      || perspEl.parentElement
      || document;
    const toolbar = scope.querySelector('.cvat-grid-layout-common-setups')
      || document.querySelector('.cvat-grid-layout-common-setups');
    if (!toolbar || typeof toolbar.getBoundingClientRect !== 'function') return defaultTop;
    const toolbarRect = toolbar.getBoundingClientRect();
    if (!toolbarRect || toolbarRect.height <= 0 || toolbarRect.width <= 0) return defaultTop;
    const horizOverlap = toolbarRect.right > perspRect.left && toolbarRect.left < perspRect.right;
    if (!horizOverlap) return defaultTop;
    return Math.min(72, Math.max(defaultTop, Math.ceil(toolbarRect.bottom - perspRect.top) + 10));
  }

  function updateDockPosition() {
    const perspEl = document.querySelector('.cvat-canvas3d-perspective');
    if (!perspEl) return;
    const dock = perspEl.querySelector('.cvat3dpro-dock');
    if (!dock) return;
    applyDockPosition(perspEl, dock);
    syncDockToast(perspEl);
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
      if (dock && (dock.offsetHeight > 0 || dockCustomPos)) {
        const pRect = typeof perspEl.getBoundingClientRect === 'function' ? perspEl.getBoundingClientRect() : null;
        const ph = (pRect && pRect.height > 0) ? pRect.height : (perspEl.offsetHeight || 0);
        const dockTop = Number.isFinite(dock.offsetTop) && dock.offsetTop > 0
          ? dock.offsetTop
          : (parseFloat(dock.style && dock.style.top) || 40);
        const dockH = dock.offsetHeight || 30;
        if (ph > 0 && dockTop + dockH + 34 > ph && dockTop >= 36) {
          toastEl.style.top = `${Math.max(8, dockTop - 28)}px`;
        } else {
          toastEl.style.top = `${dockTop + dockH + 6}px`;
        }
        if (dockCustomPos && pRect && pRect.width > 0 && dock.offsetWidth > 0) {
          const cx = Math.max(80, Math.min(pRect.width - 80, dockCustomPos.x + dock.offsetWidth * 0.5));
          toastEl.style.left = `${Math.round(cx)}px`;
        } else {
          toastEl.style.left = '';
        }
      } else {
        toastEl.style.top = '';
        toastEl.style.left = '';
      }
      if (toastClearTimer) clearTimeout(toastClearTimer);
      toastClearTimer = setTimeout(() => syncDockToast(perspEl), 4200);
    } else if (toastEl) {
      toastEl.remove();
    }
  }

  function syncDockQABadge() {
    const smart = window.__CVAT3DPRO_SMART__;
    const summary = smart && typeof smart.getQAIssueSummary === 'function'
      ? smart.getQAIssueSummary()
      : {
          frameCount: 0,
          frameCvatCount: 0,
          frameGeoCount: 0,
          jobCvatOpenCount: 0,
          otherFrameCvatCount: 0,
        };
    const count = Number(summary.frameCount) || 0;
    const jobOpen = Number(summary.jobCvatOpenCount) || 0;

    document.querySelectorAll('.cvat3dpro-dock [data-role="qa-badge"]').forEach((badge) => {
      if (count > 0) {
        badge.textContent = count > 99 ? '99+' : String(count);
        badge.className = 'cvat3dpro-qa-badge';
      } else if (jobOpen > 0) {
        badge.textContent = jobOpen > 99 ? '99+' : String(jobOpen);
        badge.className = 'cvat3dpro-qa-badge is-other-frame';
      } else {
        badge.textContent = '';
        badge.className = 'cvat3dpro-qa-badge is-hidden';
      }
    });

    const dismissedJob = Number(summary.dismissedJobCount) || 0;
    const tipParts = [
      `Frame hiện tại: ${count} mục (CVAT Issue: ${summary.frameCvatCount || 0}, QA hình học: ${summary.frameGeoCount || 0})`,
      `Tổng CVAT Issue đang mở trên job: ${jobOpen}`,
      'Phím I: nhảy tới lỗi tiếp theo (tự chuyển frame nếu frame này sạch)',
      'Shift+I / Shift+Click: Đóng CVAT Issue hoặc tắt lỗi QA thủ công',
    ];
    if (dismissedJob > 0) {
      tipParts.push(`Đã tắt thủ công: ${dismissedJob} lỗi QA (Alt+Click để khôi phục)`);
    }
    const qaTip = tipParts.join(' · ');
    document.querySelectorAll('.cvat3dpro-dock [data-role="qa-btn"]').forEach((btn) => {
      btn.title = qaTip;
      btn.setAttribute('aria-label', qaTip);
    });
    document.querySelectorAll('.cvat3dpro-panel [data-role="qa-restore-row"]').forEach((row) => {
      row.style.display = dismissedJob > 0 ? 'flex' : 'none';
    });
    document.querySelectorAll('.cvat3dpro-panel [data-role="qa-restore-btn"]').forEach((btn) => {
      btn.textContent = `↺ Khôi phục ${dismissedJob} lỗi QA đã tắt`;
    });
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
    applyDockPosition(perspEl, nextDock);
    syncDockToast(perspEl);
    syncDockQABadge();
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
      const gColorMode = nextSettings.groundColorMode || (nextSettings.groundCameraZones === false ? 'solid' : 'cam360');
      const gCamZonesOn = gColorMode === 'cam360';
      const gModeSel = panel.querySelector('[data-role="ground-mode-select"]');
      if (gModeSel && document.activeElement !== gModeSel) {
        gModeSel.value = gColorMode;
      }
      const gDepthBar = panel.querySelector('[data-role="ground-depth-legend"]');
      if (gDepthBar) gDepthBar.style.display = gColorMode === 'depth' ? 'flex' : 'none';
      const gRangeBar = panel.querySelector('[data-role="ground-range-legend"]');
      if (gRangeBar) gRangeBar.style.display = gColorMode === 'range' ? 'flex' : 'none';
      const gCamZonesChk = panel.querySelector('[data-role="ground-cam-zones-chk"]');
      if (gCamZonesChk && document.activeElement !== gCamZonesChk) {
        gCamZonesChk.checked = Boolean(nextSettings.showGroundPlane && gCamZonesOn);
      }
      const gColorRow = panel.querySelector('[data-role="ground-color-row"]');
      if (gColorRow) {
        gColorRow.classList.toggle('cvat3dpro-row-muted', gColorMode !== 'solid');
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
      const autoRigSel = panel.querySelector('[data-role="auto360-rig-select"]');
      if (autoRigSel && document.activeElement !== autoRigSel) {
        autoRigSel.value = nextSettings.auto360RigPreset || 'auto';
      }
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
    syncWorklogPanelInPlace();
  }

  function ensureMounted() {
    const appBody = document.querySelector('.cvat-objects-appearance-content');
    const perspEl = document.querySelector('.cvat-canvas3d-perspective');
    const hostSig = JSON.stringify(B.detectHostAppearanceFeatures());
    const sidebarVisible = isHostAppearanceVisible();
    const fabMissing = !sidebarVisible && !document.querySelector('.cvat3dpro-fab');
    const fabStale = sidebarVisible && Boolean(document.querySelector('.cvat3dpro-fab'));
    const dockMissing = Boolean(perspEl && (perspEl !== lastDockHost || !perspEl.querySelector('.cvat3dpro-dock')));

    const slotUpdated = Boolean(appBody && (appBody !== lastMountHost || !appBody.querySelector('.cvat3dpro-sidebar-slot')));
    if (
      slotUpdated ||
      dockMissing ||
      hostSig !== lastHostSig ||
      fabMissing ||
      fabStale
    ) {
      rerenderPanels();
    } else {
      updateDockPosition();
      syncDockQABadge();
      syncWorklogPanelInPlace();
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

  function onQaBadgeEvent() {
    syncDockQABadge();
  }

  function onWorklogTickEvent() {
    syncWorklogPanelInPlace();
  }

  function startUIPanel(store) {
    activeStore = store;
    document.body.classList.add('cvat3dpro-active');
    applyCompactBodyClass();
    rerenderPanels();
    syncWorklogPanelInPlace();
    window.addEventListener(B.SETTINGS_EVENT, onSettingsEvent);
    window.addEventListener('cvat:vf3d-proj-mode', rerenderPanels);
    window.addEventListener('cvat3dpro:storage-changed', rerenderPanels);
    window.addEventListener('cvat3dpro:toast', onToastEvent);
    window.addEventListener('cvat3dpro:qa-badge-update', onQaBadgeEvent);
    window.addEventListener('cvat3dpro:worklog-tick', onWorklogTickEvent);
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('resize', updateDockPosition);
    }
  }

  function stopUIPanel() {
    activeStore = null;
    drawerOpen = false;
    lastMountHost = null;
    lastDockHost = null;
    lastHostSig = '';
    if (activeDockDragCleanup) {
      activeDockDragCleanup();
      activeDockDragCleanup = null;
    }
    if (toastClearTimer) {
      clearTimeout(toastClearTimer);
      toastClearTimer = null;
    }
    window.removeEventListener(B.SETTINGS_EVENT, onSettingsEvent);
    window.removeEventListener('cvat:vf3d-proj-mode', rerenderPanels);
    window.removeEventListener('cvat3dpro:storage-changed', rerenderPanels);
    window.removeEventListener('cvat3dpro:toast', onToastEvent);
    window.removeEventListener('cvat3dpro:qa-badge-update', onQaBadgeEvent);
    window.removeEventListener('cvat3dpro:worklog-tick', onWorklogTickEvent);
    if (typeof window.removeEventListener === 'function') {
      window.removeEventListener('resize', updateDockPosition);
    }
    document.body.classList.remove('cvat3dpro-active', 'cvat3dpro-compact-ui');
    document.querySelectorAll('.cvat3dpro-sidebar-slot, .cvat3dpro-fab, .cvat3dpro-drawer, .cvat3dpro-dock, .cvat3dpro-dock-toast').forEach((el) => el.remove());
  }

  window.__CVAT3DPRO_UI__ = {
    startUIPanel,
    stopUIPanel,
    ensureMounted,
    rerenderPanels,
    syncPerspectiveDock,
    syncDockQABadge,
    syncWorklogPanelInPlace,
  };
})();
