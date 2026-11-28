/* eslint-disable no-unused-vars */
import { assert, fs, path, execFileSync, require, vm, EXT_DIR, M, runTest } from '../_harness.mjs';

runTest('projection2d_overlay_never_shifts_cvat_context_images', async () => {
  const sampleCalibPath = process.env.CVAT3DPRO_SAMPLE_CALIB || '';
  const makeEl = (tagName = 'div') => {
    const el = {
      tagName: tagName.toUpperCase(),
      className: '',
      textContent: '',
      width: 0,
      height: 0,
      style: {},
      dataset: {},
      children: [],
      parentElement: null,
      offsetParent: null,
      offsetLeft: 0,
      offsetTop: 999,
      clientLeft: 0,
      clientTop: 0,
      scrollLeft: 0,
      scrollTop: 0,
      _rect: { left: 0, top: 0, width: 320, height: 180 },
      _attrs: {},
      classList: {
        contains: (c) => el.className.split(/\s+/).includes(c),
        toggle: (cls, on) => {
          const set = new Set(el.className.split(/\s+/).filter(Boolean));
          if (on === undefined ? !set.has(cls) : on) set.add(cls);
          else set.delete(cls);
          el.className = Array.from(set).join(' ');
        },
      },
      setAttribute(k, v) { this._attrs[k] = String(v); },
      addEventListener() {},
      getBoundingClientRect() { return this._rect; },
      getContext() {
        return {
          clearRect() {}, save() {}, restore() {}, beginPath() {}, closePath() {},
          moveTo() {}, lineTo() {}, stroke() {}, fill() {}, setLineDash() {},
          strokeRect() {}, fillRect() {}, fillText() {},
          measureText(t) { return { width: String(t).length * 7 }; },
        };
      },
      appendChild(ch) {
        ch.parentElement = this;
        this.children.push(ch);
        return ch;
      },
      append(...args) {
        args.forEach((ch) => this.appendChild(ch));
      },
      remove() {
        if (this.parentElement) {
          this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
          this.parentElement = null;
        }
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (sel === '.cvat-context-image-wrapper' && cur.className.split(/\s+/).includes('cvat-context-image-wrapper')) {
            return cur;
          }
          cur = cur.parentElement;
        }
        return null;
      },
      _matches(sel) {
        if (sel.includes(',')) {
          return sel.split(',').some((part) => this._matches(part.trim()));
        }
        if (sel.startsWith('.')) {
          return this.className.split(/\s+/).includes(sel.slice(1));
        }
        if (sel === 'canvas:not(.cvat3dpro-proj2d-canvas):not(.cvat-cuboid-projection-overlay)' ||
            sel === ':scope > canvas:not(.cvat3dpro-proj2d-canvas):not(.cvat-cuboid-projection-overlay)') {
          const cls = this.className.split(/\s+/);
          return this.tagName === 'CANVAS' && !cls.includes('cvat3dpro-proj2d-canvas') && !cls.includes('cvat-cuboid-projection-overlay');
        }
        if (sel === 'canvas.cvat3dpro-proj2d-canvas') {
          return this.tagName === 'CANVAS' && this.className.split(/\s+/).includes('cvat3dpro-proj2d-canvas');
        }
        if (sel === 'canvas.cvat-cuboid-projection-overlay') {
          return this.tagName === 'CANVAS' && this.className.split(/\s+/).includes('cvat-cuboid-projection-overlay');
        }
        return false;
      },
      querySelector(sel) {
        if (sel.startsWith(':scope > ')) {
          const sub = sel.slice(':scope > '.length);
          return this.children.find((ch) => ch._matches(sub)) || null;
        }
        const stack = [...this.children];
        while (stack.length) {
          const n = stack.shift();
          if (n._matches(sel)) return n;
          stack.unshift(...n.children);
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const stack = [...this.children];
        while (stack.length) {
          const n = stack.shift();
          if (n._matches(sel)) out.push(n);
          stack.unshift(...n.children);
        }
        return out;
      },
    };
    return el;
  };

  const docBody = makeEl('body');
  docBody._rect = { left: 0, top: 0, width: 1400, height: 900 };
  const card = makeEl('div');
  card.className = 'cvat-context-image-wrapper';
  const header = makeEl('div');
  header.className = 'cvat-context-image-header';
  header.textContent = 'CAM_BACK';
  const origCanvas = makeEl('canvas');
  origCanvas.width = 1920;
  origCanvas.height = 1020;
  origCanvas._rect = { left: 820, top: 100, width: 320, height: 180 };
  const hostProjCanvas = makeEl('canvas');
  hostProjCanvas.className = 'cvat-cuboid-projection-overlay';
  const staleOverlay = makeEl('canvas');
  staleOverlay.className = 'cvat3dpro-proj2d-canvas';

  card.appendChild(header);
  card.appendChild(origCanvas);
  card.appendChild(hostProjCanvas);
  card.appendChild(staleOverlay);
  docBody.appendChild(card);

  const rafQueue = [];
  let memCalib = null;
  const p2dSandbox = {
    window: null,
    localStorage: { getItem: () => '3d+2d', setItem: () => {} },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: (cb) => { rafQueue.push(cb); return rafQueue.length; },
    document: {
      body: docBody,
      addEventListener: () => {},
      removeEventListener: () => {},
      createElement: (t) => {
        const el = makeEl(t);
        el.offsetParent = docBody;
        return el;
      },
      querySelectorAll: (sel) => docBody.querySelectorAll(sel),
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      CALIB_MEM_KEY: 'cvat3dpro_calib_store',
      CALIB_URL_DEFAULT: 'http://127.0.0.1:5055',
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      storageGet: async () => ({ cvat3dpro_calib_store: memCalib }),
      storageSet: async (obj) => { if ('cvat3dpro_calib_store' in obj) memCalib = obj.cvat3dpro_calib_store; return true; },
      fetchLocalHttp: async () => ({ ok: false }),
      get3DRuntime: () => ({ frameFilename: 's01f00.pcd', canvasInstance: {} }),
      getSettings: () => M.sanitizeSettings({ showDistanceToEgo: true }),
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: true }),
      getHostSelectedOnlyChecked: () => false,
      getCuboidsWithLiveTransforms: () => [
        { clientID: 1, label: 'Car', color: '#3b82f6', points: [0, -15, -1, 0, 0, Math.PI * 1.5, 4.4, 1.8, 1.5], occluded: false, isActive: true, isLive: false },
      ],
    },
  };
  p2dSandbox.window = p2dSandbox;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8'), p2dSandbox);

  const flushRaf = async () => {
    await Promise.resolve();
    await Promise.resolve();
    while (rafQueue.length) {
      const cb = rafQueue.shift();
      await cb();
    }
  };

  p2dSandbox.__CVAT3DPRO_PROJ2D__.startProjection2D({});
  await flushRaf();

  // Subcase A: No calib loaded on a host-painted card -> Auto 360° hit-test/rings layer reuses the existing canvas (never duplicates)
  assert.strictEqual(card.querySelectorAll('canvas.cvat3dpro-proj2d-canvas').length, 1, 'Host-painted card keeps exactly 1 hit-test/rings overlay (no duplicates)');

  // Subcase B: With calib loaded (VinFast cam01) -> overlay uses position:absolute + transform:none + getBoundingClientRect() bounds & respects host overlay
  header.textContent = 'cam01.jpg';
  const rawCalib = sampleCalibPath && fs.existsSync(sampleCalibPath)
    ? fs.readFileSync(sampleCalibPath, 'utf8')
    : JSON.stringify({
        cameras: {
          cam01: {
            T: [
              [1, 0, 0, 0],
              [0, 0, -1, 0],
              [0, -1, 0, 0],
              [0, 0, 0, 1],
            ],
            K: [
              [1000, 0, 960],
              [0, 1000, 510],
              [0, 0, 1],
            ],
            D: [0, 0, 0, 0, 0],
            size: [1920, 1020],
          },
        },
      });
  await p2dSandbox.__CVAT3DPRO_PROJ2D__.importCalibFiles([{ name: 'calib.json', text: async () => rawCalib }]);
  await flushRaf();

  const overlays = card.querySelectorAll('canvas.cvat3dpro-proj2d-canvas');
  assert.strictEqual(overlays.length, 1, 'Expected 1 overlay canvas when calib is loaded');
  const ov = overlays[0];
  assert.strictEqual(ov.style.position, 'absolute');
  assert.strictEqual(ov.style.transform, 'none');
  assert.strictEqual(ov.style.margin, '0');
  assert.strictEqual(ov.style.left, '820px');
  assert.strictEqual(ov.style.top, '100px');
  assert.strictEqual(ov.style.width, '320px');
  assert.strictEqual(ov.style.height, '180px');
  assert.strictEqual(header.querySelectorAll('.cvat3dpro-proj-btn').length, 1, 'Host-painted card without host header controls gets exactly 1 set of our controls');

  // Subcase C: CVAT Online enables 3D -> 2D (Auto 360°), skips duplicate controls when host has native overlay, & applies bridge backoff
  let onlineFetchCalls = 0;
  let onlineFrameName = 's01f01.pcd';
  const stockOnlineCard = makeEl('div');
  stockOnlineCard.className = 'cvat-context-image-wrapper';
  const stockOnlineHdr = makeEl('div');
  stockOnlineHdr.className = 'cvat-context-image-header';
  stockOnlineHdr.textContent = 'cam_front.jpg';
  const stockOnlineCanvas = makeEl('canvas');
  stockOnlineCanvas.width = 1920;
  stockOnlineCanvas.height = 1020;
  stockOnlineCanvas._rect = { left: 820, top: 320, width: 320, height: 180 };
  stockOnlineCard.appendChild(stockOnlineHdr);
  stockOnlineCard.appendChild(stockOnlineCanvas);
  docBody.appendChild(stockOnlineCard);

  const onlineP2dSandbox = {
    window: null,
    localStorage: { getItem: () => '3d+2d', setItem: () => {} },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: (cb) => { rafQueue.push(cb); return rafQueue.length; },
    document: p2dSandbox.document,
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      ...p2dSandbox.__CVAT3DPRO_BRIDGE__,
      storageGet: async () => ({ cvat3dpro_calib_store: null }),
      get3DRuntime: () => ({ frameFilename: onlineFrameName, relatedFiles: 1, canvasInstance: {} }),
      isCvatOnlineHost: () => true,
      fetchLocalHttp: async () => { onlineFetchCalls++; return { ok: false, status: 0 }; },
    },
  };
  onlineP2dSandbox.window = onlineP2dSandbox;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8'), onlineP2dSandbox);
  onlineP2dSandbox.__CVAT3DPRO_PROJ2D__.startProjection2D({});
  await flushRaf();
  assert.strictEqual(stockOnlineCard.querySelectorAll('canvas.cvat3dpro-proj2d-canvas').length, 1, 'CVAT Online renders Auto 360° 2D overlay on stock cards');
  assert.strictEqual(stockOnlineHdr.querySelectorAll('.cvat3dpro-proj-btn').length, 1, 'CVAT Online attaches 2D header controls on stock cards');
  assert.strictEqual(card.querySelectorAll('.cvat3dpro-proj-btn').length, 1, 'CVAT Online never duplicates controls on cards with host projection');
  assert.strictEqual(onlineFetchCalls, 1, 'Probes local bridge at most once before backoff');
  onlineFrameName = 's01f02.pcd';
  onlineP2dSandbox.__CVAT3DPRO_PROJ2D__.renderAllNow();
  assert.strictEqual(onlineFetchCalls, 1, 'Backoff prevents redundant local bridge fetches across next frames');
  stockOnlineCard.remove();

  // Subcase D: isCvatOnlineHost distinguishes online vs localhost / LAN, while UI & main enable 2D & logger on all CVAT hosts
  const checkHost = (hostname) => {
    const sb = {
      window: null,
      addEventListener: () => {},
      location: { hostname, pathname: '/tasks/1/jobs/1' },
      document: { title: 'CVAT', querySelector: () => null },
      __CVAT3DPRO_MATH__: M,
    };
    sb.window = sb;
    vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'cvat_bridge.js'), 'utf8'), sb);
    return sb.__CVAT3DPRO_BRIDGE__.isCvatOnlineHost();
  };
  assert.strictEqual(checkHost('cvat.edufun.ai'), true);
  assert.strictEqual(checkHost('app.cvat.ai'), true);
  assert.strictEqual(checkHost('localhost'), false);
  assert.strictEqual(checkHost('127.0.0.1'), false);
  assert.strictEqual(checkHost('192.168.1.10'), false);

  const panelSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'main.js'), 'utf8');
  assert.ok(!panelSrc.includes('hideProj2D'), 'ui_panel.js must not hide Tab 2D on CVAT Online');
  assert.ok(panelSrc.includes("sidebarTab === 'worklog'"), 'ui_panel.js exposes Tab Log');
  assert.ok(mainSrc.includes('__CVAT3DPRO_LOGGER__') && mainSrc.includes('startActivityLogger'));
});

runTest('real_vinfast_calib_projection_and_hit_test', () => {
  const sampleCalibPath = process.env.CVAT3DPRO_SAMPLE_CALIB || '';
  if (!sampleCalibPath || !fs.existsSync(sampleCalibPath)) return;
  const rawCalib = JSON.parse(fs.readFileSync(sampleCalibPath, 'utf8'));
  const parsed = M.parseRawCalibJson(rawCalib);
  assert.ok(parsed && parsed.defaultCameras && parsed.defaultCameras.cam01);
  const cam01 = parsed.defaultCameras.cam01;
  assert.equal(cam01.size[0], 1920);
  assert.equal(cam01.size[1], 1020);

  const calls = [];
  const fakeCtx = {
    save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
    stroke() {}, fill() {}, setLineDash() {},
    strokeRect(...a) { calls.push(['strokeRect', ...a]); },
    fillRect() {},
    fillText(...a) { calls.push(['fillText', ...a]); },
    measureText(t) { return { width: t.length * 7 }; },
  };
  const hits = M.drawProjectedCuboidsOnCanvas(
    fakeCtx, 1920, 1020, cam01,
    [{ clientID: 7, label: 'Car', color: '#3b82f6', points: [0, -15, -1.0, 0, 0, Math.PI * 1.5, 4.4, 1.8, 1.5], occluded: false, isActive: true, isLive: false }],
    '3d+2d', false, { showDistanceToEgo: true, highlightOutOfRangeM: 50 },
  );
  assert.equal(hits.length, 1);
  assert.ok(calls.some((c) => c[0] === 'fillText' && String(c[1]).includes('15.0m')));
});

