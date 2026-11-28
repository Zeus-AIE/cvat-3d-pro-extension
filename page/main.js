/* Main Coordinator (MAIN world)
 * Activates CVAT 3D Pro modules strictly on CVAT 3D annotation jobs,
 * cleanly tears down on route changes or when disabled / local native UI detected.
 */
(() => {
  if (window.__cvat3dproMainInstalled) return;
  window.__cvat3dproMainInstalled = true;

  const B = window.__CVAT3DPRO_BRIDGE__;
  if (!B || !B.isCvatPage()) {
    return;
  }
  let extEnabled = true;
  let forceLocal = false;
  let activeJobKey = null;
  let storeUnsub = null;
  let observer = null;
  let lastStateSig = '';

  function teardownAll() {
    if (activeJobKey === null) return;
    const store = B.findReduxStore();
    if (window.__CVAT3DPRO_HUD__) window.__CVAT3DPRO_HUD__.stopOverlay3DHud();
    if (window.__CVAT3DPRO_GIZMO__) window.__CVAT3DPRO_GIZMO__.stopOrthoGizmo();
    if (window.__CVAT3DPRO_PROJ2D__) window.__CVAT3DPRO_PROJ2D__.stopProjection2D();
    if (window.__CVAT3DPRO_NUDGE__) window.__CVAT3DPRO_NUDGE__.stopKeyboardNudge();
    if (window.__CVAT3DPRO_SMART__) window.__CVAT3DPRO_SMART__.stopSmartTools();
    if (window.__CVAT3DPRO_UI__) window.__CVAT3DPRO_UI__.stopUIPanel();
    if (window.__CVAT3DPRO_LOGGER__) window.__CVAT3DPRO_LOGGER__.stopActivityLogger();
    if (window.__CVAT3DPRO_POINTFX__ && store) window.__CVAT3DPRO_POINTFX__.cleanupPointCloudFX(store);
    if (storeUnsub) {
      try { storeUnsub(); } catch { /* ignore */ }
      storeUnsub = null;
    }
    activeJobKey = null;
    lastStateSig = '';
  }

  function bootForJob(store, jobKey) {
    teardownAll();
    activeJobKey = jobKey;

    if (window.__CVAT3DPRO_LOGGER__) window.__CVAT3DPRO_LOGGER__.startActivityLogger(store);
    if (window.__CVAT3DPRO_SMART__) window.__CVAT3DPRO_SMART__.startSmartTools(store);
    if (window.__CVAT3DPRO_UI__) window.__CVAT3DPRO_UI__.startUIPanel(store);
    if (window.__CVAT3DPRO_HUD__) window.__CVAT3DPRO_HUD__.startOverlay3DHud(store);
    if (window.__CVAT3DPRO_GIZMO__) window.__CVAT3DPRO_GIZMO__.startOrthoGizmo(store);
    if (window.__CVAT3DPRO_PROJ2D__) window.__CVAT3DPRO_PROJ2D__.startProjection2D(store);
    if (window.__CVAT3DPRO_NUDGE__) window.__CVAT3DPRO_NUDGE__.startKeyboardNudge(store);

    storeUnsub = store.subscribe(() => {
      const rt = B.get3DRuntime(store);
      if (!rt) {
        teardownAll();
        return;
      }
      if (window.__CVAT3DPRO_LOGGER__ && typeof window.__CVAT3DPRO_LOGGER__.onStoreUpdate === 'function') {
        window.__CVAT3DPRO_LOGGER__.onStoreUpdate(store);
      }
      if (window.__CVAT3DPRO_SMART__ && typeof window.__CVAT3DPRO_SMART__.handleStoreChangeForAutoOrient === 'function') {
        window.__CVAT3DPRO_SMART__.handleStoreChangeForAutoOrient(store);
      }
      const reviewState = rt.state && rt.state.review;
      const reviewOpenCount = Array.isArray(reviewState && reviewState.issues)
        ? reviewState.issues.filter((i) => i && !i.resolved).length
        : 0;
      const reviewFrameOpenCount = Array.isArray(reviewState && reviewState.frameIssues)
        ? reviewState.frameIssues.filter((i) => i && !i.resolved).length
        : 0;
      const sig = `${rt.job.id}|${rt.frameNumber}|${rt.activatedStateID}|${rt.states.length}|${reviewOpenCount}:${reviewFrameOpenCount}`;
      const p2d = window.__CVAT3DPRO_PROJ2D__;
      if (p2d) {
        if (typeof p2d.syncIfDirty === 'function') p2d.syncIfDirty(store);
        else p2d.scheduleRenderAll();
      }
      if (sig !== lastStateSig) {
        lastStateSig = sig;
        if (window.__CVAT3DPRO_UI__) {
          window.__CVAT3DPRO_UI__.ensureMounted();
          if (typeof window.__CVAT3DPRO_UI__.syncDockQABadge === 'function') {
            window.__CVAT3DPRO_UI__.syncDockQABadge();
          }
        }
        if (window.__CVAT3DPRO_NUDGE__) window.__CVAT3DPRO_NUDGE__.injectFrontHeaderBadge();
      }
    });
  }

  function evaluateLifecycle() {
    if (!extEnabled) {
      teardownAll();
      return;
    }
    if (!forceLocal && B.hasNativeCustom3DUI()) {
      // Respect custom local CVAT build that already has native UI
      teardownAll();
      return;
    }
    const store = B.findReduxStore();
    const rt = B.get3DRuntime(store);
    if (!rt) {
      teardownAll();
      return;
    }

    const jobKey = `${rt.job.taskId || 0}:${rt.job.id}`;
    if (jobKey !== activeJobKey) {
      bootForJob(store, jobKey);
    } else {
      if (window.__CVAT3DPRO_UI__) window.__CVAT3DPRO_UI__.ensureMounted();
      if (window.__CVAT3DPRO_NUDGE__) window.__CVAT3DPRO_NUDGE__.injectFrontHeaderBadge();
      if (window.__CVAT3DPRO_PROJ2D__) {
        if (typeof window.__CVAT3DPRO_PROJ2D__.syncIfDirty === 'function') window.__CVAT3DPRO_PROJ2D__.syncIfDirty(store);
        else window.__CVAT3DPRO_PROJ2D__.scheduleRenderAll();
      }
    }
  }

  async function init() {
    const flags = await B.storageGet(['cvat3dpro_enabled', 'cvat3dpro_force_local', 'cvat3dpro_dedup_host']);
    extEnabled = flags.cvat3dpro_enabled !== false;
    forceLocal = Boolean(flags.cvat3dpro_force_local);
    if (typeof B.setDedupHostEnabled === 'function') {
      B.setDedupHostEnabled(flags.cvat3dpro_dedup_host !== false);
    }

    window.addEventListener('cvat3dpro:storage-changed', (ev) => {
      const d = (ev && ev.detail) || {};
      if ('cvat3dpro_enabled' in d) extEnabled = d.cvat3dpro_enabled !== false;
      if ('cvat3dpro_force_local' in d) forceLocal = Boolean(d.cvat3dpro_force_local);
      if ('cvat3dpro_dedup_host' in d && typeof B.setDedupHostEnabled === 'function') {
        B.setDedupHostEnabled(d.cvat3dpro_dedup_host !== false);
      }
      evaluateLifecycle();
    });

    let mutTimer = null;
    const isExtensionNode = (node) => Boolean(
      node &&
      node.nodeType === 1 &&
      node.closest &&
      node.closest('.cvat3dpro-sidebar-slot, .cvat3dpro-drawer, .cvat3dpro-dock, .cvat3dpro-dock-toast, .cvat3dpro-hud-canvas, .cvat3dpro-gizmo-layer, .cvat3dpro-proj2d-canvas, .cvat3dpro-fab'),
    );
    observer = new MutationObserver((mutations) => {
      const hasExternalMutation = mutations.some((m) => {
        if (isExtensionNode(m.target)) return false;
        for (const n of m.addedNodes) {
          if (!isExtensionNode(n)) return true;
        }
        for (const n of m.removedNodes) {
          if (!isExtensionNode(n)) return true;
        }
        return false;
      });
      if (!hasExternalMutation) return;
      if (mutTimer) clearTimeout(mutTimer);
      mutTimer = setTimeout(() => {
        mutTimer = null;
        evaluateLifecycle();
      }, 220);
    });
    observer.observe(document.body, { childList: true, subtree: true });

    // SPA route changes: CVAT navigates with history.pushState/replaceState (no popstate), so hook both.
    ['pushState', 'replaceState'].forEach((fn) => {
      const orig = window.history && window.history[fn];
      if (typeof orig !== 'function' || orig.__cvat3dproHooked) return;
      const hooked = function hookedHistoryFn(...args) {
        const ret = orig.apply(this, args);
        setTimeout(evaluateLifecycle, 0);
        return ret;
      };
      hooked.__cvat3dproHooked = true;
      window.history[fn] = hooked;
    });
    window.addEventListener('popstate', evaluateLifecycle);
    // Slow safety net only: DOM observer + store subscription + route hooks do the real work
    window.setInterval(evaluateLifecycle, 5000);
    evaluateLifecycle();
  }

  init();
})();
