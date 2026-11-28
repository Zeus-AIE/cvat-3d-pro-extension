/* eslint-disable no-unused-vars */
import { assert, fs, path, execFileSync, require, vm, EXT_DIR, M, runTest } from '../_harness.mjs';

// Minimal cvat-core-like track: keyframes on 26 & 30; frames before 26 report `outside` with the first pose.
function makeTrackJob() {
  const keyframes = new Map([
    [26, { points: [10, 2, -0.9, 0, 0, 0.3, 4.5, 1.9, 1.6], outside: false }],
    [30, { points: [12, 2, -0.9, 0, 0, 0.3, 4.5, 1.9, 1.6], outside: false }],
  ]);
  const saves = [];
  const history = [];
  const mkState = (frame) => {
    const frames = [...keyframes.keys()].sort((a, b) => a - b);
    const first = frames[0];
    const last = frames[frames.length - 1];
    const leftKf = [...frames].reverse().find((f) => f <= frame);
    const src = keyframes.get(leftKf !== undefined ? leftKf : first);
    const st = {
      clientID: 7,
      objectType: 'track',
      shapeType: 'cuboid',
      label: { name: 'Car' },
      lock: false,
      points: [...src.points],
      outside: leftKf === undefined ? true : (keyframes.get(leftKf).outside && frame !== leftKf ? true : keyframes.get(leftKf).outside),
      keyframe: keyframes.has(frame),
      keyframes: { first, last, prev: null, next: null },
      async save() {
        saves.push({ frame, outside: this.outside, keyframe: this.keyframe, points: [...this.points] });
        keyframes.set(frame, { points: [...this.points], outside: this.outside });
        history.push(`edit@${frame}`);
        return this;
      },
    };
    return st;
  };
  const job = {
    dimension: '3d',
    annotations: {
      async get(frame, allTracks) {
        const st = mkState(frame);
        if (!allTracks && st.outside) return [];
        return [st];
      },
    },
    actions: { async get() { return { undo: [...history], redo: [] }; } },
  };
  return { job, keyframes, saves, history };
}

function makeStore(job, frameRef) {
  const dispatched = [];
  return {
    dispatched,
    getState: () => ({
      annotation: {
        job: { instance: job },
        player: { frame: { number: frameRef.frame, filename: 'f.pcd' } },
        annotations: { states: [], activatedStateID: frameRef.active },
        canvas: { instance: {} },
      },
    }),
    dispatch: (a) => dispatched.push(a),
  };
}

function loadBridge() {
  const sb = {
    window: null,
    localStorage: { getItem: () => null, setItem: () => {} },
    location: { hostname: 'cvat.edufun.ai', pathname: '/tasks/1/jobs/1', origin: 'https://cvat.edufun.ai' },
    document: { title: 'CVAT', querySelector: () => null },
    addEventListener: () => {},
    postMessage: () => {},
    __CVAT3DPRO_MATH__: M,
  };
  sb.window = sb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'cvat_bridge.js'), 'utf8'), sb);
  return sb.__CVAT3DPRO_BRIDGE__;
}

runTest('extend_track_back_to_earlier_frame_keeps_id_and_pose', async () => {
  const B = loadBridge();
  const { job, keyframes, saves } = makeTrackJob();
  const frameRef = { frame: 24, active: null };
  const store = makeStore(job, frameRef);

  const cands = await B.listOutsideTracksAtFrame(store, 24);
  assert.deepEqual(cands.map((c) => [c.clientID, c.first]), [[7, 26]], 'track starting at 26 is a candidate at frame 24');

  const res = await B.extendTrackToFrame(store, 7, 24);
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.direction, 'back');
  assert.strictEqual(res.fromFrame, 26);
  assert.strictEqual(saves.length, 1, 'exactly one ObjectState.save() (one Undo step)');
  assert.deepEqual(saves[0], { frame: 24, outside: false, keyframe: true, points: [10, 2, -0.9, 0, 0, 0.3, 4.5, 1.9, 1.6] });
  assert.ok(keyframes.has(24) && keyframes.get(24).outside === false, 'new visible keyframe at 24 with the first keyframe pose');
  assert.ok(store.dispatched.some((a) => a.type === 'FETCH_ANNOTATIONS_SUCCESS'), 'CVAT UI refreshed with history');

  // Second press on the same frame: nothing to do
  const again = await B.extendTrackToFrame(store, 7, 24);
  assert.strictEqual(again.ok, false);
  assert.strictEqual(again.reason, 'already_visible');
  assert.strictEqual(saves.length, 1);
});