runTest('cvat_local_proj2d_gallery_and_flexible_calib', async () => {
  // 1. Default r2max & flexible camera schemas (cam_front, flat K/T, raw calib)
  const r2 = M.computeDefaultR2Max([[1000, 0, 960], [0, 1000, 510], [0, 0, 1]], [1920, 1020]);
  assert.ok(r2 >= 1.2 && r2 <= 9.0, `Expected bounded r2max, got ${r2}`);

  const parsedNamed = M.parseRawCalibJson({
    cameras: {
      cam_front: {
        K: [1000, 0, 960, 0, 1000, 510, 0, 0, 1],
        T: [1, 0, 0, 0, 0, 0, -1, 0, 0, -1, 0, 0, 0, 0, 0, 1],
        size: [1920, 1020],
      },
      cam_back_left: {
        cam_intrinsic: [[900, 0, 640], [0, 900, 360], [0, 0, 1]],
        cam_to_velo: [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]],
        image_size: [1280, 720],
      },
    },
  });
  assert.ok(parsedNamed && parsedNamed.defaultCameras);
  assert.ok(parsedNamed.defaultCameras.cam_front && parsedNamed.defaultCameras.cam_back_left);
  assert.ok(Number.isFinite(parsedNamed.defaultCameras.cam_front.r2max));

  assert.strictEqual(M.extractCameraKey('0001_cam_front.jpg', parsedNamed.defaultCameras), 'cam_front');
  assert.strictEqual(M.extractCameraKey('cam_back_left_01.png', parsedNamed.defaultCameras), 'cam_back_left');
  assert.strictEqual(M.extractCameraKey('camera_1.jpg', { cam01: {} }), 'cam01');

  // 2. Projection overlay renders on CVAT Local cards (with toggle + mode btn), gallery modal thumbnails,
  // and skips header injection when patched host native `.cvat-context-image-proj-controls` is present
  const makeEl = (tag = 'div') => {
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      textContent: '',
      width: 0,
      height: 0,
      style: {},
      dataset: {},
      attributes: {},
      children: [],
      parentElement: null,
      offsetParent: null,
      offsetLeft: 0,
      offsetTop: 0,
      offsetWidth: 320,
      offsetHeight: 180,
      clientWidth: 320,
      clientHeight: 180,
      clientLeft: 0,
      clientTop: 0,
      scrollLeft: 0,
      scrollTop: 0,
      _rect: { left: 0, top: 0, width: 320, height: 180 },
      _ctxCalls: [],
      setAttribute(k, v) { this.attributes[k] = String(v); },
      appendChild(c) { c.parentElement = this; this.children.push(c); return c; },
      append(...args) { args.forEach((c) => this.appendChild(c)); },
      remove() {
        if (this.parentElement) {
          this.parentElement.children = this.parentElement.children.filter((x) => x !== this);
          this.parentElement = null;
        }
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          const parts = String(sel).split(',').map((s) => s.trim().replace(/^\./, ''));
          if (parts.some((p) => cur.className.split(/\s+/).includes(p))) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      getBoundingClientRect() { return { ...this._rect }; },
      getContext() {
        const calls = this._ctxCalls;
        return {
          clearRect(...a) { calls.push(['clearRect', ...a]); },
          save() {},
          restore() {},
          beginPath() {},
          closePath() {},
          moveTo() {},
          lineTo() {},
          stroke() { calls.push(['stroke']); },
          fill() {},
          setLineDash() {},
          strokeRect(...a) { calls.push(['strokeRect', ...a]); },
          fillRect() {},
          fillText(...a) { calls.push(['fillText', ...a]); },
          measureText: (t) => ({ width: String(t || '').length * 6 }),
        };
      },
      addEventListener() {},
      removeEventListener() {},
      classList: {
        toggle: () => {},
      },
      matchesSelector(sel) {
        const cls = this.className.split(/\s+/);
        if (sel.startsWith('.')) return cls.includes(sel.slice(1));
        if (sel === 'canvas.cvat3dpro-proj2d-canvas') return this.tagName === 'CANVAS' && cls.includes('cvat3dpro-proj2d-canvas');
        if (sel === 'canvas.cvat-cuboid-projection-overlay') return this.tagName === 'CANVAS' && cls.includes('cvat-cuboid-projection-overlay');
        if (sel.includes(':not(')) return this.tagName === 'CANVAS' && !cls.includes('cvat3dpro-proj2d-canvas') && !cls.includes('cvat-cuboid-projection-overlay');
        return false;
      },
      querySelectorAll(sel) {
        const res = [];
        const walk = (n) => {
          for (const ch of n.children) {
            if (sel.split(',').some((p) => ch.matchesSelector(p.trim()))) res.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return res;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
    };
    el.classList = {
      toggle(cls, on) {
        const set = new Set(el.className.split(/\s+/).filter(Boolean));
        if (on) set.add(cls);
        else set.delete(cls);
        el.className = Array.from(set).join(' ');
      },
    };
    return el;
  };

  const body = makeEl('body');
  const stockCard = makeEl('div');
  stockCard.className = 'cvat-context-image-wrapper';
  const stockHdr = makeEl('div');
  stockHdr.className = 'cvat-context-image-header';
  stockHdr.textContent = '0001_cam_front.jpg';
  const stockCanvas = makeEl('canvas');
  stockCanvas.width = 1920;
  stockCanvas.height = 1020;
  stockCard.append(stockHdr, stockCanvas);

  const patchedCard = makeEl('div');
  patchedCard.className = 'cvat-context-image-wrapper';
  const patchedHdr = makeEl('div');
  patchedHdr.className = 'cvat-context-image-header';
  const nativeCtrl = makeEl('div');
  nativeCtrl.className = 'cvat-context-image-proj-controls';
  patchedHdr.appendChild(nativeCtrl);
  const patchedTitle = makeEl('div');
  patchedTitle.textContent = 'cam_back_left.jpg';
  patchedHdr.appendChild(patchedTitle);
  const patchedCanvas = makeEl('canvas');
  patchedCanvas.width = 1280;
  patchedCanvas.height = 720;
  patchedCard.append(patchedHdr, patchedCanvas);

  const galleryItem = makeEl('div');
  galleryItem.className = 'cvat-context-image-gallery-item';
  const galleryName = makeEl('span');
  galleryName.className = 'cvat-context-image-gallery-item-name';
  galleryName.textContent = 'cam_front';
  const galleryCanvas = makeEl('canvas');
  galleryCanvas.width = 1920;
  galleryCanvas.height = 1020;
  galleryItem.append(galleryName, galleryCanvas);

  body.append(stockCard, patchedCard, galleryItem);

  const rafQ = [];
  let modeMem = '3d+2d';
  const p2dBox = {
    window: null,
    localStorage: { getItem: () => modeMem, setItem: (_k, v) => { modeMem = v; } },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: (cb) => { rafQ.push(cb); return rafQ.length; },
    document: {
      body,
      addEventListener: () => {},
      removeEventListener: () => {},
      createElement: (t) => {
        const e = makeEl(t);
        e.offsetParent = body;
        return e;
      },
      querySelectorAll: (s) => body.querySelectorAll(s),
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      CALIB_MEM_KEY: 'cvat3dpro_calib_store',
      CALIB_URL_DEFAULT: 'http://127.0.0.1:5055',
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      isCvatOnlineHost: () => false,
      storageGet: async () => ({ cvat3dpro_calib_store: parsedNamed }),
      storageSet: async () => true,
      fetchLocalHttp: async () => ({ ok: false }),
      get3DRuntime: () => ({ frameFilename: '000001.pcd', canvasInstance: {} }),
      getSettings: () => M.sanitizeSettings({ showDistanceToEgo: true }),
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: false }),
      getHostSelectedOnlyChecked: () => false,
      getCuboidsWithLiveTransforms: () => [
        { clientID: 7, label: 'Car', color: '#3b82f6', points: [0, -15, 0, 0, 0, 0, 4.5, 1.9, 1.55], occluded: false, isActive: true, isLive: false },
      ],
    },
  };
  p2dBox.window = p2dBox;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8'), p2dBox);
  p2dBox.__CVAT3DPRO_PROJ2D__.startProjection2D({});
  await Promise.resolve();
  await Promise.resolve();
  while (rafQ.length) await rafQ.shift()();

  assert.strictEqual(stockHdr.querySelectorAll('.cvat3dpro-proj-controls').length, 1);
  assert.strictEqual(stockHdr.querySelectorAll('.cvat3dpro-proj-toggle').length, 1);
  assert.strictEqual(stockHdr.querySelectorAll('.cvat3dpro-proj-btn').length, 1);
  assert.strictEqual(patchedHdr.querySelectorAll('.cvat3dpro-proj-controls').length, 0, 'Must skip duplicate header controls when patched host provides native controls');

  const gOv = galleryItem.querySelector('canvas.cvat3dpro-proj2d-canvas');
  assert.ok(gOv && gOv._ctxCalls.some((c) => c[0] === 'stroke'), 'Gallery modal thumbnail must receive live 2D projection');

  const toggled = p2dBox.__CVAT3DPRO_PROJ2D__.toggleProjMode();
  assert.strictEqual(toggled, 'off');
  const restored = p2dBox.__CVAT3DPRO_PROJ2D__.toggleProjMode();
  assert.strictEqual(restored, '3d+2d');

  // 3. tools/calib_server.py exists cleanly inside repo
  assert.ok(fs.existsSync(path.join(EXT_DIR, 'tools', 'calib_server.py')));
});

runTest('realtime_auto360_and_cvat_image_meta_projection', () => {
  // 1. Official CVAT cvat-image-meta 3x4 extrinsic support
  const metaCal = M.normalizeCamerasDict({
    format: 'cvat-image-meta',
    camera_name: 'CAM_FRONT',
    camera: {
      intrinsic_matrix: [[1000, 0, 960], [0, 1000, 540], [0, 0, 1]],
      distortion_coefficients: [0, 0, 0, 0, 0],
      image_size: [1920, 1080],
    },
    extrinsic_matrix: [[0, -1, 0, 0], [0, 0, -1, 0], [1, 0, 0, 0]],
  });
  assert.ok(metaCal && metaCal.cam_front, 'Must normalize official cvat-image-meta format');
  assert.strictEqual(metaCal.cam_front.T.length, 4);
  assert.deepStrictEqual(metaCal.cam_front.size, [1920, 1080]);

  // 2. Auto 360 azimuth inference & pinhole camera synthesis
  assert.strictEqual(M.inferAuto360AzimuthDeg('cam_front', 0, 4), 0);
  assert.strictEqual(M.inferAuto360AzimuthDeg('cam_back', 1, 4), 180);
  assert.strictEqual(M.inferAuto360AzimuthDeg('cam_left', 2, 4), 90);
  assert.strictEqual(M.inferAuto360AzimuthDeg('cam_right', 3, 4), -90);
  assert.strictEqual(M.inferAuto360AzimuthDeg('cam01', 0, 4, ['cam01', 'cam02', 'cam03', 'cam04']), 0);
  assert.strictEqual(M.inferAuto360AzimuthDeg('cam02', 1, 4, ['cam01', 'cam02', 'cam03', 'cam04']), -90);

  const frontAuto = M.buildAuto360CameraCalib(1920, 1020, 0, 90, 0);
  const frontProj = M.projectCamPoint(M.worldToCamPoint([15, 0, 0], frontAuto.T), frontAuto, 1, 1);
  assert.ok(frontProj && Math.abs(frontProj[0] - 960) < 1e-4 && Math.abs(frontProj[1] - 510) < 1e-4);
  const leftAuto = M.buildAuto360CameraCalib(1920, 1020, 90, 90, 0);
  const leftProj = M.projectCamPoint(M.worldToCamPoint([0, 15, 0], leftAuto.T), leftAuto, 1, 1);
  assert.ok(leftProj && Math.abs(leftProj[0] - 960) < 1e-4 && Math.abs(leftProj[1] - 510) < 1e-4);

  // 3. Synchronous zero-file Auto 360 rendering & dirty-check syncIfDirty
  const makeEl = (tag) => {
    const classSet = new Set();
    const el = {
      tagName: String(tag).toUpperCase(),
      get className() { return Array.from(classSet).join(' '); },
      set className(v) {
        classSet.clear();
        String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classSet.add(c));
      },
      textContent: '',
      children: [],
      parentElement: null,
      offsetParent: null,
      offsetLeft: 0,
      offsetTop: 0,
      offsetWidth: 0,
      offsetHeight: 0,
      width: 0,
      height: 0,
      dataset: {},
      style: {},
      _attrs: {},
      _ctxCalls: [],
      _rect: { left: 0, top: 0, width: 320, height: 180 },
      classList: {
        toggle(c, force) {
          if (force === undefined) {
            if (classSet.has(c)) classSet.delete(c);
            else classSet.add(c);
          } else if (force) classSet.add(c);
          else classSet.delete(c);
        },
        contains(c) { return classSet.has(c); },
      },
      setAttribute(k, v) { this._attrs[k] = String(v); },
      addEventListener() {},
      removeEventListener() {},
      closest(sel) {
        const parts = sel.split(',').map((s) => s.trim().replace(/^\./, ''));
        let cur = el;
        while (cur) {
          if (parts.some((p) => (cur.className || '').split(/\s+/).includes(p))) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      appendChild(ch) { ch.parentElement = el; el.children.push(ch); return ch; },
      append(...args) { args.forEach((a) => el.appendChild(a)); },
      remove() {
        if (el.parentElement) {
          el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
          el.parentElement = null;
        }
      },
      getBoundingClientRect() { return el._rect; },
      getContext() {
        return {
          clearRect(...a) { el._ctxCalls.push(['clearRect', ...a]); },
          save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
          stroke() { el._ctxCalls.push(['stroke']); },
          fill() {},
          setLineDash() {},
          strokeRect(...a) { el._ctxCalls.push(['strokeRect', ...a]); },
          fillRect() {},
          fillText(...a) { el._ctxCalls.push(['fillText', ...a]); },
          measureText(t) { return { width: t.length * 7 }; },
        };
      },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const res = [];
        const matchSel = (node, s) => s.split(',').some((part) => {
          const t = part.trim();
          const cls = (node.className || '').split(/\s+/);
          if (t === '.cvat-context-image-header') return cls.includes('cvat-context-image-header');
          if (t === '.cvat-context-image-wrapper') return cls.includes('cvat-context-image-wrapper');
          if (t === 'canvas.cvat3dpro-proj2d-canvas') return node.tagName === 'CANVAS' && cls.includes('cvat3dpro-proj2d-canvas');
          if (t === '.cvat3dpro-proj-btn') return cls.includes('cvat3dpro-proj-btn');
          if (t === '.cvat3dpro-proj-toggle') return cls.includes('cvat3dpro-proj-toggle');
          if (t === 'canvas.cvat-cuboid-projection-overlay' || t === 'canvas.cvat-cuboid-projection-overlay, .cvat-context-image-proj-controls') {
            return (node.tagName === 'CANVAS' && cls.includes('cvat-cuboid-projection-overlay')) || cls.includes('cvat-context-image-proj-controls');
          }
          if (t.includes(':not(.cvat3dpro-proj2d-canvas)')) {
            return node.tagName === 'CANVAS' && !cls.includes('cvat3dpro-proj2d-canvas') && !cls.includes('cvat-cuboid-projection-overlay');
          }
          return false;
        });
        const walk = (node) => {
          for (const ch of node.children) {
            if (matchSel(ch, sel)) res.push(ch);
            walk(ch);
          }
        };
        walk(el);
        return res;
      },
    };
    return el;
  };

  const body = makeEl('body');
  body._rect = { left: 0, top: 0, width: 1400, height: 900 };
  const card = makeEl('div');
  card.className = 'cvat-context-image-wrapper';
  const hdr = makeEl('div');
  hdr.className = 'cvat-context-image-header';
  hdr.textContent = 'CAM_FRONT';
  const origCanvas = makeEl('canvas');
  origCanvas.width = 1920;
  origCanvas.height = 1020;
  origCanvas._rect = { left: 100, top: 80, width: 320, height: 180 };
  card.append(hdr, origCanvas);
  body.appendChild(card);

  let boxY = 0;
  const liveSettings = M.sanitizeSettings({ auto360Fallback: true, auto360FovDeg: 90, auto360PitchDeg: 0, auto360YawOffsetDeg: 0 });
  const sb = {
    window: null,
    localStorage: { getItem: () => '3d+2d', setItem: () => {} },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: () => 1,
    document: {
      body,
      addEventListener: () => {},
      removeEventListener: () => {},
      createElement: (t) => makeEl(t),
      querySelectorAll: (s) => body.querySelectorAll(s),
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      CALIB_MEM_KEY: 'cvat3dpro_calib_store',
      CALIB_URL_DEFAULT: 'http://127.0.0.1:5055',
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      storageGet: async () => ({}),
      storageSet: async () => true,
      fetchLocalHttp: async () => ({ ok: false }),
      get3DRuntime: () => ({ frameFilename: 'f001.pcd', activatedStateID: 1, canvasInstance: {} }),
      getSettings: () => liveSettings,
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: false }),
      getHostSelectedOnlyChecked: () => false,
      getCuboidsWithLiveTransforms: () => [
        { clientID: 1, label: 'Car', color: '#22d3ee', points: [15, boxY, -0.5, 0, 0, 0, 4.5, 1.9, 1.55], occluded: false, isActive: true, isLive: false },
      ],
    },
  };
  sb.window = sb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8'), sb);

  // Zero-file immediate synchronous redraw with NO rAF flush needed
  const drawn1 = sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  assert.strictEqual(drawn1, true);
  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.getCalibSource(), 'auto360');
  const ov = card.querySelector('canvas.cvat3dpro-proj2d-canvas');
  assert.ok(ov && ov._ctxCalls.some((c) => c[0] === 'stroke'), 'Must immediately project cuboid via Auto 360 without any calib file');
  const modeBtn = hdr.querySelector('.cvat3dpro-proj-btn');
  assert.ok(modeBtn && modeBtn.textContent.startsWith('360·'), `Expected 360 prefix badge, got ${modeBtn && modeBtn.textContent}`);

  // Clean no-op dirty check when nothing changed
  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({}), false);

  // Synchronous update when cuboid moves
  const strokesBefore = ov._ctxCalls.filter((c) => c[0] === 'stroke').length;
  boxY = 2.5;
  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({}), true);
  assert.ok(ov._ctxCalls.filter((c) => c[0] === 'stroke').length > strokesBefore);

  // Synchronous update on async ImageBitmap resolution change
  origCanvas.width = 1280;
  origCanvas.height = 720;
  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({}), true);
  assert.strictEqual(ov.width, 1280);

  // Wiring check in overlay3d_hud.js & main.js & ui_panel.js
  const hudSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'overlay3d_hud.js'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'main.js'), 'utf8');
  const uiSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8');
  assert.ok(hudSrc.includes('syncIfDirty(activeStore)'));
  assert.ok(mainSrc.includes('syncIfDirty(store)'));
  assert.ok(uiSrc.includes('auto360Fallback') && uiSrc.includes('auto360-fov-slider') && uiSrc.includes('auto360-pitch-slider'));
});

runTest('realtime_2d_camera_switch_resize_per_cam_and_hover', () => {
  // 1. Per-camera offset sanitization & clamping
  const sCam = M.sanitizeSettings({
    auto360CamOffsets: {
      CAM02: { yaw: 270, pitch: 40, fov: 30 },
    },
  });
  assert.deepStrictEqual(sCam.auto360CamOffsets.cam02, { yaw: -90, pitch: 25, fov: 45 });

  // 2. Single-card camera numbering uses totalCards (relatedFiles) azimuth
  assert.strictEqual(M.inferAuto360AzimuthDeg('cam01', 0, 6, ['cam01']), 0);
  assert.strictEqual(M.inferAuto360AzimuthDeg('cam02', 0, 6, ['cam02']), -60);
  assert.strictEqual(M.inferAuto360AzimuthDeg('cam04', 0, 6, ['cam04']), 180);

  // 3. Hover highlighting in drawProjectedCuboidsOnCanvas forces hover outline & label visibility
  const camFront = M.buildAuto360CameraCalib(1920, 1020, 0, 90, 0);
  const drawCalls = [];
  const fakeCtx = {
    save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
    stroke() { drawCalls.push(['stroke', this.strokeStyle, this.lineWidth]); },
    fill() {},
    setLineDash() {},
    strokeRect(...a) { drawCalls.push(['strokeRect', this.strokeStyle, ...a]); },
    fillRect() {},
    fillText(...a) { drawCalls.push(['fillText', ...a]); },
    measureText(t) { return { width: t.length * 7 }; },
  };
  M.drawProjectedCuboidsOnCanvas(
    fakeCtx, 1920, 1020, camFront,
    [{ clientID: 9, label: 'Car', color: '#52c41a', points: [15, 0, -0.5, 0, 0, 0, 4.5, 1.9, 1.55], occluded: false, isActive: false, isLive: false }],
    '3d', true, { hoveredClientID: 9 },
  );
  assert.ok(drawCalls.some((c) => c[0] === 'strokeRect' && c[1] === '#22d3ee'), 'Hover highlight stroke must draw in cyan');
  assert.ok(drawCalls.some((c) => c[0] === 'fillText' && String(c[1]).includes('#9')), 'Hovered compact box must show label badge');

  // 4. Single ContextImage card switching cam01.jpg -> cam02.jpg, resize & per-camera nudge updates synchronously
  const makeEl = (tag) => {
    const classSet = new Set();
    const el = {
      tagName: String(tag).toUpperCase(),
      get className() { return Array.from(classSet).join(' '); },
      set className(v) {
        classSet.clear();
        String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classSet.add(c));
      },
      textContent: '',
      children: [],
      parentElement: null,
      offsetParent: null,
      offsetLeft: 0,
      offsetTop: 0,
      offsetWidth: 0,
      offsetHeight: 0,
      width: 0,
      height: 0,
      dataset: {},
      style: {},
      _attrs: {},
      _ctxCalls: [],
      _rect: { left: 100, top: 80, width: 320, height: 180 },
      classList: {
        toggle(c, force) {
          if (force === undefined) {
            if (classSet.has(c)) classSet.delete(c);
            else classSet.add(c);
          } else if (force) classSet.add(c);
          else classSet.delete(c);
        },
        contains(c) { return classSet.has(c); },
      },
      setAttribute(k, v) { this._attrs[k] = String(v); },
      addEventListener() {},
      removeEventListener() {},
      closest(sel) {
        const parts = sel.split(',').map((s) => s.trim().replace(/^\./, ''));
        let cur = el;
        while (cur) {
          if (parts.some((p) => (cur.className || '').split(/\s+/).includes(p))) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      appendChild(ch) { ch.parentElement = el; el.children.push(ch); return ch; },
      append(...args) { args.forEach((a) => el.appendChild(a)); },
      remove() {
        if (el.parentElement) {
          el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
          el.parentElement = null;
        }
      },
      getBoundingClientRect() { return el._rect; },
      getContext() {
        return {
          clearRect(...a) { el._ctxCalls.push(['clearRect', ...a]); },
          save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
          stroke() { el._ctxCalls.push(['stroke']); },
          fill() {},
          setLineDash() {},
          strokeRect(...a) { el._ctxCalls.push(['strokeRect', ...a]); },
          fillRect() {},
          fillText(...a) { el._ctxCalls.push(['fillText', ...a]); },
          measureText(t) { return { width: t.length * 7 }; },
        };
      },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const res = [];
        const matchSel = (node, s) => s.split(',').some((part) => {
          const t = part.trim();
          const cls = (node.className || '').split(/\s+/);
          if (t === '.cvat-context-image-header') return cls.includes('cvat-context-image-header');
          if (t === '.cvat-context-image-wrapper') return cls.includes('cvat-context-image-wrapper');
          if (t === 'canvas.cvat3dpro-proj2d-canvas') return node.tagName === 'CANVAS' && cls.includes('cvat3dpro-proj2d-canvas');
          if (t === '.cvat3dpro-proj-controls') return cls.includes('cvat3dpro-proj-controls');
          if (t === '.cvat3dpro-proj-nudge') return cls.includes('cvat3dpro-proj-nudge');
          if (t === 'canvas.cvat-cuboid-projection-overlay' || t === 'canvas.cvat-cuboid-projection-overlay, .cvat-context-image-proj-controls') {
            return (node.tagName === 'CANVAS' && cls.includes('cvat-cuboid-projection-overlay')) || cls.includes('cvat-context-image-proj-controls');
          }
          if (t.includes(':not(.cvat3dpro-proj2d-canvas)')) {
            return node.tagName === 'CANVAS' && !cls.includes('cvat3dpro-proj2d-canvas') && !cls.includes('cvat-cuboid-projection-overlay');
          }
          return false;
        });
        const walk = (node) => {
          for (const ch of node.children) {
            if (matchSel(ch, sel)) res.push(ch);
            walk(ch);
          }
        };
        walk(el);
        return res;
      },
    };
    return el;
  };

  const body = makeEl('body');
  body._rect = { left: 0, top: 0, width: 1400, height: 900 };
  const card = makeEl('div');
  card.className = 'cvat-context-image-wrapper';
  const hdr = makeEl('div');
  hdr.className = 'cvat-context-image-header';
  hdr.textContent = 'cam01.jpg';
  const origCanvas = makeEl('canvas');
  origCanvas.width = 1920;
  origCanvas.height = 1020;
  origCanvas._rect = { left: 100, top: 80, width: 320, height: 180 };
  card.append(hdr, origCanvas);
  body.appendChild(card);

  const liveSettings = M.sanitizeSettings({ auto360Fallback: true, auto360FovDeg: 90 });
  const sb = {
    window: null,
    localStorage: { getItem: () => '3d+2d', setItem: () => {} },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: () => 1,
    document: {
      body,
      addEventListener: () => {},
      removeEventListener: () => {},
      createElement: (t) => makeEl(t),
      querySelectorAll: (s) => body.querySelectorAll(s),
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      CALIB_MEM_KEY: 'cvat3dpro_calib_store',
      CALIB_URL_DEFAULT: 'http://127.0.0.1:5055',
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      storageGet: async () => ({}),
      storageSet: async () => true,
      fetchLocalHttp: async () => ({ ok: false }),
      get3DRuntime: () => ({ frameFilename: 'f001.pcd', relatedFiles: 6, activatedStateID: 1, canvasInstance: {} }),
      getSettings: () => liveSettings,
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: false }),
      getHostSelectedOnlyChecked: () => false,
      getCuboidsWithLiveTransforms: () => [
        { clientID: 1, label: 'Car', color: '#22d3ee', points: [15, 0, -0.5, 0, 0, 0, 4.5, 1.9, 1.55], occluded: false, isActive: true, isLive: false },
      ],
    },
  };
  sb.window = sb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8'), sb);

  // Render on cam01 (front, sees box at [15, 0])
  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({}), true);
  assert.deepStrictEqual(Array.from(sb.__CVAT3DPRO_PROJ2D__.getActiveCameraKeys()), ['cam01']);
  assert.strictEqual(hdr.querySelectorAll('.cvat3dpro-proj-nudge').length, 2);

  // Switch ContextImage dropdown to cam02 (now facing -60 deg, box [15, 0] is still inside FOV vs switching key)
  hdr.textContent = 'cam02.jpg';
  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({}), true, 'Switching camera image on same frame must trigger immediate re-projection');
  assert.deepStrictEqual(Array.from(sb.__CVAT3DPRO_PROJ2D__.getActiveCameraKeys()), ['cam02']);
  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({}), false);

  // Split-pane resize without canvas pixel-size change must reposition overlay immediately
  origCanvas._rect = { left: 220, top: 120, width: 400, height: 225 };
  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({}), true, 'Panel split/resize must resync overlay bounds synchronously');
  const ov = card.querySelector('canvas.cvat3dpro-proj2d-canvas');
  assert.strictEqual(ov.style.left, '220px');
  assert.strictEqual(ov.style.width, '400px');

  // Verify clean concise README without developer changelog phrases
  const readmeSrc = fs.readFileSync(path.join(EXT_DIR, 'README.md'), 'utf8');
  assert.ok(!readmeSrc.includes('Sutherland-Hodgman') && !readmeSrc.includes('Zhang Closeness') && !readmeSrc.includes('aC3pColor'));
});

runTest('vf7_auto360_rig_direction_fov_clipping_and_header_fallback', () => {
  // 1. VF 7-cam rig detection vs generic rings
  const specCam01 = M.inferAuto360CameraSpec('cam01', 0, 2, ['cam01', 'cam03'], 'pointcloud/s05f05.pcd');
  const specCam03 = M.inferAuto360CameraSpec('cam03', 1, 2, ['cam01', 'cam03'], 'pointcloud/s05f05.pcd');
  assert.strictEqual(specCam01.rigPreset, 'vf7');
  assert.strictEqual(specCam03.rigPreset, 'vf7');
  assert.ok(Math.abs(specCam01.azimuthDeg - (-90)) < 0.5 && Math.abs(specCam01.fovDeg - 90.07) < 0.2);
  assert.ok(Math.abs(specCam03.azimuthDeg - (-89.4)) < 0.5 && Math.abs(specCam03.fovDeg - 52.7) < 0.2);

  // Generic 4-cam and 6-cam sequential rigs must NOT trigger VF preset
  const gen4 = M.inferAuto360CameraSpec('cam01', 0, 4, ['cam01', 'cam02', 'cam03', 'cam04'], 'f001.pcd');
  const gen6 = M.inferAuto360CameraSpec('cam03', 2, 6, ['cam01', 'cam02', 'cam03', 'cam04', 'cam05', 'cam06'], 'f001.pcd');
  assert.strictEqual(gen4.rigPreset, 'generic');
  assert.strictEqual(gen6.rigPreset, 'generic');

  // 2. VF cam01 & cam03 point along -Y forward: ahead sedan projects centered, side car is excluded
  const cal1 = M.buildAuto360CameraCalib(1920, 1020, specCam01.azimuthDeg, specCam01.fovDeg, specCam01.pitchDeg, {
    rollDeg: specCam01.rollDeg, pos: specCam01.pos, dist: specCam01.dist, cxRatio: specCam01.cxRatio, cyRatio: specCam01.cyRatio,
  });
  const cal3 = M.buildAuto360CameraCalib(1920, 1020, specCam03.azimuthDeg, specCam03.fovDeg, specCam03.pitchDeg, {
    rollDeg: specCam03.rollDeg, pos: specCam03.pos, dist: specCam03.dist, cxRatio: specCam03.cxRatio, cyRatio: specCam03.cyRatio,
  });
  const aheadPt = [-0.5, -18.7, -0.8];
  const p1Ahead = M.projectCamPoint(M.worldToCamPoint(aheadPt, cal1.T), cal1, 1, 1);
  const p3Ahead = M.projectCamPoint(M.worldToCamPoint(aheadPt, cal3.T), cal3, 1, 1);
  assert.ok(p1Ahead && Math.abs(p1Ahead[0] - 960) < 120 && Math.abs(p1Ahead[1] - 540) < 120, `cam01 ahead proj=${p1Ahead}`);
  assert.ok(p3Ahead && Math.abs(p3Ahead[0] - 1020) < 150 && Math.abs(p3Ahead[1] - 580) < 150, `cam03 ahead proj=${p3Ahead}`);

  const sidePt = [9.2, -2.1, -0.8];
  const p1Side = M.projectCamPoint(M.worldToCamPoint(sidePt, cal1.T), cal1, 1, 1);
  const p3Side = M.projectCamPoint(M.worldToCamPoint(sidePt, cal3.T), cal3, 1, 1);
  assert.ok(!p1Side || p1Side[0] < 0 || p1Side[0] > 1920, `Side car must fall outside cam01 FOV, got ${p1Side}`);
  assert.ok(!p3Side || p3Side[0] < 0 || p3Side[0] > 1920, `Side car must fall outside cam03 tele FOV, got ${p3Side}`);

  // 3. Global yaw offset rotates camera aim and mount offset consistently
  const calYawRot = M.buildAuto360CameraCalib(1920, 1020, M.normalizeYawDeg(specCam01.azimuthDeg + 90), specCam01.fovDeg, specCam01.pitchDeg, {
    rollDeg: specCam01.rollDeg, pos: specCam01.pos, dist: specCam01.dist, cxRatio: specCam01.cxRatio, cyRatio: specCam01.cyRatio, globalYawOffsetDeg: 90,
  });
  const pPlusX = M.projectCamPoint(M.worldToCamPoint([18.7, -0.5, -0.8], calYawRot.T), calYawRot, 1, 1);
  assert.ok(pPlusX && Math.abs(pPlusX[0] - 960) < 140 && Math.abs(pPlusX[1] - 540) < 140, `+90 yaw offset must aim cam01 along +X`);

  // 4. Analytic near-plane edge clipping + displayWidth stroke scaling
  const clippedEdge = M.projectEdgePolylines([0, 0, -0.5], [0, 0, 5.0], M.buildAuto360CameraCalib(1920, 1020, 0, 90, 0), 1, 1);
  assert.ok(clippedEdge.length === 1 && clippedEdge[0].length >= 2, 'Edge crossing zc=MIN_DEPTH_M must clip cleanly into visible polyline');

  const drawLogs = [];
  const fakeCtx = {
    save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
    stroke() { drawLogs.push(['stroke', this.lineWidth]); },
    fill() {},
    setLineDash(d) { drawLogs.push(['dash', ...d]); },
    strokeRect() { drawLogs.push(['strokeRect', this.lineWidth]); },
    fillRect() {},
    fillText() {},
    measureText(t) { return { width: t.length * 7 }; },
  };
  M.drawProjectedCuboidsOnCanvas(
    fakeCtx, 1920, 1020, cal1,
    [{ clientID: 7, label: 'Car', color: '#ff4d4f', points: [-0.5, -18.7, -0.8, 0, 0, -Math.PI / 2, 4.4, 1.9, 1.5], occluded: false, isActive: false, isLive: false }],
    '3d+2d', true, { displayWidth: 340 },
  );
  const maxStrokeW = Math.max(...drawLogs.filter((d) => d[0] === 'stroke').map((d) => d[1]));
  assert.ok(maxStrokeW >= 4.0, `Expected crisp upscaled strokeWidth on 340px card, got ${maxStrokeW}`);

  // 5. projection2d_overlay.js multi-card rig discovery & custom card header fallback
  const makeEl = (tag) => {
    const classSet = new Set();
    const el = {
      tagName: String(tag).toUpperCase(),
      get className() { return Array.from(classSet).join(' '); },
      set className(v) {
        classSet.clear();
        String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classSet.add(c));
      },
      textContent: '',
      children: [],
      parentElement: null,
      offsetParent: null,
      offsetLeft: 0, offsetTop: 0, offsetWidth: 0, offsetHeight: 0,
      width: 0, height: 0,
      dataset: {}, style: {}, _attrs: {}, _ctxCalls: [],
      _rect: { left: 100, top: 80, width: 350, height: 186 },
      classList: {
        toggle(c, force) {
          if (force === undefined) {
            if (classSet.has(c)) classSet.delete(c);
            else classSet.add(c);
          } else if (force) classSet.add(c);
          else classSet.delete(c);
        },
        contains(c) { return classSet.has(c); },
      },
      contains(node) {
        if (node === el) return true;
        return el.children.some((c) => c.contains(node));
      },
      setAttribute(k, v) { this._attrs[k] = String(v); },
      addEventListener() {}, removeEventListener() {},
      closest(sel) {
        const parts = sel.split(',').map((s) => s.trim().replace(/^\./, ''));
        let cur = el;
        while (cur) {
          if (parts.some((p) => (cur.className || '').split(/\s+/).includes(p))) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      appendChild(ch) { ch.parentElement = el; el.children.push(ch); return ch; },
      append(...args) { args.forEach((a) => el.appendChild(a)); },
      remove() {
        if (el.parentElement) {
          el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
          el.parentElement = null;
        }
      },
      getBoundingClientRect() { return el._rect; },
      getContext() {
        return {
          clearRect() {}, save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
          stroke() { el._ctxCalls.push(['stroke', this.lineWidth]); },
          fill() {}, setLineDash() {}, strokeRect() {}, fillRect() {}, fillText() {},
          measureText(t) { return { width: t.length * 7 }; },
        };
      },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const res = [];
        const matchSel = (node, s) => s.split(',').some((part) => {
          const t = part.trim();
          const cls = (node.className || '').split(/\s+/);
          if (t === '.cvat-context-image-header') return cls.includes('cvat-context-image-header');
          if (t === '.cvat-context-image-wrapper') return cls.includes('cvat-context-image-wrapper');
          if (t === 'canvas.cvat3dpro-proj2d-canvas') return node.tagName === 'CANVAS' && cls.includes('cvat3dpro-proj2d-canvas');
          if (t === '.cvat3dpro-proj-controls') return cls.includes('cvat3dpro-proj-controls');
          if (t === '.cvat3dpro-proj-btn') return cls.includes('cvat3dpro-proj-btn');
          if (t === '.cvat3dpro-proj-toggle') return cls.includes('cvat3dpro-proj-toggle');
          if (t === 'canvas.cvat-cuboid-projection-overlay' || t === 'canvas.cvat-cuboid-projection-overlay, .cvat-context-image-proj-controls') {
            return (node.tagName === 'CANVAS' && cls.includes('cvat-cuboid-projection-overlay')) || cls.includes('cvat-context-image-proj-controls');
          }
          if (t.includes(':not(.cvat3dpro-proj2d-canvas)')) {
            return node.tagName === 'CANVAS' && !cls.includes('cvat3dpro-proj2d-canvas') && !cls.includes('cvat-cuboid-projection-overlay');
          }
          return false;
        });
        const walk = (node) => {
          for (const ch of node.children) {
            if (matchSel(ch, sel)) res.push(ch);
            walk(ch);
          }
        };
        walk(el);
        return res;
      },
    };
    return el;
  };

  const body = makeEl('body');
  const card1 = makeEl('div'); card1.className = 'cvat-context-image-wrapper';
  const hdr1 = makeEl('div'); hdr1.className = 'custom-card-title'; hdr1.textContent = 'cam01';
  const can1 = makeEl('canvas'); can1.width = 1920; can1.height = 1020;
  card1.append(hdr1, can1);
  const card3 = makeEl('div'); card3.className = 'cvat-context-image-wrapper';
  const hdr3 = makeEl('div'); hdr3.className = 'custom-card-title'; hdr3.textContent = 'cam03';
  const can3 = makeEl('canvas'); can3.width = 1920; can3.height = 1020;
  card3.append(hdr3, can3);
  body.append(card1, card3);

  const liveSettings = M.sanitizeSettings({ auto360Fallback: true });
  const sb = {
    window: null,
    localStorage: { getItem: () => '3d+2d', setItem: () => {} },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {}, addEventListener: () => {}, removeEventListener: () => {}, requestAnimationFrame: () => 1,
    document: {
      body, addEventListener: () => {}, removeEventListener: () => {},
      createElement: (t) => makeEl(t),
      querySelectorAll: (s) => body.querySelectorAll(s),
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      CALIB_MEM_KEY: 'cvat3dpro_calib_store',
      CALIB_URL_DEFAULT: 'http://127.0.0.1:5055',
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      storageGet: async () => ({}), storageSet: async () => true, fetchLocalHttp: async () => ({ ok: false }),
      get3DRuntime: () => ({ frameFilename: 'pointcloud/s05f05.pcd', relatedFiles: 7, activatedStateID: 1, canvasInstance: {} }),
      getSettings: () => liveSettings,
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: false }),
      getHostSelectedOnlyChecked: () => false,
      getCuboidsWithLiveTransforms: () => [
        { clientID: 1, label: 'Car', color: '#ff4d4f', points: [-0.5, -18.7, -0.8, 0, 0, -Math.PI / 2, 4.4, 1.9, 1.5], occluded: false, isActive: true, isLive: false },
      ],
    },
  };
  sb.window = sb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8'), sb);
  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({}), true);
  assert.deepStrictEqual(Array.from(sb.__CVAT3DPRO_PROJ2D__.getActiveCameraKeys()), ['cam01', 'cam03']);
  assert.ok(hdr1.querySelector('.cvat3dpro-proj-controls'), 'Header fallback must mount controls onto custom card header for cam01');
  assert.ok(hdr3.querySelector('.cvat3dpro-proj-controls'), 'Header fallback must mount controls onto custom card header for cam03');
  const ov1 = card1.querySelector('canvas.cvat3dpro-proj2d-canvas');
  const ov3 = card3.querySelector('canvas.cvat3dpro-proj2d-canvas');
  assert.ok(ov1 && ov1._ctxCalls.some((c) => c[0] === 'stroke'), 'cam01 must project ahead car along -Y');
  assert.ok(ov3 && ov3._ctxCalls.some((c) => c[0] === 'stroke'), 'cam03 must project ahead car along -Y');
});