runTest('extend_track_tool_shortcut_dock_and_dialog', async () => {
  const B = loadBridge();
  const { job, saves } = makeTrackJob();
  const frameRef = { frame: 26, active: 7 };
  const store = makeStore(job, frameRef);
  const toasts = [];
  const dialogs = [];
  const smartSb = {
    window: null,
    document: {
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
      removeEventListener: () => {},
      createElement: () => ({ style: {}, classList: { add() {}, remove() {}, toggle() {} }, appendChild() {}, setAttribute() {} }),
      body: { appendChild() {} },
    },
    localStorage: { getItem: () => null, setItem: () => {} },
    addEventListener: () => {},
    removeEventListener: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {},
    requestAnimationFrame: () => 1,
    CustomEvent: function CustomEvent(t, d) { this.type = t; this.detail = d && d.detail; },
    dispatchEvent: () => {},
    __CVAT3DPRO_MATH__: M,
    __CVAT3DPRO_BRIDGE__: {
      ...B,
      get3DRuntime: (s) => {
        const st = s.getState();
        return {
          job: { id: 1, taskId: 1, annotations: job.annotations, actions: job.actions },
          frameNumber: st.annotation.player.frame.number,
          states: frameRef.active !== null ? [{ clientID: 7, objectType: 'track', label: { name: 'Car' } }] : [],
          activatedStateID: frameRef.active,
        };
      },
      activateCuboid: () => {},
      showDialog: async (opts) => { dialogs.push(opts); return '7'; },
      getSettings: () => M.sanitizeSettings({}),
    },
  };
  smartSb.window = smartSb;
  vm.runInNewContext(fs.readFileSync(path.join(EXT_DIR, 'page', 'smart_tools.js'), 'utf8'), smartSb);
  const S = smartSb.__CVAT3DPRO_SMART__;
  S.startSmartTools(store);
  // Original bridge functions need the real store shape → route them through the real bridge with the job store
  smartSb.__CVAT3DPRO_BRIDGE__.listOutsideTracksAtFrame = (s, f) => B.listOutsideTracksAtFrame(store, f);
  smartSb.__CVAT3DPRO_BRIDGE__.extendTrackToFrame = (s, id, f) => B.extendTrackToFrame(store, id, f);

  // User selected track #7 at frame 26 (remembered), then went back to frame 24 where nothing is selected
  S.handleStoreChangeForAutoOrient(store);
  frameRef.frame = 24;
  frameRef.active = null;
  const res = await S.extendTrackHere();
  assert.ok(res && res.ok, 'remembered track #7 extended without asking');
  assert.strictEqual(dialogs.length, 0);
  assert.strictEqual(saves[0].frame, 24);

  // Shift+E always asks which track
  frameRef.frame = 22;
  const res2 = await S.extendTrackHere({ promptForId: true });
  assert.strictEqual(dialogs.length, 1);
  assert.ok(res2 && res2.ok && saves[1].frame === 22);

  // Wiring: dock button + E shortcut + popup / README docs
  const nudgeSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'keyboard_nudge.js'), 'utf8');
  const panelSrc = fs.readFileSync(path.join(EXT_DIR, 'page', 'ui_panel.js'), 'utf8');
  assert.ok(/event\.code === 'KeyE'[\s\S]{0,200}extendTrackHere/.test(nudgeSrc));
  assert.ok(panelSrc.includes("'↤ Nối'") && panelSrc.includes('extendTrackHere'));
  assert.ok(fs.readFileSync(path.join(EXT_DIR, 'popup.html'), 'utf8').includes('<code>E / Shift+E</code>'));
  assert.ok(fs.readFileSync(path.join(EXT_DIR, 'README.md'), 'utf8').includes('`E` / `Shift + E`'));
});