runTest('active_cuboid_camera_glow_and_bring_to_top', () => {
  // 1. Settings sanitization for active camera glow & auto-focus
  const sDef = M.sanitizeSettings({});
  assert.strictEqual(sDef.highlightActiveCameraCard, true);
  assert.strictEqual(sDef.autoFocusActiveCamera, true);
  const sOff = M.sanitizeSettings({ highlightActiveCameraCard: false, autoFocusActiveCamera: false });
  assert.strictEqual(sOff.highlightActiveCameraCard, false);
  assert.strictEqual(sOff.autoFocusActiveCamera, false);

  // 2. rankCamerasForCuboid ranks VF 7-cam rig accurately
  const vfKeys = ['cam01', 'cam03', 'cam05', 'cam06', 'cam07', 'cam08', 'cam09'];
  const vfCams = {};
  vfKeys.forEach((ck, idx) => {
    const spec = M.inferAuto360CameraSpec(ck, idx, 7, vfKeys, 'pointcloud/s05f05.pcd');
    vfCams[ck] = M.buildAuto360CameraCalib(1920, 1020, spec.azimuthDeg, spec.fovDeg, spec.pitchDeg, {
      rollDeg: spec.rollDeg, pos: spec.pos, dist: spec.dist, cxRatio: spec.cxRatio, cyRatio: spec.cyRatio,
    });
  });

  const aheadRank = M.rankCamerasForCuboid({ points: [-0.5, -18.7, -0.8, 0, 0, -Math.PI / 2, 4.4, 1.9, 1.5] }, vfCams);
  assert.ok(aheadRank.visibleKeys.includes('cam01') && aheadRank.visibleKeys.includes('cam03'), `Ahead car must appear in cam01/cam03: ${aheadRank.visibleKeys}`);
  assert.ok(!aheadRank.visibleKeys.includes('cam09'), 'Ahead car must not appear in rear cam09');

  const rearRank = M.rankCamerasForCuboid({ points: [0.2, 16.0, -0.8, 0, 0, Math.PI / 2, 4.4, 1.9, 1.5] }, vfCams);
  assert.strictEqual(rearRank.bestCamKey, 'cam09', `Rear car best camera expected cam09, got ${rearRank.bestCamKey}`);

  const frontLeftRank = M.rankCamerasForCuboid({ points: [12.0, -7.0, -0.8, 0, 0, -Math.PI / 2, 4.4, 1.9, 1.5] }, vfCams);
  assert.strictEqual(frontLeftRank.bestCamKey, 'cam06', `Front-left car best camera expected cam06, got ${frontLeftRank.bestCamKey}`);

  // 3. Glow, badge & React contextImageOffset bring-to-top promotion + gallery reorder
  const makeEl = (tag) => {
    const classSet = new Set();
    const el = {
      tagName: String(tag).toUpperCase(),
      get className() { return Array.from(classSet).join(' '); },
      set className(v) {
        classSet.clear();
        String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classSet.add(c));
      },
      textContent: '',
      children: [],
      parentElement: null,
      offsetParent: null,
      offsetLeft: 0, offsetTop: 0, offsetWidth: 0, offsetHeight: 0,
      width: 0, height: 0,
      dataset: {}, style: {}, _attrs: {},
      _rect: { left: 100, top: 0, width: 350, height: 186 },
      classList: {
        add(...cs) { cs.forEach((c) => c && classSet.add(c)); },
        remove(...cs) { cs.forEach((c) => classSet.delete(c)); },
        toggle(c, force) {
          if (force === undefined) {
            if (classSet.has(c)) classSet.delete(c);
            else classSet.add(c);
          } else if (force) classSet.add(c);
          else classSet.delete(c);
        },
        contains(c) { return classSet.has(c); },
      },
      contains(node) {
        if (node === el) return true;
        return el.children.some((c) => c.contains(node));
      },
      setAttribute(k, v) { this._attrs[k] = String(v); },
      addEventListener() {}, removeEventListener() {},
      closest(sel) {
        const parts = sel.split(',').map((s) => s.trim().replace(/^\./, ''));
        let cur = el;
        while (cur) {
          if (parts.some((p) => (cur.className || '').split(/\s+/).includes(p))) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      appendChild(ch) { ch.parentElement = el; el.children.push(ch); return ch; },
      append(...args) { args.forEach((a) => el.appendChild(a)); },
      remove() {
        if (el.parentElement) {
          el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
          el.parentElement = null;
        }
      },
      getBoundingClientRect() { return el._rect; },
      getContext() {
        return {
          clearRect() {}, save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
          stroke() {}, fill() {}, setLineDash() {}, strokeRect() {}, fillRect() {}, fillText() {},
          measureText(t) { return { width: t.length * 7 }; },
        };
      },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const res = [];
        const matchSel = (node, s) => s.split(',').some((part) => {
          const t = part.trim();
          const cls = (node.className || '').split(/\s+/);
          if (t === '.cvat-context-image-header') return cls.includes('cvat-context-image-header');
          if (t === '.cvat-context-image-wrapper') return cls.includes('cvat-context-image-wrapper');
          if (t === '.react-grid-item') return cls.includes('react-grid-item');
          if (t === '.cvat-context-image-gallery-items') return cls.includes('cvat-context-image-gallery-items');
          if (t === '.cvat-context-image-gallery-item') return cls.includes('cvat-context-image-gallery-item');
          if (t === '.cvat-context-image-gallery-item-name') return cls.includes('cvat-context-image-gallery-item-name');
          if (t === 'canvas.cvat3dpro-proj2d-canvas') return node.tagName === 'CANVAS' && cls.includes('cvat3dpro-proj2d-canvas');
          if (t === '.cvat3dpro-cam-hit') return cls.includes('cvat3dpro-cam-hit');
          if (t === '.cvat3dpro-cam-primary') return cls.includes('cvat3dpro-cam-primary');
          if (t === '.cvat3dpro-cam-hit-badge') return cls.includes('cvat3dpro-cam-hit-badge');
          if (t === '.cvat3dpro-gallery-reordered') return cls.includes('cvat3dpro-gallery-reordered');
          if (t === '.cvat3dpro-proj-controls') return cls.includes('cvat3dpro-proj-controls');
          if (t === '.cvat3dpro-proj-btn') return cls.includes('cvat3dpro-proj-btn');
          if (t === '.cvat3dpro-proj-toggle') return cls.includes('cvat3dpro-proj-toggle');
          if (t === 'canvas.cvat-cuboid-projection-overlay' || t === 'canvas.cvat-cuboid-projection-overlay, .cvat-context-image-proj-controls') {
            return (node.tagName === 'CANVAS' && cls.includes('cvat-cuboid-projection-overlay')) || cls.includes('cvat-context-image-proj-controls');
          }
          if (t.includes(':not(.cvat3dpro-proj2d-canvas)')) {
            return node.tagName === 'CANVAS' && !cls.includes('cvat3dpro-proj2d-canvas') && !cls.includes('cvat-cuboid-projection-overlay');
          }
          return false;
        });
        const walk = (node) => {
          for (const ch of node.children) {
            if (matchSel(ch, sel)) res.push(ch);
            walk(ch);
          }
        };
        walk(el);
        return res;
      },
    };
    return el;
  };

  const contextImageData = {};
  vfKeys.forEach((ck) => { contextImageData[`${ck}.jpg`] = { width: 1920, height: 1020 }; });
  const sortedRigNames = Object.keys(contextImageData).sort();

  const wireCardReact = (hdr, origCanvas, initialOffset) => {
    const offsetHook = {
      memoizedState: initialOffset,
      queue: {
        dispatch(nextOff) {
          offsetHook.memoizedState = nextOff;
          hdr.textContent = sortedRigNames[nextOff];
        },
      },
      next: null,
    };
    const dataHook = { memoizedState: contextImageData, next: offsetHook };
    return { memoizedState: dataHook, return: null };
  };

  const body = makeEl('body');
  const rgl1 = makeEl('div'); rgl1.className = 'react-grid-item';
  const cardTop = makeEl('div'); cardTop.className = 'cvat-context-image-wrapper';
  cardTop._rect = { left: 1000, top: 80, width: 350, height: 186 };
  const hdrTop = makeEl('div'); hdrTop.className = 'cvat-context-image-header'; hdrTop.textContent = 'cam01.jpg';
  const canTop = makeEl('canvas'); canTop.width = 1920; canTop.height = 1020;
  cardTop.append(hdrTop, canTop);
  cardTop.__reactFiber$mock = wireCardReact(hdrTop, canTop, 0);
  rgl1.appendChild(cardTop);

  const rgl2 = makeEl('div'); rgl2.className = 'react-grid-item';
  const cardBot = makeEl('div'); cardBot.className = 'cvat-context-image-wrapper';
  cardBot._rect = { left: 1000, top: 290, width: 350, height: 186 };
  const hdrBot = makeEl('div'); hdrBot.className = 'cvat-context-image-header'; hdrBot.textContent = 'cam05.jpg';
  const canBot = makeEl('canvas'); canBot.width = 1920; canBot.height = 1020;
  cardBot.append(hdrBot, canBot);
  cardBot.__reactFiber$mock = wireCardReact(hdrBot, canBot, 2); // sortedRigNames[2] === 'cam05.jpg'
  rgl2.appendChild(cardBot);

  const galleryWrap = makeEl('div'); galleryWrap.className = 'cvat-context-image-gallery-items';
  const galCam01 = makeEl('div'); galCam01.className = 'cvat-context-image-gallery-item';
  const gn1 = makeEl('span'); gn1.className = 'cvat-context-image-gallery-item-name'; gn1.textContent = 'cam01.jpg';
  const gc1 = makeEl('canvas'); gc1.width = 1920; gc1.height = 1020;
  galCam01.append(gn1, gc1);
  const galCam05 = makeEl('div'); galCam05.className = 'cvat-context-image-gallery-item';
  const gn5 = makeEl('span'); gn5.className = 'cvat-context-image-gallery-item-name'; gn5.textContent = 'cam05.jpg';
  const gc5 = makeEl('canvas'); gc5.width = 1920; gc5.height = 1020;
  galCam05.append(gn5, gc5);
  galleryWrap.append(galCam01, galCam05);

  body.append(rgl1, rgl2, galleryWrap);

  let activeID = 11;
  const mockCuboids = [
    // Cuboid #11 at rear-left (only seen in cam05)
    { clientID: 11, label: 'Car', color: '#ff4d4f', points: [10.0, 10.5, -0.8, 0, 0, 0, 4.4, 1.9, 1.5], occluded: false },
    // Cuboid #22 straight behind (only seen in cam09)
    { clientID: 22, label: 'Car', color: '#38bdf8', points: [0.2, 16.0, -0.8, 0, 0, 0, 4.4, 1.9, 1.5], occluded: false },
  ];

  const liveSettings = M.sanitizeSettings({ auto360Fallback: true, highlightActiveCameraCard: true, autoFocusActiveCamera: true });
  const sb = {
    window: null,
    localStorage: { getItem: () => '3d+2d', setItem: () => {} },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {}, addEventListener: () => {}, removeEventListener: () => {}, requestAnimationFrame: () => 1,
    document: {
      body, addEventListener: () => {}, removeEventListener: () => {},
      createElement: (t) => makeEl(t),
      querySelectorAll: (s) => body.querySelectorAll(s),
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      CALIB_MEM_KEY: 'cvat3dpro_calib_store',
      CALIB_URL_DEFAULT: 'http://127.0.0.1:5055',
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      storageGet: async () => ({}), storageSet: async () => true, fetchLocalHttp: async () => ({ ok: false }),
      get3DRuntime: () => ({ frameFilename: 'pointcloud/s05f05.pcd', relatedFiles: 7, activatedStateID: activeID, canvasInstance: {} }),
      getSettings: () => liveSettings,
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: false }),
      getHostSelectedOnlyChecked: () => false,
      getCuboidsWithLiveTransforms: () => mockCuboids.map((c) => ({ ...c, isActive: c.clientID === activeID, isLive: false })),
    },
  };
  sb.window = sb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8'), sb);

  // Selecting #11 (rear-left -> cam05) swaps top slot (cam01 <-> cam05) cleanly
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  assert.strictEqual(hdrTop.textContent, 'cam05.jpg', 'cam05 must swap into the top camera slot when #11 is selected');
  assert.strictEqual(hdrBot.textContent, 'cam01.jpg', 'Old top camera cam01 must swap into bottom slot');
  // Next sync renders highlights on the swapped DOM
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  assert.ok(cardTop.classList.contains('cvat3dpro-cam-primary'), 'Top card showing cam05 must glow primary');
  assert.ok(rgl1.classList.contains('cvat3dpro-cam-primary'), 'RGL wrapper of primary card must carry glow class');
  const badgeTop = cardTop.querySelector('.cvat3dpro-cam-hit-badge');
  assert.ok(badgeTop && badgeTop.textContent.includes('#11'), `Primary badge must reference #11, got ${badgeTop && badgeTop.textContent}`);
  assert.ok(!cardBot.classList.contains('cvat3dpro-cam-hit'), 'Non-visible cam01 card must not glow');
  assert.ok(galleryWrap.classList.contains('cvat3dpro-gallery-reordered') && galCam05.classList.contains('cvat3dpro-cam-primary'), 'Gallery must reorder and highlight cam05');

  // Selecting #22 (rear -> cam09, not currently in open cards) switches top slot directly to cam09
  activeID = 22;
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  assert.strictEqual(hdrTop.textContent, 'cam09.jpg', 'cam09 must be loaded into top slot when selected cuboid is behind ego');
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  assert.ok(cardTop.classList.contains('cvat3dpro-cam-primary'));

  // Deselecting clears all glows, badges & gallery reordering
  activeID = null;
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  assert.strictEqual(body.querySelectorAll('.cvat3dpro-cam-hit').length, 0);
  assert.strictEqual(body.querySelectorAll('.cvat3dpro-cam-hit-badge').length, 0);
  assert.strictEqual(galleryWrap.classList.contains('cvat3dpro-gallery-reordered'), false);

  // Verify Tab 2D UI & CSS wiring
  const panelSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_styles.css'), 'utf8');
  assert.ok(panelSrc.includes('highlightActiveCameraCard') && panelSrc.includes('autoFocusActiveCamera'));
  assert.ok(cssSrc.includes('cvat3dpro-cam-primary') && cssSrc.includes('cvat3dpro-gallery-reordered') && cssSrc.includes('cvat3dproCamGlow'));
});

runTest('cvat_online_3d_to_2d_img_fallback_and_host_coexistence_highlight', async () => {
  const makeEl = (tag = 'div') => {
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      textContent: '',
      width: 0,
      height: 0,
      naturalWidth: 0,
      naturalHeight: 0,
      style: {},
      dataset: {},
      attributes: {},
      children: [],
      parentElement: null,
      offsetParent: null,
      offsetLeft: 0,
      offsetTop: 0,
      offsetWidth: 320,
      offsetHeight: 180,
      clientWidth: 320,
      clientHeight: 180,
      clientLeft: 0,
      clientTop: 0,
      scrollLeft: 0,
      scrollTop: 0,
      _rect: { left: 0, top: 0, width: 320, height: 180 },
      _ctxCalls: [],
      setAttribute(k, v) { this.attributes[k] = String(v); },
      appendChild(c) { c.parentElement = this; this.children.push(c); return c; },
      append(...args) { args.forEach((c) => this.appendChild(c)); },
      remove() {
        if (this.parentElement) {
          this.parentElement.children = this.parentElement.children.filter((x) => x !== this);
          this.parentElement = null;
        }
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          const parts = String(sel).split(',').map((s) => s.trim().replace(/^\./, ''));
          if (parts.some((p) => cur.className.split(/\s+/).includes(p))) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      getBoundingClientRect() { return { ...this._rect }; },
      getContext() {
        const calls = this._ctxCalls;
        return {
          clearRect(...a) { calls.push(['clearRect', ...a]); },
          save() {},
          restore() {},
          beginPath() {},
          closePath() {},
          moveTo() {},
          lineTo() {},
          stroke() { calls.push(['stroke']); },
          fill() {},
          setLineDash() {},
          strokeRect(...a) { calls.push(['strokeRect', ...a]); },
          fillRect() {},
          fillText(...a) { calls.push(['fillText', ...a]); },
          measureText: (t) => ({ width: String(t || '').length * 6 }),
        };
      },
      addEventListener() {},
      removeEventListener() {},
      matchesSelector(sel) {
        const cls = this.className.split(/\s+/);
        if (sel.startsWith('.')) return cls.includes(sel.slice(1));
        if (sel === 'canvas.cvat3dpro-proj2d-canvas') return this.tagName === 'CANVAS' && cls.includes('cvat3dpro-proj2d-canvas');
        if (sel === 'canvas.cvat-cuboid-projection-overlay') return this.tagName === 'CANVAS' && cls.includes('cvat-cuboid-projection-overlay');
        if (sel === ':scope > img, img' || sel === 'img') return this.tagName === 'IMG';
        if (sel.includes(':not(')) return this.tagName === 'CANVAS' && !cls.includes('cvat3dpro-proj2d-canvas') && !cls.includes('cvat-cuboid-projection-overlay');
        return false;
      },
      querySelectorAll(sel) {
        const res = [];
        const walk = (n) => {
          for (const ch of n.children) {
            if (sel.split(',').some((p) => ch.matchesSelector(p.trim()))) res.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return res;
      },
      querySelector(sel) {
        if (sel === ':scope > img, img') return this.querySelectorAll('img')[0] || null;
        return this.querySelectorAll(sel)[0] || null;
      },
    };
    el.classList = {
      contains: (c) => el.className.split(/\s+/).includes(c),
      toggle(cls, force) {
        const set = new Set(el.className.split(/\s+/).filter(Boolean));
        const has = set.has(cls);
        const next = force === undefined ? !has : Boolean(force);
        if (next) set.add(cls);
        else set.delete(cls);
        el.className = Array.from(set).join(' ');
      },
    };
    return el;
  };

  const body = makeEl('body');
  // Card 1: Host already has native projection overlay (`cam01`), must keep host controls intact while still glowing gold when cuboid is visible!
  const cardHost = makeEl('div');
  cardHost.className = 'cvat-context-image-wrapper';
  const hdrHost = makeEl('div');
  hdrHost.className = 'cvat-context-image-header';
  hdrHost.textContent = 'cam01.jpg';
  const hostCanvas = makeEl('canvas');
  hostCanvas.width = 1920;
  hostCanvas.height = 1020;
  const nativeOv = makeEl('canvas');
  nativeOv.className = 'cvat-cuboid-projection-overlay';
  cardHost.append(hdrHost, hostCanvas, nativeOv);

  // Card 2: Context card using <img> (`cam02_rear`) instead of <canvas>, must render Auto 360° projection onto overlay sized to naturalWidth x naturalHeight
  const cardImg = makeEl('div');
  cardImg.className = 'cvat-context-image-wrapper';
  const hdrImg = makeEl('div');
  hdrImg.className = 'cvat-context-image-header';
  hdrImg.textContent = 'cam02_rear.jpg';
  const imgEl = makeEl('img');
  imgEl.naturalWidth = 1280;
  imgEl.naturalHeight = 720;
  imgEl._rect = { left: 0, top: 200, width: 320, height: 180 };
  cardImg.append(hdrImg, imgEl);

  body.append(cardHost, cardImg);

  let fetchCalls = 0;
  const rafQ = [];
  const sb = {
    window: null,
    localStorage: { getItem: () => '3d+2d', setItem: () => {} },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: (cb) => { rafQ.push(cb); return rafQ.length; },
    document: {
      body,
      addEventListener: () => {},
      removeEventListener: () => {},
      createElement: (t) => { const e = makeEl(t); e.offsetParent = body; return e; },
      querySelectorAll: (s) => body.querySelectorAll(s),
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      CALIB_MEM_KEY: 'cvat3dpro_calib_store',
      CALIB_URL_DEFAULT: 'http://127.0.0.1:5055',
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      isCvatOnlineHost: () => true,
      storageGet: async () => ({ cvat3dpro_calib_store: null }),
      storageSet: async () => true,
      fetchLocalHttp: async () => { fetchCalls++; return { ok: false, status: 0 }; },
      get3DRuntime: () => ({ frameFilename: '000005.pcd', relatedFiles: 2, canvasInstance: {} }),
      getSettings: () => M.sanitizeSettings({ auto360Fallback: true, highlightActiveCameraCard: true }),
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: false }),
      getHostSelectedOnlyChecked: () => false,
      getCuboidsWithLiveTransforms: () => [
        { clientID: 42, label: 'Car', color: '#3b82f6', points: [14, 0, -0.8, 0, 0, 0, 4.4, 1.85, 1.5], occluded: false, isActive: true, isLive: false },
      ],
    },
  };
  sb.window = sb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8'), sb);
  sb.__CVAT3DPRO_PROJ2D__.startProjection2D({});
  await Promise.resolve();
  await Promise.resolve();
  while (rafQ.length) await rafQ.shift()();

  // Host overlay card gets ONE hit-test/rings layer that never repaints the host's cuboids, plus our ◀/▶ controls,
  // and STILL glows gold because active cuboid #42 projects clearest on cam01!
  const hostLayers = cardHost.querySelectorAll('canvas.cvat3dpro-proj2d-canvas');
  assert.strictEqual(hostLayers.length, 1);
  const hostTexts = hostLayers[0]._ctxCalls.filter((c) => c[0] === 'fillText').map((c) => String(c[1]));
  assert.ok(!hostTexts.some((t) => t.includes('Car')), `Host-painted card must not get duplicate cuboid labels: ${hostTexts.join(' | ')}`);
  assert.strictEqual(hdrHost.querySelectorAll('.cvat3dpro-proj-controls').length, 1);
  assert.ok(cardHost.classList.contains('cvat3dpro-cam-primary'), 'Host-projected card still highlights primary active camera');
  assert.ok(cardHost.querySelector('.cvat3dpro-cam-hit-badge') !== null);

  // <img> card receives live Auto 360° projection canvas sized to naturalWidth x naturalHeight!
  const imgOv = cardImg.querySelector('canvas.cvat3dpro-proj2d-canvas');
  assert.ok(imgOv, 'Expected 2D projection overlay on <img> context card');
  assert.strictEqual(imgOv.width, 1280);
  assert.strictEqual(imgOv.height, 720);
  assert.strictEqual(fetchCalls, 1);
});

runTest('nuscenes_6cam_auto360_projection_card_promotion_and_calib_import', async () => {
  // 1. Canonical camera extraction across nuScenes/CVAT filename variants without regressing numbered camXX
  assert.strictEqual(M.extractCameraKey('n015-2018-07-24-11-22-45+0800__CAM_BACK_RIGHT__1532402927647895.jpg'), 'cam_back_right');
  assert.strictEqual(M.extractCameraKey('G02_0001_CAM_FRONT_LEFT.jpg'), 'cam_front_left');
  assert.strictEqual(M.extractCameraKey('CAM_BACK'), 'cam_back');
  assert.strictEqual(M.extractCameraKey('cam02_rear.jpg'), 'cam02');

  // 2. nuScenes 6-cam preset auto-detection & rig override modes while keeping 4-cam generic rig intact
  const nusc6Keys = ['cam_front', 'cam_front_right', 'cam_back_right', 'cam_back', 'cam_back_left', 'cam_front_left'];
  const frontSpec = M.inferAuto360CameraSpec('cam_front', 0, 6, nusc6Keys, 'G02_0001.pcd');
  const backSpec = M.inferAuto360CameraSpec('cam_back', 3, 6, nusc6Keys, 'G02_0001.pcd');
  const backRightSpec = M.inferAuto360CameraSpec('cam_back_right', 2, 6, nusc6Keys, 'G02_0001.pcd');
  const frontRightSpec = M.inferAuto360CameraSpec('cam_front_right', 1, 6, nusc6Keys, 'G02_0001.pcd');
  assert.strictEqual(frontSpec.rigPreset, 'nuscenes6');
  assert.strictEqual(frontSpec.azimuthDeg, 90);
  assert.strictEqual(backSpec.azimuthDeg, -90);
  assert.strictEqual(backRightSpec.azimuthDeg, -20);
  assert.strictEqual(frontRightSpec.azimuthDeg, 35);
  assert.ok(Math.abs(frontSpec.fovDeg - 64.6) < 0.2);
  assert.ok(Math.abs(backSpec.fovDeg - 89.4) < 0.2);

  // 4-cam generic rig must keep +X = 0 / -X = 180
  assert.strictEqual(M.inferAuto360AzimuthDeg('cam_front', 0, 4, ['cam_front', 'cam_back', 'cam_left', 'cam_right']), 0);
  assert.strictEqual(M.inferAuto360AzimuthDeg('cam_back', 1, 4, ['cam_front', 'cam_back', 'cam_left', 'cam_right']), 180);

  // Explicit rig overrides
  const xSpec = M.inferAuto360CameraSpec('cam_front', 0, 6, nusc6Keys, '', 'nuscenes_x');
  assert.strictEqual(xSpec.rigPreset, 'nuscenes6_x');
  assert.strictEqual(xSpec.azimuthDeg, 0);
  const gySpec = M.inferAuto360CameraSpec('cam_front', 0, 4, ['cam_front', 'cam_back', 'cam_left', 'cam_right'], '', 'generic_y');
  assert.strictEqual(gySpec.rigPreset, 'generic_y');
  assert.strictEqual(gySpec.azimuthDeg, 90);

  // 3. Screenshot scenario: 2 cars straight behind ego (-Y), cards open on CAM_BACK_RIGHT (top) & CAM_FRONT_RIGHT (bottom),
  //    with React offset hook positioned BEFORE contextImageData hook
  const makeEl = (tag = 'div') => {
    const el = {
      tagName: tag.toUpperCase(),
      className: '',
      textContent: '',
      title: '',
      width: 0,
      height: 0,
      style: {},
      dataset: {},
      attributes: {},
      children: [],
      parentElement: null,
      offsetParent: null,
      offsetLeft: 0,
      offsetTop: 0,
      offsetWidth: 320,
      offsetHeight: 180,
      clientWidth: 320,
      clientHeight: 180,
      clientLeft: 0,
      clientTop: 0,
      scrollLeft: 0,
      scrollTop: 0,
      _rect: { left: 0, top: 0, width: 320, height: 180 },
      _ctxCalls: [],
      setAttribute(k, v) { this.attributes[k] = String(v); },
      appendChild(c) { c.parentElement = this; this.children.push(c); return c; },
      append(...args) { args.forEach((c) => this.appendChild(c)); },
      remove() {
        if (this.parentElement) {
          this.parentElement.children = this.parentElement.children.filter((x) => x !== this);
          this.parentElement = null;
        }
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          const parts = String(sel).split(',').map((s) => s.trim().replace(/^\./, ''));
          if (parts.some((p) => cur.className.split(/\s+/).includes(p))) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      getBoundingClientRect() { return { ...this._rect }; },
      getContext() {
        const calls = this._ctxCalls;
        return {
          clearRect(...a) { calls.push(['clearRect', ...a]); },
          save() {},
          restore() {},
          beginPath() {},
          closePath() {},
          moveTo() {},
          lineTo() {},
          stroke() { calls.push(['stroke']); },
          fill() { calls.push(['fill']); },
          setLineDash() {},
          strokeRect(...a) { calls.push(['strokeRect', ...a]); },
          fillRect(...a) { calls.push(['fillRect', ...a]); },
          fillText(...a) { calls.push(['fillText', ...a]); },
          measureText: (t) => ({ width: String(t || '').length * 6 }),
        };
      },
      addEventListener() {},
      removeEventListener() {},
      matchesSelector(sel) {
        const cls = this.className.split(/\s+/);
        if (sel.startsWith('.')) return cls.includes(sel.slice(1));
        if (sel === 'canvas.cvat3dpro-proj2d-canvas') return this.tagName === 'CANVAS' && cls.includes('cvat3dpro-proj2d-canvas');
        if (sel === 'canvas.cvat-cuboid-projection-overlay') return this.tagName === 'CANVAS' && cls.includes('cvat-cuboid-projection-overlay');
        if (sel.includes(':not(')) return this.tagName === 'CANVAS' && !cls.includes('cvat3dpro-proj2d-canvas') && !cls.includes('cvat-cuboid-projection-overlay');
        return false;
      },
      querySelectorAll(sel) {
        const res = [];
        const walk = (n) => {
          for (const ch of n.children) {
            if (sel.split(',').some((p) => ch.matchesSelector(p.trim()))) res.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return res;
      },
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
    };
    el.classList = {
      contains: (c) => el.className.split(/\s+/).includes(c),
      toggle: (cls, force) => {
        const set = new Set(el.className.split(/\s+/).filter(Boolean));
        const has = set.has(cls);
        const next = force === undefined ? !has : Boolean(force);
        if (next) set.add(cls);
        else set.delete(cls);
        el.className = Array.from(set).join(' ');
      },
    };
    return el;
  };

  const sortedNuscNames = [
    'n015__CAM_BACK__100.jpg',
    'n015__CAM_BACK_LEFT__100.jpg',
    'n015__CAM_BACK_RIGHT__100.jpg',
    'n015__CAM_FRONT__100.jpg',
    'n015__CAM_FRONT_LEFT__100.jpg',
    'n015__CAM_FRONT_RIGHT__100.jpg',
  ].sort();
  const imgDataMap = Object.fromEntries(sortedNuscNames.map((n) => [n, { width: 1600, height: 900 }]));
  const wirePreOffsetReact = (hdrEl, initIdx) => {
    const offHook = { memoizedState: initIdx, queue: { dispatch: null }, next: null };
    const dataHook = { memoizedState: imgDataMap, next: null };
    offHook.next = dataHook;
    offHook.queue.dispatch = (nextIdx) => {
      offHook.memoizedState = nextIdx;
      hdrEl.textContent = sortedNuscNames[nextIdx];
    };
    hdrEl.textContent = sortedNuscNames[initIdx];
    return { memoizedState: offHook, return: null };
  };

  const body = makeEl('body');
  const cardTop = makeEl('div');
  cardTop.className = 'cvat-context-image-wrapper';
  cardTop._rect = { left: 950, top: 60, width: 320, height: 180 };
  const hdrTop = makeEl('div');
  hdrTop.className = 'cvat-context-image-header';
  const canTop = makeEl('canvas');
  canTop.width = 1600;
  canTop.height = 900;
  cardTop.append(hdrTop, canTop);
  cardTop.__reactFiber$mock = wirePreOffsetReact(hdrTop, sortedNuscNames.indexOf('n015__CAM_BACK_RIGHT__100.jpg'));

  const cardBot = makeEl('div');
  cardBot.className = 'cvat-context-image-wrapper';
  cardBot._rect = { left: 950, top: 260, width: 320, height: 180 };
  const hdrBot = makeEl('div');
  hdrBot.className = 'cvat-context-image-header';
  const canBot = makeEl('canvas');
  canBot.width = 1600;
  canBot.height = 900;
  cardBot.append(hdrBot, canBot);
  cardBot.__reactFiber$mock = wirePreOffsetReact(hdrBot, sortedNuscNames.indexOf('n015__CAM_FRONT_RIGHT__100.jpg'));

  body.append(cardTop, cardBot);

  let activeID = null;
  const carsBehind = [
    { clientID: 1, label: 'Car', color: '#38bdf8', points: [-0.3, -9.0, -0.9, 0, 0, Math.PI * 0.5, 4.6, 1.8, 1.9], occluded: false },
    { clientID: 2, label: 'Car', color: '#38bdf8', points: [-0.3, -17.0, -1.2, 0, 0, Math.PI * 0.5, 4.5, 1.7, 1.3], occluded: false },
  ];

  const sb = {
    window: null,
    localStorage: { getItem: () => '3d+2d', setItem: () => {} },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: () => 1,
    document: {
      body,
      addEventListener: () => {},
      removeEventListener: () => {},
      createElement: (t) => { const e = makeEl(t); e.offsetParent = body; return e; },
      querySelectorAll: (s) => body.querySelectorAll(s),
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      CALIB_MEM_KEY: 'cvat3dpro_calib_store',
      CALIB_URL_DEFAULT: 'http://127.0.0.1:5055',
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      isCvatOnlineHost: () => true,
      storageGet: async () => ({}),
      storageSet: async () => true,
      fetchLocalHttp: async () => ({ ok: false, status: 0 }),
      get3DRuntime: () => ({ frameFilename: 'G02_0001.pcd', relatedFiles: 6, activatedStateID: activeID, canvasInstance: {} }),
      getSettings: () => M.sanitizeSettings({ auto360Fallback: true, highlightActiveCameraCard: true, autoFocusActiveCamera: true }),
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: false }),
      getHostSelectedOnlyChecked: () => false,
      getCuboidsWithLiveTransforms: () => carsBehind.map((c) => ({ ...c, isActive: c.clientID === activeID, isLive: false })),
    },
  };
  sb.window = sb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8'), sb);

  // Neither car selected -> 0 false cuboid projections in CAM_BACK_RIGHT or CAM_FRONT_RIGHT!
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  const ovTopBefore = cardTop.querySelector('canvas.cvat3dpro-proj2d-canvas');
  const ovBotBefore = cardBot.querySelector('canvas.cvat3dpro-proj2d-canvas');
  assert.ok(ovTopBefore && !ovTopBefore._ctxCalls.some((c) => c[0] === 'strokeRect' || c[0] === 'fill'), 'Rear cars must not falsely project into CAM_BACK_RIGHT');
  assert.ok(ovBotBefore && !ovBotBefore._ctxCalls.some((c) => c[0] === 'strokeRect' || c[0] === 'fill'), 'Rear cars must not falsely project into CAM_FRONT_RIGHT');

  // Select car #1 -> top card promotes from CAM_BACK_RIGHT -> CAM_BACK, glows gold, and draws boxes in center of CAM_BACK!
  activeID = 1;
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  assert.strictEqual(hdrTop.textContent, 'n015__CAM_BACK__100.jpg', 'Top card must promote to CAM_BACK even when offset hook precedes data hook');
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  assert.ok(cardTop.classList.contains('cvat3dpro-cam-primary'), 'Promoted CAM_BACK card must glow primary gold');
  const badge = cardTop.querySelector('.cvat3dpro-cam-hit-badge');
  assert.ok(badge && badge.textContent.includes('#1'), 'Primary badge must show #1');
  const ovBack = cardTop.querySelector('canvas.cvat3dpro-proj2d-canvas');
  const rects = ovBack._ctxCalls.filter((c) => c[0] === 'strokeRect');
  assert.ok(rects.length >= 2, 'Promoted CAM_BACK card must draw projected bounding boxes for rear cars');
  const rectMidX = rects[0][1] + rects[0][3] * 0.5;
  assert.ok(rectMidX > 500 && rectMidX < 1100, `Projected rear car should appear near center of CAM_BACK, got x=${rectMidX}`);

  // 4. nuScenes calibrated_sensor quaternion + translation JSON import
  const nuscCalibJson = {
    LIDAR_TOP: {
      translation: [0.943713, 0.0, 1.84023],
      rotation: [0.706749, -0.015301, 0.017397, -0.707085],
    },
    CAM_FRONT: {
      translation: [1.700791, 0.015946, 1.510958],
      rotation: [0.499802, -0.503031, 0.497777, -0.499371],
      camera_intrinsic: [
        [1266.41720, 0.0, 816.26701],
        [0.0, 1266.41720, 504.59725],
        [0.0, 0.0, 1.0],
      ],
    },
  };
  const parsedNusc = M.parseRawCalibJson(nuscCalibJson);
  assert.ok(parsedNusc && parsedNusc.defaultCameras && parsedNusc.defaultCameras.cam_front, 'Must import nuScenes calibrated_sensor JSON');
  assert.deepStrictEqual(parsedNusc.defaultCameras.cam_front.size, [1600, 900]);
  const ptFwd = M.worldToCamPoint([0, 15, -0.5], parsedNusc.defaultCameras.cam_front.T);
  assert.ok(ptFwd[2] > 12, 'Forward +Y LiDAR point must lie in front of nuScenes CAM_FRONT');
  const uvFwd = M.projectCamPoint(ptFwd, parsedNusc.defaultCameras.cam_front, 1, 1);
  assert.ok(uvFwd && uvFwd[0] > 700 && uvFwd[0] < 920, `Forward +Y point must project near horizontal center of CAM_FRONT, got u=${uvFwd && uvFwd[0]}`);

  // 5. CSS & UI wiring checks
  const cssSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_styles.css'), 'utf8');
  const panelSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8');
  assert.ok(cssSrc.includes('.cvat-context-image-wrapper > .cvat-context-image-header') && cssSrc.includes('overflow: visible !important'));
  assert.ok(/\.cvat3dpro-proj-controls\s*\{[\s\S]*?position:\s*absolute;/.test(cssSrc));
  assert.ok(panelSrc.includes('auto360-rig-select') && panelSrc.includes('updateDockPosition'));
});

runTest('projected_2d_range_rings_on_360_camera_images', () => {
  // 1. Settings defaults & sanitization
  assert.strictEqual(M.DEFAULT_SETTINGS.showRangeRings2D, true);
  assert.strictEqual(M.sanitizeSettings({ showRangeRings2D: false }).showRangeRings2D, false);
  assert.strictEqual(M.sanitizeSettings({}).showRangeRings2D, true);

  // Helper mock CanvasRenderingContext2D recording geometry + label boxes
  const makeMockCtx = () => {
    const calls = [];
    let moveCount = 0;
    let lineCount = 0;
    const ctx = {
      calls,
      fillRects: [],
      texts: [],
      strokes: [],
      strokeStyle: '#000',
      fillStyle: '#000',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      globalAlpha: 1,
      font: '10px sans-serif',
      textBaseline: 'top',
      textAlign: 'left',
      save() { calls.push(['save']); },
      restore() { calls.push(['restore']); },
      beginPath() { moveCount = 0; lineCount = 0; calls.push(['beginPath']); },
      closePath() { calls.push(['closePath']); },
      moveTo(x, y) { moveCount++; calls.push(['moveTo', x, y]); },
      lineTo(x, y) { lineCount++; calls.push(['lineTo', x, y]); },
      setLineDash() {},
      stroke() {
        calls.push(['stroke', ctx.strokeStyle, ctx.lineWidth, moveCount, lineCount]);
        ctx.strokes.push({ strokeStyle: ctx.strokeStyle, lineWidth: ctx.lineWidth, lineCount });
      },
      fill() { calls.push(['fill']); },
      strokeRect(...a) { calls.push(['strokeRect', ...a]); },
      fillRect(x, y, w, h) {
        calls.push(['fillRect', x, y, w, h, ctx.fillStyle]);
        ctx.fillRects.push({ x, y, w, h, fillStyle: ctx.fillStyle });
      },
      fillText(text, x, y) {
        calls.push(['fillText', text, x, y, ctx.fillStyle]);
        ctx.texts.push({ text, x, y, fillStyle: ctx.fillStyle });
      },
      measureText(t) { return { width: String(t || '').length * 7 }; },
      clearRect(...a) { calls.push(['clearRect', ...a]); },
    };
    return ctx;
  };

  // 2. Pure ring projection on nuScenes CAM_FRONT & CAM_BACK (1600x900)
  const frontSpec = M.inferAuto360CameraSpec('CAM_FRONT', 0, 6, ['CAM_FRONT', 'CAM_FRONT_LEFT', 'CAM_FRONT_RIGHT', 'CAM_BACK', 'CAM_BACK_LEFT', 'CAM_BACK_RIGHT']);
  const frontCam = M.buildAuto360CameraCalib(1600, 900, frontSpec.azimuthDeg, frontSpec.fovDeg, frontSpec.pitchDeg, { pos: frontSpec.pos });
  const ctxFront = makeMockCtx();
  const resFront = M.drawProjectedRangeRingsOnCanvas(ctxFront, 1600, 900, frontCam, {
    radii: [10, 20, 30, 50],
    groundZ: -1.73,
    groundZOffset: 0,
    displayWidth: 400,
    showLabels: true,
  });

  assert.strictEqual(resFront.ringsDrawn, 4, 'All 4 range rings must project onto nuScenes CAM_FRONT road');
  assert.strictEqual(resFront.labelsDrawn, 4, 'All 4 range ring labels must render on CAM_FRONT');
  assert.deepStrictEqual(resFront.visibleRadii, [10, 20, 30, 50]);
  assert.deepStrictEqual(ctxFront.texts.map((t) => t.text), ['10m', '20m', '30m', '50m']);
  assert.strictEqual(ctxFront.calls.some((c) => c[0] === 'strokeRect'), false, 'Ring labels must not emit strokeRect calls');
  // 2 strokes per ring (dark casing + colored stroke)
  assert.strictEqual(ctxFront.strokes.length, 8);
  assert.strictEqual(ctxFront.strokes[1].strokeStyle, M.RING_COLORS[0]);
  assert.strictEqual(ctxFront.strokes[3].strokeStyle, M.RING_COLORS[1]);
  assert.strictEqual(ctxFront.strokes[5].strokeStyle, M.RING_COLORS[2]);
  assert.strictEqual(ctxFront.strokes[7].strokeStyle, M.RING_COLORS[3]);

  // Verify label pill bounding boxes do not overlap each other
  const bgPills = ctxFront.fillRects.filter((r) => r.fillStyle === 'rgba(9, 14, 26, 0.84)');
  assert.strictEqual(bgPills.length, 4);
  for (let i = 0; i < bgPills.length; i++) {
    for (let j = i + 1; j < bgPills.length; j++) {
      const a = bgPills[i];
      const b = bgPills[j];
      const overlaps = !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);
      assert.strictEqual(overlaps, false, `Range ring labels ${i} and ${j} must not collide`);
    }
  }

  // Raising groundZOffset (+0.6m) shifts ground rings higher in image (smaller y coordinate)
  const ctxRaised = makeMockCtx();
  M.drawProjectedRangeRingsOnCanvas(ctxRaised, 1600, 900, frontCam, {
    radii: [10, 20, 30, 50],
    groundZ: -1.73,
    groundZOffset: 0.6,
    displayWidth: 400,
    showLabels: true,
  });
  const label10Base = ctxFront.texts.find((t) => t.text === '10m');
  const label10Raised = ctxRaised.texts.find((t) => t.text === '10m');
  assert.ok(label10Raised && label10Raised.y < label10Base.y, 'Increasing groundZOffset must move projected 2D ring upward');

  // Gallery/compact mode with showLabels: false suppresses text while still drawing arcs
  const ctxNoLbl = makeMockCtx();
  const resNoLbl = M.drawProjectedRangeRingsOnCanvas(ctxNoLbl, 1600, 900, frontCam, {
    radii: [10, 20],
    groundZ: -1.73,
    showLabels: false,
    compact: true,
  });
  assert.strictEqual(resNoLbl.ringsDrawn, 2);
  assert.strictEqual(resNoLbl.labelsDrawn, 0);
  assert.strictEqual(ctxNoLbl.texts.length, 0);

  // 3. projection2d_overlay.js integration: renders 2D rings even with 0 cuboids, reacts to toggle/radii/Z+, skips gallery labels
  const makeEl = (tag, cls = '') => {
    const el = {
      tagName: String(tag || 'DIV').toUpperCase(),
      className: cls,
      textContent: '',
      attributes: {},
      style: {},
      dataset: {},
      children: [],
      parentElement: null,
      width: 1600,
      height: 900,
      _rect: { left: 0, top: 0, width: 320, height: 180 },
      _ctx: null,
      _ctxCalls: [],
      classList: {
        contains: (c) => el.className.split(/\s+/).includes(c),
        add: (...cs) => cs.forEach((c) => { if (!el.classList.contains(c)) el.className = `${el.className} ${c}`.trim(); }),
        remove: (...cs) => { el.className = el.className.split(/\s+/).filter((x) => x && !cs.includes(x)).join(' '); },
        toggle: (c, f) => {
          const want = f === undefined ? !el.classList.contains(c) : Boolean(f);
          if (want) el.classList.add(c);
          else el.classList.remove(c);
        },
      },
      setAttribute(k, v) { el.attributes[k] = String(v); },
      getAttribute(k) { return el.attributes[k]; },
      append(...nodes) { nodes.forEach((n) => { if (n && typeof n === 'object') { n.parentElement = el; el.children.push(n); } }); },
      appendChild(n) { el.append(n); return n; },
      remove() {
        if (el.parentElement) {
          el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
          el.parentElement = null;
        }
      },
      closest(sel) {
        let cur = el;
        while (cur) {
          if (sel.split(',').some((p) => cur.classList.contains(p.trim().replace(/^\./, '')))) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      getBoundingClientRect() { return { ...el._rect }; },
      getContext() {
        if (!el._ctx) el._ctx = makeMockCtx();
        el._ctxCalls = el._ctx.calls;
        return el._ctx;
      },
      addEventListener() {},
      removeEventListener() {},
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children || []) {
            const match = sel.split(',').some((s) => {
              const t = s.trim();
              if (t === '.cvat-context-image-header') return c.classList.contains('cvat-context-image-header');
              if (t === '.cvat-context-image-wrapper') return c.classList.contains('cvat-context-image-wrapper');
              if (t === '.cvat-context-image-gallery-item') return c.classList.contains('cvat-context-image-gallery-item');
              if (t === 'canvas.cvat3dpro-proj2d-canvas') return c.tagName === 'CANVAS' && c.classList.contains('cvat3dpro-proj2d-canvas');
              if (t.includes(':not(')) return c.tagName === 'CANVAS' && !c.classList.contains('cvat3dpro-proj2d-canvas') && !c.classList.contains('cvat-cuboid-projection-overlay');
              return false;
            });
            if (match) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      },
    };
    return el;
  };

  const body = makeEl('body');
  const mainCard = makeEl('div', 'cvat-context-image-wrapper');
  const mainHdr = makeEl('div', 'cvat-context-image-header');
  mainHdr.textContent = 'n008__CAM_FRONT__01.jpg';
  const mainCvs = makeEl('canvas', 'cvat-context-canvas');
  mainCard.append(mainHdr, mainCvs);

  const galItem = makeEl('div', 'cvat-context-image-gallery-item');
  const galHdr = makeEl('div', 'cvat-context-image-header');
  galHdr.textContent = 'n008__CAM_BACK__01.jpg';
  const galCvs = makeEl('canvas', 'cvat-context-canvas');
  galItem.append(galHdr, galCvs);
  body.append(mainCard, galItem);

  let curSettings = M.sanitizeSettings({ auto360Fallback: true, showRangeRings2D: true, rangeRingRadii: [10, 20, 30, 50] });
  const sb = {
    window: null,
    localStorage: { getItem: () => '3d+2d', setItem: () => {} },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: () => 1,
    document: {
      body,
      addEventListener: () => {},
      removeEventListener: () => {},
      createElement: (t) => makeEl(t),
      querySelectorAll: (s) => body.querySelectorAll(s),
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      CALIB_MEM_KEY: 'cvat3dpro_calib_store',
      CALIB_URL_DEFAULT: 'http://127.0.0.1:5055',
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      isCvatOnlineHost: () => true,
      storageGet: async () => ({}),
      storageSet: async () => true,
      fetchLocalHttp: async () => ({ ok: false, status: 0 }),
      get3DRuntime: () => ({ frameFilename: 'f001.pcd', relatedFiles: 6, activatedStateID: null, canvasInstance: {} }),
      getSettings: () => curSettings,
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: false }),
      getHostSelectedOnlyChecked: () => false,
      getCuboidsWithLiveTransforms: () => [],
    },
  };
  sb.window = sb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8'), sb);

  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({}), true);
  const mainOv = mainCard.querySelector('canvas.cvat3dpro-proj2d-canvas');
  const galOv = galItem.querySelector('canvas.cvat3dpro-proj2d-canvas');
  assert.ok(mainOv && mainOv._ctx.strokes.length >= 6, 'Main 360 card must draw 2D range rings even when frame has 0 cuboids');
  assert.ok(mainOv._ctx.texts.some((t) => t.text === '10m'), 'Main 360 card must draw ring distance labels');
  assert.ok(galOv && galOv._ctx.strokes.length >= 4 && galOv._ctx.texts.length === 0, 'Gallery card must draw rings cleanly without label clutter');

  // Change radii -> syncIfDirty must detect change and redraw with new label
  curSettings = M.sanitizeSettings({ ...curSettings, rangeRingRadii: [15, 25] });
  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({}), true, 'Changing rangeRingRadii must trigger 2D ring redraw');
  assert.deepStrictEqual(mainOv._ctx.texts.slice(-2).map((t) => t.text), ['15m', '25m']);

  // Change groundZOffset -> syncIfDirty detects change
  curSettings = M.sanitizeSettings({ ...curSettings, rangeRingGroundZOffset: 0.45 });
  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({}), true, 'Changing rangeRingGroundZOffset must trigger 2D ring redraw');

  // Disable showRangeRings2D -> syncIfDirty clears ring strokes cleanly
  curSettings = M.sanitizeSettings({ ...curSettings, showRangeRings2D: false });
  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({}), true, 'Disabling showRangeRings2D must trigger redraw');
  const afterDisableCalls = mainOv._ctx.calls.slice(mainOv._ctx.calls.map((c) => c[0]).lastIndexOf('clearRect'));
  assert.strictEqual(afterDisableCalls.some((c) => c[0] === 'stroke' || c[0] === 'fillText'), false, 'No rings should draw when showRangeRings2D is false');

  // 4. UI Panel Tab 2D wiring check
  const panelSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8');
  assert.ok(panelSrc.includes("'showRangeRings2D'") && panelSrc.includes('Vòng cự ly 2D'), 'Tab 2D must expose Vòng cự ly 2D checkbox');
});

runTest('per_camera_yaw_2deg_nudge_and_direct_numeric_input', () => {
  const makeEl = (tag = 'div', cls = '') => {
    const el = {
      tagName: String(tag).toUpperCase(),
      className: cls,
      textContent: '',
      value: '',
      attributes: {},
      style: { setProperty(k, v) { el.style[k] = v; }, removeProperty(k) { delete el.style[k]; } },
      dataset: {},
      children: [],
      parentElement: null,
      width: 1600,
      height: 900,
      _rect: { left: 0, top: 0, width: 320, height: 180 },
      _listeners: {},
      _ctxCalls: [],
      blurred: false,
      blur() { el.blurred = true; },
      classList: {
        contains: (c) => el.className.split(/\s+/).includes(c),
        add: (...cs) => cs.forEach((c) => { if (!el.classList.contains(c)) el.className = `${el.className} ${c}`.trim(); }),
        remove: (...cs) => { el.className = el.className.split(/\s+/).filter((x) => x && !cs.includes(x)).join(' '); },
        toggle: (c, f) => {
          const want = f === undefined ? !el.classList.contains(c) : Boolean(f);
          if (want) el.classList.add(c);
          else el.classList.remove(c);
        },
      },
      setAttribute(k, v) { el.attributes[k] = String(v); },
      getAttribute(k) { return el.attributes[k]; },
      append(...nodes) { nodes.forEach((n) => { if (n && typeof n === 'object') { n.parentElement = el; el.children.push(n); } }); },
      appendChild(n) { el.append(n); return n; },
      remove() {
        if (el.parentElement) {
          el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
          el.parentElement = null;
        }
      },
      closest(sel) {
        let cur = el;
        while (cur) {
          if (sel.split(',').some((p) => cur.classList.contains(p.trim().replace(/^\./, '')))) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      getBoundingClientRect() { return { ...el._rect }; },
      getContext() {
        return {
          clearRect() {}, save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
          setLineDash() {}, stroke() {}, fill() {}, strokeRect() {}, fillRect() {}, fillText() {},
          measureText: (t) => ({ width: String(t || '').length * 6 }),
        };
      },
      addEventListener(type, fn) {
        el._listeners[type] = el._listeners[type] || [];
        el._listeners[type].push(fn);
      },
      removeEventListener() {},
      dispatch(type, ev = {}) {
        (el._listeners[type] || []).forEach((fn) => fn(ev));
      },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.children || []) {
            const match = sel.split(',').some((s) => {
              const t = s.trim();
              if (t.startsWith('.')) return c.classList.contains(t.slice(1));
              if (t === 'canvas.cvat3dpro-proj2d-canvas') return c.tagName === 'CANVAS' && c.classList.contains('cvat3dpro-proj2d-canvas');
              if (t.includes(':not(')) return c.tagName === 'CANVAS' && !c.classList.contains('cvat3dpro-proj2d-canvas') && !c.classList.contains('cvat-cuboid-projection-overlay');
              return false;
            });
            if (match) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      },
    };
    return el;
  };

  const body = makeEl('body');
  const card = makeEl('div', 'cvat-context-image-wrapper');
  const hdr = makeEl('div', 'cvat-context-image-header');
  hdr.textContent = 'n008__CAM_FRONT__01.jpg';
  const origCvs = makeEl('canvas', 'cvat-context-canvas');
  card.append(hdr, origCvs);
  body.appendChild(card);

  let curSettings = M.sanitizeSettings({ auto360Fallback: true });
  const sb = {
    window: null,
    localStorage: { getItem: () => '3d+2d', setItem: () => {} },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: () => 1,
    document: {
      body,
      activeElement: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      createElement: (t) => makeEl(t),
      querySelectorAll: (s) => body.querySelectorAll(s),
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      CALIB_MEM_KEY: 'cvat3dpro_calib_store',
      CALIB_URL_DEFAULT: 'http://127.0.0.1:5055',
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      isCvatOnlineHost: () => true,
      storageGet: async () => ({}),
      storageSet: async () => true,
      fetchLocalHttp: async () => ({ ok: false, status: 0 }),
      get3DRuntime: () => ({ frameFilename: 'f001.pcd', relatedFiles: 6, activatedStateID: null, canvasInstance: {} }),
      getSettings: () => curSettings,
      updateSettings: (patch) => {
        curSettings = M.sanitizeSettings({ ...curSettings, ...patch });
        sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
      },
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: false }),
      getHostSelectedOnlyChecked: () => false,
      getCuboidsWithLiveTransforms: () => [],
    },
  };
  sb.window = sb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8'), sb);
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});

  const nudges = hdr.querySelectorAll('.cvat3dpro-proj-nudge');
  const yawInput = hdr.querySelector('.cvat3dpro-proj-yaw-input');
  assert.strictEqual(nudges.length, 2);
  assert.ok(yawInput, 'Compact numeric Yaw input must be rendered between ◀ and ▶');
  assert.strictEqual(yawInput.value, '0');

  // Default click steps +-2 deg
  let stopped = 0;
  nudges[1].dispatch('click', { shiftKey: false, altKey: false, stopPropagation() { stopped++; } });
  assert.strictEqual(curSettings.auto360CamOffsets.cam_front.yaw, 2, 'Right nudge must increment by +2°');
  assert.strictEqual(yawInput.value, '2');
  assert.ok(yawInput.classList.contains('is-offset'));

  nudges[0].dispatch('click', { shiftKey: true, altKey: false, stopPropagation() {} });
  assert.strictEqual(curSettings.auto360CamOffsets.cam_front.yaw, 1.5, 'Shift+Left nudge must decrement by -0.5°');
  assert.strictEqual(yawInput.value, '1.5');

  nudges[1].dispatch('click', { shiftKey: false, altKey: true, stopPropagation() {} });
  assert.strictEqual(curSettings.auto360CamOffsets.cam_front.yaw, 11.5, 'Alt+Right nudge must increment by +10°');

  // Direct numeric input + keydown propagation guard
  let keyStopped = false;
  let enterPrevented = false;
  yawInput.value = '-4.5';
  yawInput.dispatch('input', {});
  assert.strictEqual(curSettings.auto360CamOffsets.cam_front.yaw, -4.5, 'Live decimal input must update cam_front yaw immediately');
  yawInput.dispatch('keydown', { key: 'Enter', stopPropagation() { keyStopped = true; }, preventDefault() { enterPrevented = true; } });
  assert.strictEqual(keyStopped, true, 'Keydown inside yaw input must not leak to CVAT shortcuts');
  assert.strictEqual(enterPrevented, true);
  assert.strictEqual(yawInput.blurred, true);

  // Double-click resets per-camera yaw to 0 and cleans empty entry
  yawInput.dispatch('dblclick', { stopPropagation() {} });
  assert.strictEqual(curSettings.auto360CamOffsets.cam_front, undefined, 'Resetting to 0° must clean empty offset entry');
  assert.strictEqual(yawInput.value, '0');
  assert.strictEqual(yawInput.classList.contains('is-offset'), false);

  // Set non-zero offset on cam_front, then switch card to cam_back -> input reflects cam_back (0), switch back -> shows saved cam_front yaw
  yawInput.value = '6';
  yawInput.dispatch('change', {});
  assert.strictEqual(curSettings.auto360CamOffsets.cam_front.yaw, 6);
  hdr.textContent = 'n008__CAM_BACK__01.jpg';
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  assert.strictEqual(yawInput.value, '0', 'Switching card camera must display new camera offset (0)');
  hdr.textContent = 'n008__CAM_FRONT__01.jpg';
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  assert.strictEqual(yawInput.value, '6', 'Switching back must restore cam_front saved offset');

  const cssSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_styles.css'), 'utf8');
  assert.ok(cssSrc.includes('.cvat3dpro-proj-yaw-input') && cssSrc.includes('.cvat3dpro-proj-controls.is-auto .cvat3dpro-proj-yaw-input'));
});

runTest('camera_orientation_update_syncs_2d_cuboid_matching_highlight_promotion_and_hittest', () => {
  const makeEl = (tag = 'div', cls = '') => {
    const listeners = {};
    const classSet = new Set(String(cls || '').split(/\s+/).filter(Boolean));
    const el = {
      tagName: String(tag).toUpperCase(),
      get className() { return Array.from(classSet).join(' '); },
      set className(v) {
        classSet.clear();
        String(v || '').split(/\s+/).filter(Boolean).forEach((c) => classSet.add(c));
      },
      textContent: '',
      children: [],
      parentElement: null,
      offsetParent: null,
      offsetLeft: 0,
      offsetTop: 0,
      offsetWidth: 400,
      offsetHeight: 225,
      width: String(tag).toLowerCase() === 'canvas' ? 1600 : 0,
      height: String(tag).toLowerCase() === 'canvas' ? 900 : 0,
      dataset: {},
      style: {
        setProperty(k, v) { this[k] = v; },
        removeProperty(k) { delete this[k]; },
      },
      _attrs: {},
      _ctxCalls: [],
      _rect: { left: 0, top: 0, width: 400, height: 225 },
      setAttribute(k, v) { this._attrs[k] = String(v); },
      getAttribute(k) { return k in this._attrs ? this._attrs[k] : null; },
      removeAttribute(k) { delete this._attrs[k]; },
      classList: {
        add(...cs) { cs.forEach((c) => classSet.add(c)); },
        remove(...cs) { cs.forEach((c) => classSet.delete(c)); },
        contains(c) { return classSet.has(c); },
        toggle(c, f) {
          if (f === undefined) {
            if (classSet.has(c)) { classSet.delete(c); return false; }
            classSet.add(c); return true;
          }
          if (f) classSet.add(c); else classSet.delete(c);
          return Boolean(f);
        },
      },
      appendChild(c) { c.parentElement = this; this.children.push(c); return c; },
      append(...cs) { cs.forEach((c) => this.appendChild(c)); },
      remove() {
        if (this.parentElement) {
          this.parentElement.children = this.parentElement.children.filter((x) => x !== this);
          this.parentElement = null;
        }
      },
      contains(target) {
        if (this === target) return true;
        return this.children.some((c) => c === target || (c.contains && c.contains(target)));
      },
      closest(sel) {
        const parts = sel.split(',').map((s) => s.trim().replace(/^\./, ''));
        let cur = this;
        while (cur) {
          if (parts.some((p) => cur.classList.contains(p))) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      matches(sel) {
        return sel.split(',').map((s) => s.trim().replace(/^:scope\s*>\s*/i, '')).some((part) => {
          const clsMatches = [...part.matchAll(/\.([a-zA-Z0-9_-]+)/g)].map((m) => m[1]);
          const notClss = [...part.matchAll(/:not\(\.([a-zA-Z0-9_-]+)\)/g)].map((m) => m[1]);
          let ok = true;
          if (/^canvas\b/i.test(part) && this.tagName !== 'CANVAS') ok = false;
          if (/^img\b/i.test(part) && this.tagName !== 'IMG') ok = false;
          if (/^\[title\]$/.test(part) && !('title' in this._attrs)) ok = false;
          clsMatches.forEach((c) => {
            if (!part.includes(`:not(.${c})`) && !this.classList.contains(c)) ok = false;
          });
          notClss.forEach((c) => { if (this.classList.contains(c)) ok = false; });
          return ok;
        });
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const ch of n.children) {
            if (ch.matches && ch.matches(sel)) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      addEventListener(t, fn) { if (!listeners[t]) listeners[t] = []; listeners[t].push(fn); },
      removeEventListener() {},
      dispatch(t, ev = {}) { (listeners[t] || []).forEach((fn) => fn(ev)); },
      getBoundingClientRect() { return this._rect; },
      getContext() {
        const calls = el._ctxCalls;
        return {
          clearRect() { calls.length = 0; },
          save() {},
          restore() {},
          beginPath() {},
          closePath() {},
          moveTo() {},
          lineTo() {},
          stroke() { calls.push(['stroke', this.strokeStyle]); },
          fill() {},
          setLineDash() {},
          strokeRect(...a) { calls.push(['strokeRect', ...a]); },
          fillRect() {},
          fillText(...a) { calls.push(['fillText', ...a]); },
          measureText(t) { return { width: String(t || '').length * 7 }; },
        };
      },
    };
    return el;
  };

  // Build 2 cards whose visible headers are truncated ("CAM_FRONT...") while full names live in title attr & React fiber
  const rawCamNames = ['CAM_BACK.jpg', 'CAM_FRONT.jpg'];
  const makeFiberCard = (initialIdx, truncLabel, rectTop) => {
    let curIdx = initialIdx;
    const card = makeEl('div', 'cvat-context-image-wrapper');
    card._rect = { left: 0, top: rectTop, width: 400, height: 225 };
    const hdr = makeEl('div', 'cvat-context-image-header');
    const titleSpan = makeEl('span', 'ant-typography');
    titleSpan.textContent = truncLabel;
    titleSpan.setAttribute('title', rawCamNames[curIdx]);
    hdr.appendChild(titleSpan);
    const canvas = makeEl('canvas');
    canvas._rect = { left: 0, top: rectTop, width: 400, height: 225 };
    card.append(hdr, canvas);

    const imgsState = {
      [rawCamNames[0]]: { width: 1600, height: 900 },
      [rawCamNames[1]]: { width: 1600, height: 900 },
    };
    const offsetHook = {
      get memoizedState() { return curIdx; },
      next: { memoizedState: imgsState, next: null },
      queue: {
        dispatch(nextIdx) {
          curIdx = nextIdx;
          const nm = rawCamNames[curIdx];
          titleSpan.textContent = nm.startsWith('CAM_FRONT') ? 'CAM_FRONT...' : 'CAM_BACK...';
          titleSpan.setAttribute('title', nm);
        },
      },
    };
    card.__reactFiber$test = { memoizedState: offsetHook, return: null };
    return { card, hdr, titleSpan, canvas, getIdx: () => curIdx };
  };

  const body = makeEl('div');
  const rglTop = makeEl('div', 'react-grid-item');
  const rglBot = makeEl('div', 'react-grid-item');
  // Top slot initially holds CAM_BACK (idx 0), bottom holds CAM_FRONT (idx 1)
  const topSlot = makeFiberCard(0, 'CAM_BACK...', 0);
  const botSlot = makeFiberCard(1, 'CAM_FRONT...', 240);
  rglTop.appendChild(topSlot.card);
  rglBot.appendChild(botSlot.card);
  body.append(rglTop, rglBot);

  // Car #77 sits at front of ego in generic_x: (+15, 0, -0.8) -> visible in cam_front, NOT in cam_back
  let activeID = 77;
  let activatedByClick = [];
  const cuboid = { clientID: 77, label: 'Car', color: '#38bdf8', points: [15, 0, -0.8, 0, 0, 0, 4.4, 1.9, 1.5], occluded: false };
  let curSettings = M.sanitizeSettings({
    auto360Fallback: true,
    auto360RigPreset: 'generic_x',
    highlightActiveCameraCard: true,
    autoFocusActiveCamera: true,
    showGroundPlane: true,
    groundColorMode: 'cam360',
  });

  const sb = {
    window: null,
    localStorage: { getItem: () => '3d+2d', setItem: () => {} },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: () => 1,
    document: {
      body,
      addEventListener: () => {},
      removeEventListener: () => {},
      createElement: (t) => { const e = makeEl(t); e.offsetParent = body; return e; },
      querySelectorAll: (s) => body.querySelectorAll(s),
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      CALIB_MEM_KEY: 'cvat3dpro_calib_store',
      CALIB_URL_DEFAULT: 'http://127.0.0.1:5055',
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      storageGet: async () => ({}),
      storageSet: async () => true,
      fetchLocalHttp: async () => ({ ok: false, status: 0 }),
      get3DRuntime: () => ({ frameFilename: '000001.pcd', relatedFiles: 2, activatedStateID: activeID, canvasInstance: {} }),
      getSettings: () => curSettings,
      updateSettings: (patch) => {
        curSettings = M.sanitizeSettings({ ...curSettings, ...patch });
        sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
      },
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: false }),
      getHostSelectedOnlyChecked: () => false,
      getCuboidsWithLiveTransforms: () => [{ ...cuboid, isActive: cuboid.clientID === activeID, isLive: false }],
      activateCuboid: (_store, id) => { activatedByClick.push(id); },
    },
  };
  sb.window = sb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8'), sb);
  sb.__CVAT3DPRO_PROJ2D__.startProjection2D({});

  // Pass 1: truncated headers + React state must promote cam_front to top slot and glow it
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  assert.strictEqual(topSlot.titleSpan.getAttribute('title'), 'CAM_FRONT.jpg', 'Initially cam_front promotes to top slot');
  assert.ok(topSlot.card.classList.contains('cvat3dpro-cam-primary'), 'Top card (cam_front) glows primary');
  assert.ok(!botSlot.card.classList.contains('cvat3dpro-cam-hit'), 'Bottom card (cam_back) has no hit highlight');
  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.getCameraGroundZones().activeCamKey, 'cam_front');

  // Verify 2D click on projected center in topSlot (cam_front) hits cuboid #77, while bottomSlot (cam_back) does not
  topSlot.canvas.dispatch('click', { clientX: 200, clientY: 123 });
  botSlot.canvas.dispatch('click', { clientX: 200, clientY: 363 });
  assert.deepStrictEqual(activatedByClick, [77], '2D hit-test must catch cuboid in cam_front before orientation change');

  // Pass 2: Per-camera Yaw offset ONLY rotates that camera's 3D ground sector ("góc nền") and NEVER drags/moves 2D cuboids or false-triggers highlight/hitboxes!
  activatedByClick = [];
  curSettings = M.sanitizeSettings({
    ...curSettings,
    auto360CamOffsets: {
      cam_front: { yaw: 180 },
      cam_back: { yaw: 180 },
    },
  });
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});

  assert.strictEqual(topSlot.titleSpan.getAttribute('title'), 'CAM_FRONT.jpg', 'Per-camera yaw must NOT re-assign 2D cuboid projection to CAM_BACK');
  assert.ok(topSlot.card.classList.contains('cvat3dpro-cam-primary'), 'cam_front must remain primary');
  assert.ok(!botSlot.card.classList.contains('cvat3dpro-cam-hit'), 'cam_back must NOT falsely catch cam_front cuboid');
  const perCamZones = sb.__CVAT3DPRO_PROJ2D__.getCameraGroundZones();
  assert.strictEqual(perCamZones.activeCamKey, 'cam_front');
  assert.ok(Math.abs(Math.abs(perCamZones.byCamKey.cam_back.azDeg) - 0) < 1.0, `Expected cam_back 3D ground sector rotated to ~0 deg, got ${perCamZones.byCamKey.cam_back.azDeg}`);
  botSlot.canvas.dispatch('click', { clientX: 200, clientY: 363 });
  assert.deepStrictEqual(activatedByClick, [], 'Per-camera yaw must NOT pull 2D hitbox into CAM_BACK');
  topSlot.canvas.dispatch('click', { clientX: 200, clientY: 123 });
  assert.deepStrictEqual(activatedByClick, [77], '2D hitbox must remain fixed in CAM_FRONT');

  // Pass 3: Reset per-camera offsets and rotate GLOBAL auto360YawOffsetDeg=180 -> DOES rotate the whole rig 2D+3D, promoting cam_back
  activatedByClick = [];
  curSettings = M.sanitizeSettings({
    ...curSettings,
    auto360CamOffsets: {},
    auto360YawOffsetDeg: 180,
  });
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  assert.strictEqual(topSlot.titleSpan.getAttribute('title'), 'CAM_BACK.jpg', 'Global rig yaw=180 must promote CAM_BACK');
  assert.ok(topSlot.card.classList.contains('cvat3dpro-cam-primary'));
  assert.ok(!botSlot.card.classList.contains('cvat3dpro-cam-hit'), 'Old cam_front highlight must clear after global rig rotation');
  assert.strictEqual(sb.__CVAT3DPRO_PROJ2D__.getCameraGroundZones().activeCamKey, 'cam_back');
  botSlot.canvas.dispatch('click', { clientX: 200, clientY: 363 });
  assert.deepStrictEqual(activatedByClick, [], 'Old CAM_FRONT card must not retain stale hitbox after global rotation');
  topSlot.canvas.dispatch('click', { clientX: 200, clientY: 123 });
  assert.deepStrictEqual(activatedByClick, [77], 'Promoted CAM_BACK card catches #77 after global rotation');

  // Pass 4: Truncated header ("CAM_BACK_R...") without title attribute resolves full key from React fiber state
  topSlot.titleSpan.removeAttribute('title');
  topSlot.titleSpan.textContent = 'CAM_BACK_R...';
  topSlot.card.__reactFiber$test = {
    memoizedState: {
      memoizedState: 0,
      next: {
        memoizedState: {
          'n008__CAM_BACK_RIGHT__01.jpg': { width: 1600, height: 900 },
          'n008__CAM_FRONT_LEFT__01.jpg': { width: 1600, height: 900 },
        },
        next: null,
      },
      queue: { dispatch() {} },
    },
    return: null,
  };
  sb.__CVAT3DPRO_PROJ2D__.syncIfDirty({});
  assert.strictEqual(topSlot.card.dataset.cvat3dproCamKey, 'cam_back_right', 'Truncated header without title must resolve full React fiber camera key');

  // Verify overlay3d_hud.js syncs PROJ2D before syncing 3D ground shader so 3D zones never lag 1 frame
  const hudSrcNow = fs.readFileSync(path.join(EXT_DIR, 'page', 'overlay3d_hud.js'), 'utf8');
  const syncIdx = hudSrcNow.indexOf('window.__CVAT3DPRO_PROJ2D__.syncIfDirty(activeStore)');
  const fxIdx = hudSrcNow.indexOf('window.__CVAT3DPRO_POINTFX__.syncPointCloudFX(activeStore');
  assert.ok(syncIdx > 0 && fxIdx > syncIdx, 'overlay3d_hud.js must sync PROJ2D camera zones before POINTFX updates 3D ground shader');
});

runTest('camera_fov_boundary_rays_and_accurate_yaw_nudge_tooltips', () => {
  // 1. Screenshot scenario: Pedestrian #6 at (-14.75, 5.37) in nuScenes 6-cam rig with cam_back_left yaw=-11
  // Per-camera yaw rotates ONLY the 3D ground zone (-160 + -11 = -171 deg) while 2D projection remains fixed at -160 deg!
  const keys = ['cam_front', 'cam_front_right', 'cam_back_right', 'cam_back', 'cam_back_left', 'cam_front_left'];
  const buildCams = (blGroundYaw) => {
    const cams = {};
    keys.forEach((k, i) => {
      const spec = M.inferAuto360CameraSpec(k, i, 6, keys, '000001.pcd', 'auto');
      const perYaw = k === 'cam_back_left' ? blGroundYaw : 0;
      const az = M.normalizeYawDeg(spec.azimuthDeg + perYaw);
      cams[k] = M.buildAuto360CameraCalib(1600, 900, az, spec.fovDeg, spec.pitchDeg, {
        rollDeg: spec.rollDeg, pos: spec.pos, dist: spec.dist, cxRatio: spec.cxRatio, cyRatio: spec.cyRatio, globalYawOffsetDeg: perYaw,
      });
    });
    return cams;
  };
  const pedCuboid = { clientID: 6, points: [-14.75, 5.37, -0.8, 0, 0, 0, 0.7, 0.7, 1.7] };
  const projCams = buildCams(0);
  const groundCamsNeg11 = buildCams(-11);
  const rankProj = M.rankCamerasForCuboid(pedCuboid, projCams);
  const zones = M.buildCameraGroundZones(groundCamsNeg11, rankProj.bestCamKey, rankProj.visibleKeys, projCams);
  assert.deepStrictEqual(zones.visibleCamKeys, ['cam_front_left'], 'Pedestrian #6 stays strictly in cam_front_left (NOT pulled into cam_back_left at yaw=-11)');
  const blZone = zones.byCamKey.cam_back_left;
  assert.ok(Math.abs(blZone.azDeg - (-171)) < 0.8, `Ground zone azDeg rotates to ~-171 deg, got ${blZone.azDeg}`);
  assert.ok(Math.abs(((blZone.projAzRad * 180) / Math.PI) - (-160)) < 0.8, '2D projection azRad remains fixed at -160 deg');
  assert.ok(blZone.halfFovLeftRad > 0.45 && blZone.halfFovRightRad > 0.45);
  assert.ok(Math.hypot(blZone.originX, blZone.originY) > 0.1 && Math.hypot(blZone.originX, blZone.originY) < 2.0);

  // 2. Projection tooltips clarify that per-camera Yaw rotates ONLY 3D ground zone & preserves 2D boxes
  const projSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8');
  assert.ok(projSrc.includes('Xoay góc nền 3D của camera này -2°') && projSrc.includes('Xoay góc nền 3D của camera này +2°'));
  assert.ok(projSrc.includes('giữ nguyên box 2D') && projSrc.includes('getInspectedCameraKey'));

  // 3. drawCameraFovRaysOn3D draws boundary rays, arc, and FOV pills for inspected & overlapping cameras
  const hudSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'overlay3d_hud.js'), 'utf8');
  const calls = [];
  const mockCtx = {
    save() {},
    restore() {},
    beginPath() {},
    closePath() {},
    moveTo(x, y) { calls.push(['moveTo', x, y]); },
    lineTo(x, y) { calls.push(['lineTo', x, y]); },
    quadraticCurveTo() {},
    stroke() { calls.push(['stroke', this.strokeStyle, this.lineWidth]); },
    fill() {},
    setLineDash(d) { calls.push(['setLineDash', d]); },
    measureText: (t) => ({ width: String(t || '').length * 6 }),
    fillText(t) { calls.push(['fillText', String(t)]); },
  };
  const hudSb = {
    window: null,
    document: { querySelector: () => null, querySelectorAll: () => [] },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: { getSettings: () => M.sanitizeSettings({ showGroundPlane: true, groundColorMode: 'cam360' }) },
    __CVAT3DPRO_PROJ2D__: {
      getCameraGroundZones: () => zones,
      getInspectedCameraKey: () => 'cam_back_left',
    },
  };
  hudSb.window = hudSb;
  vm.runInNewContext(hudSrc, hudSb);

  // Top-down orthographic-like viewLookingDown at origin
  const viewMatTop = [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, -40, 1,
  ];
  const projMatTop = [
    1 / 40, 0, 0, 0,
    0, 1 / 40, 0, 0,
    0, 0, -0.02, 0,
    0, 0, 0, 1,
  ];
  const conesDrawn = hudSb.__CVAT3DPRO_HUD__.drawCameraFovRaysOn3D(
    mockCtx,
    viewMatTop,
    projMatTop,
    1200,
    900,
    -1.73,
    null,
    M.sanitizeSettings({ showGroundPlane: true, groundColorMode: 'cam360' }),
    true,
  );
  assert.strictEqual(conesDrawn, 2, 'Must draw FOV cones for both active cam_front_left and inspected cam_back_left');
  assert.ok(calls.some((c) => c[0] === 'setLineDash' && Array.isArray(c[1]) && c[1][0] === 9), 'Inspected camera uses highlighted [9, 5] dash');
  assert.ok(calls.some((c) => c[0] === 'fillText' && c[1].includes('B-LEFT FOV')), 'Inspected camera renders B-LEFT FOV pill');
  assert.ok(calls.some((c) => c[0] === 'fillText' && c[1].includes('F-LEFT FOV')), 'Primary overlapping camera renders F-LEFT FOV pill');
});

runTest('host_painted_2d_keeps_hit_test_rings_and_loads_host_calib', async () => {
  // 1) Host calib format (cvat.edufun.ai /cuboid-calib/<frame>.json): lidar_to_cam + per-camera width/height
  const hostCalibJson = {
    frame: 'G02-M3-A-000001',
    lidar_to_ego: [[1, 0, 0, 0.9], [0, 1, 0, 0], [0, 0, 1, 1.8], [0, 0, 0, 1]],
    cameras: {
      CAM_FRONT: {
        image: 'CAM_FRONT',
        width: 1600,
        height: 900,
        K: [[1266.4, 0, 816.3], [0, 1266.4, 491.5], [0, 0, 1]],
        lidar_to_cam: [[0, -1, 0, 0], [0, 0, -1, 0], [1, 0, 0, 0], [0, 0, 0, 1]],
      },
      CAM_BACK: {
        width: 1280,
        height: 720,
        K: [[800, 0, 640], [0, 800, 360], [0, 0, 1]],
        lidar_to_cam: [[0, 1, 0, 0], [0, 0, -1, 0], [-1, 0, 0, 0], [0, 0, 0, 1]],
      },
    },
  };
  const parsed = M.parseRawCalibJson(hostCalibJson);
  assert.ok(parsed && parsed.defaultCameras, 'lidar_to_cam calib must parse');
  const cf = parsed.defaultCameras.cam_front;
  assert.ok(cf, 'cam_front parsed');
  assert.deepEqual(cf.size, [1600, 900], 'width/height used as image size');
  assert.deepEqual(parsed.defaultCameras.cam_back.size, [1280, 720]);
  assert.deepEqual(cf.T[2], [1, 0, 0, 0], 'lidar_to_cam is used directly as T (lidar -> cam)');

  // 2) Host-painted mode: no cuboid strokes/labels, but hit boxes still returned; hover ring only for hovered box
  const calls = [];
  const ctx = {
    save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {}, fill() {}, setLineDash() {},
    stroke() { calls.push(['stroke']); },
    strokeRect(...a) { calls.push(['strokeRect', ...a]); },
    fillRect() {},
    fillText(...a) { calls.push(['fillText', ...a]); },
    measureText: (t) => ({ width: String(t).length * 7 }),
  };
  const cuboids = [
    { clientID: 7, label: 'Car', color: '#3b82f6', points: [15, 0, -0.8, 0, 0, 0, 4.4, 1.85, 1.5], isActive: true, isLive: false },
    { clientID: 8, label: 'Car', color: '#3b82f6', points: [25, 4, -0.8, 0, 0, 0, 4.4, 1.85, 1.5], isActive: false, isLive: false },
  ];
  const hits = M.drawProjectedCuboidsOnCanvas(ctx, 1600, 900, cf, cuboids, '3d+2d', false, { hostOverlay: true, hoveredClientID: null });
  assert.deepEqual(hits.map((h) => h.clientID).sort(), [7, 8], 'Hit boxes kept for click/double-click on host-painted image');
  assert.strictEqual(calls.length, 0, `Host-painted mode must not repaint cuboids: ${JSON.stringify(calls)}`);
  const hits2 = M.drawProjectedCuboidsOnCanvas(ctx, 1600, 900, cf, cuboids, '3d+2d', false, { hostOverlay: true, hoveredClientID: 8 });
  assert.strictEqual(hits2.length, 2);
  assert.strictEqual(calls.filter((c) => c[0] === 'strokeRect').length, 1, 'Only the hovered box gets a cyan ring');
  assert.strictEqual(calls.filter((c) => c[0] === 'fillText').length, 0);
  const h7 = hits.find((h) => h.clientID === 7);
  const fakeCanvas = { width: 1600, height: 900, getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 225 }) };
  const cx = ((h7.bbox[0] + h7.bbox[2]) / 2) / 4;
  const cy = ((h7.bbox[1] + h7.bbox[3]) / 2) / 4;
  assert.strictEqual(M.hitTestProjectedBoxes(fakeCanvas, cx, cy, hits), 7, 'Click on host-painted box resolves to its cuboid');

  // 3) Projection module fetches the host calib (prefers the URL the host page already loaded) once per frame
  const fetched = [];
  const rafQ = [];
  const frame = 'week3-cuboid3d/G02/pointcloud/G02-M3-A-000001.pcd';
  const hostUrl = 'https://cvat.example.test/cuboid-calib/week3-cuboid3d/G02/pointcloud/G02-M3-A-000001.json';
  const sb = {
    window: null,
    localStorage: { getItem: () => '3d+2d', setItem: () => {} },
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: (cb) => { rafQ.push(cb); return rafQ.length; },
    performance: { getEntriesByType: () => [{ name: 'https://cvat.example.test/api/jobs/1/data/meta' }, { name: hostUrl }] },
    fetch: async (url) => {
      fetched.push(url);
      return { ok: true, json: async () => hostCalibJson };
    },
    document: {
      body: {},
      addEventListener: () => {},
      removeEventListener: () => {},
      createElement: () => ({}),
      querySelector: (sel) => (String(sel).includes('cvat-cuboid-projection-overlay') ? {} : null),
      querySelectorAll: () => [],
    },
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      CALIB_MEM_KEY: 'cvat3dpro_calib_store',
      CALIB_URL_DEFAULT: 'http://127.0.0.1:5055',
      SETTINGS_EVENT: 'cvat:3d-appearance-settings',
      isCvatOnlineHost: () => true,
      storageGet: async () => ({ cvat3dpro_calib_store: null }),
      storageSet: async () => true,
      fetchLocalHttp: async () => ({ ok: false, status: 0 }),
      get3DRuntime: () => ({ frameFilename: frame, relatedFiles: 6, canvasInstance: {} }),
      getSettings: () => M.sanitizeSettings({}),
      detectHostAppearanceFeatures: () => ({ hasSelectedOnly: false, hasDistance: false }),
      getHostSelectedOnlyChecked: () => false,
      getCuboidsWithLiveTransforms: () => cuboids,
    },
  };
  sb.window = sb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8'), sb);
  const P = sb.__CVAT3DPRO_PROJ2D__;
  P.startProjection2D({});
  for (let i = 0; i < 6; i++) {
    await Promise.resolve();
    while (rafQ.length) await rafQ.shift()();
  }
  assert.ok(fetched.length >= 1, 'Host calib fetched');
  assert.strictEqual(fetched[0], hostUrl, 'Prefers the calib URL the host page already fetched');
  const before = fetched.length;
  P.renderAllNow();
  P.renderAllNow();
  await Promise.resolve();
  assert.strictEqual(fetched.length, before, 'Host calib cached per frame (no refetch)');
  assert.strictEqual(typeof P.isUsingHostCalib, 'function');
});

runTest('camera_zone_borders_split_midway_between_facing_fov_edges', async () => {
  // nuScenes-like back half: wide 89° CAM_BACK between two 65° side cameras
  const mk = (az, fov) => M.buildAuto360CameraCalib(1600, 900, az, fov, 0, {});
  const cams = { cam_back_left: mk(-160, 65), cam_back: mk(-90, 89), cam_back_right: mk(-20, 65), cam_front: mk(90, 65) };
  const zones = M.buildCameraGroundZones(cams, null, [], cams);
  const deg = (r) => (r * 180) / Math.PI;
  const zb = zones.byCamKey.cam_back;
  const zbl = zones.byCamKey.cam_back_left;
  assert.ok(Math.abs(deg(zb.halfFovRad) * 2 - 89) < 2.5, `back fov ~89, got ${deg(zb.halfFovRad) * 2}`);
  // Facing edges: back-left CCW edge = -160 + 32.5 = -127.5 ; back CW edge = -90 - 44.5 = -134.5 -> border ~ -131
  const expected = -160 + deg(zbl.halfFovLeftRad) + ((-90 - deg(zb.halfFovRightRad)) - (-160 + deg(zbl.halfFovLeftRad))) / 2;
  const border = zones.boundaryAnglesRad.map(deg).find((a) => a < -100 && a > -160);
  assert.ok(border !== undefined && Math.abs(border - expected) < 0.5, `border ${border} should be ~${expected} (not the -125 azimuth bisector)`);

  // Every point inside CAM_BACK's real FOV edge (but outside the old bisector) now classifies as cam_back
  const probe = (angDeg) => M.classifyPointCameraZone(Math.cos((angDeg * Math.PI) / 180) * 20, Math.sin((angDeg * Math.PI) / 180) * 20, zones);
  assert.strictEqual(probe(-129).sector.camKey, 'cam_back', '-129° lies inside the 89° back FOV -> back zone');
  assert.strictEqual(probe(-133).sector.camKey, 'cam_back_left');
  assert.strictEqual(probe(-90).sector.camKey, 'cam_back');
  assert.strictEqual(probe(-160).sector.camKey, 'cam_back_left');
  assert.ok(probe(-90).inFov && !probe(-140).inFov || probe(-140).sector.camKey === 'cam_back_left');
  const near = probe(expected + 0.2);
  assert.ok(near.distToBoundaryM < 0.2, `distToBoundary near border must be tiny, got ${near.distToBoundaryM}`);

  // Shader & HUD use the same rule: left/right half-FOV uniforms, score = angle - side half-FOV, rays follow zone az
  const fxSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'point_cloud_fx.js'), 'utf8');
  assert.ok(fxSrc.includes('float zScore = zAng - zHalf;') && fxSrc.includes('geomArr[base + 3] = Number.isFinite(s.halfFovRightRad)'));
  const hudSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'overlay3d_hud.js'), 'utf8');
  assert.ok(hudSrc.includes('const fovAzRad = Number.isFinite(s.azRad) ? s.azRad : s.projAzRad;'), 'FOV rays turn with ◀/▶ zone yaw');
});

runTest('per_camera_yaw_nudge_rotates_exact_calib_about_optical_center', async () => {
  // Camera at c=(1,2,1.5) looking along world +X (cam z = world x, cam x = -world y, cam y = -world z)
  const c = [1, 2, 1.5];
  const R = [[0, -1, 0], [0, 0, -1], [1, 0, 0]];
  const t = R.map((row) => -(row[0] * c[0] + row[1] * c[1] + row[2] * c[2]));
  const cal = {
    T: [[...R[0], t[0]], [...R[1], t[1]], [...R[2], t[2]], [0, 0, 0, 1]],
    K: [[1000, 0, 800], [0, 1000, 450], [0, 0, 1]],
    D: [0, 0, 0, 0, 0],
    size: [1600, 900],
    r2max: null,
  };
  const toCam = (T, p) => [0, 1, 2].map((r) => T[r][0] * p[0] + T[r][1] * p[1] + T[r][2] * p[2] + T[r][3]);
  const ahead = toCam(cal.T, [c[0] + 10, c[1], c[2]]);
  assert.ok(Math.abs(ahead[0]) < 1e-9 && Math.abs(ahead[2] - 10) < 1e-9, 'baseline looks +X');

  const rot = M.rotateCamCalibYaw(cal, 90);
  assert.notStrictEqual(rot, cal);
  assert.deepEqual(rot.K, cal.K);
  const left = toCam(rot.T, [c[0], c[1] + 10, c[2]]);
  assert.ok(Math.abs(left[0]) < 1e-9 && Math.abs(left[1]) < 1e-9 && Math.abs(left[2] - 10) < 1e-9, `+90° turns camera to +Y: ${left}`);
  const center = toCam(rot.T, c);
  assert.ok(center.every((v) => Math.abs(v) < 1e-9), 'Optical center stays fixed');
  assert.strictEqual(M.rotateCamCalibYaw(cal, 0), cal, '0° keeps calib untouched');

  // Header controls expose ◀/▶ (+ numeric input) on real calib too via `can-nudge`, and CSS shows them
  const css = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_styles.css'), 'utf8');
  assert.ok(css.includes('.cvat3dpro-proj-controls.can-nudge .cvat3dpro-proj-nudge'));
  assert.ok(css.includes('.cvat3dpro-proj-controls.can-nudge .cvat3dpro-proj-yaw-input'));
  const src = fs.readFileSync(path.join(EXT_DIR, 'page', 'projection2d_overlay.js'), 'utf8');
  assert.ok(/calibSource === 'auto360' \|\| calibSource === 'exact'/.test(src), 'can-nudge enabled for exact calib');
  assert.ok(/M\.rotateCamCalibYaw\(exact, perCamYaw\)/.test(src), 'exact calib honours per-camera yaw for ground zones');
});
