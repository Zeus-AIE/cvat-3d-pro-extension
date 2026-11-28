const DEFAULT_CALIB_URL = 'http://127.0.0.1:5055';

const optEnabled = document.getElementById('optEnabled');
const optDedupHost = document.getElementById('optDedupHost');
const optForceLocal = document.getElementById('optForceLocal');
const urlCalib = document.getElementById('urlCalib');
const stCalib = document.getElementById('stCalib');
const calibCacheBadge = document.getElementById('calibCacheBadge');
const btnPing = document.getElementById('btnPing');
const btnSave = document.getElementById('btnSave');
const saveMsg = document.getElementById('saveMsg');

const optWorklogEnabled = document.getElementById('optWorklogEnabled');
const selWorklogLimit = document.getElementById('selWorklogLimit');
const optWorklogServerSync = document.getElementById('optWorklogServerSync');
const logBadge = document.getElementById('logBadge');
const logSummarySessions = document.getElementById('logSummarySessions');
const logSummaryTime = document.getElementById('logSummaryTime');
const logSummaryEvents = document.getElementById('logSummaryEvents');
const logSummaryBoxes = document.getElementById('logSummaryBoxes');
const btnExportJson = document.getElementById('btnExportJson');
const btnExportEventsCsv = document.getElementById('btnExportEventsCsv');
const btnExportSessionsCsv = document.getElementById('btnExportSessionsCsv');
const btnExportFramesCsv = document.getElementById('btnExportFramesCsv');
const btnClearLogs = document.getElementById('btnClearLogs');

const LOG_UTILS = window.__CVAT3DPRO_LOG_UTILS__;
let cachedWorklogStore = LOG_UTILS ? LOG_UTILS.sanitizeWorklogStore(null) : null;

function renderWorklogSummary(rawStore) {
  if (!LOG_UTILS) return;
  cachedWorklogStore = LOG_UTILS.sanitizeWorklogStore(rawStore);
  const ov = LOG_UTILS.computeWorklogOverview(cachedWorklogStore);
  const enabled = cachedWorklogStore.config.enabled !== false;
  if (optWorklogEnabled) optWorklogEnabled.checked = enabled;
  if (selWorklogLimit) {
    const validVals = ['10000', '50000', '200000', '500000'];
    const curVal = String(cachedWorklogStore.config.maxEvents || 50000);
    selWorklogLimit.value = validVals.includes(curVal) ? curVal : '50000';
  }
  if (optWorklogServerSync) {
    optWorklogServerSync.checked = Boolean(cachedWorklogStore.config.localServerSync);
  }
  if (logBadge) {
    logBadge.className = `badge ${enabled ? 'badge-ok' : 'badge-off'}`;
    logBadge.textContent = enabled ? 'Đang bật' : 'Đã tắt';
  }
  if (logSummarySessions) logSummarySessions.textContent = String(ov.totalSessions);
  if (logSummaryTime) logSummaryTime.textContent = LOG_UTILS.formatDurationHms(ov.totalActiveMs);
  if (logSummaryEvents) logSummaryEvents.textContent = String(ov.totalEvents);
  if (logSummaryBoxes) {
    logSummaryBoxes.textContent = `+${ov.totalBoxesCreated} / ✎${ov.totalBoxesModified} / ✕${ov.totalBoxesDeleted}`;
  }
}

async function pingCalib() {
  stCalib.className = 'badge badge-wait';
  stCalib.textContent = '...';
  const url = urlCalib.value.trim() || DEFAULT_CALIB_URL;
  const res = await chrome.runtime.sendMessage({ type: 'CVAT3DPRO_PING_CALIB', url });
  const h = res && res.health;
  if (!h || !h.online) {
    stCalib.className = 'badge badge-off';
    stCalib.textContent = 'Chưa bật';
    stCalib.title = (h && h.error) || 'Calib Server chưa chạy';
    return;
  }
  stCalib.className = 'badge badge-ok';
  stCalib.textContent = h.data && h.data.data_dir_exists ? 'Sẵn sàng' : 'Online';
  stCalib.title = JSON.stringify(h.data || {});
}

async function init() {
  const worklogKey = LOG_UTILS ? LOG_UTILS.WORKLOG_STORAGE_KEY : 'cvat3dpro_worklog_v1';
  const data = await chrome.storage.local.get([
    'cvat3dpro_enabled',
    'cvat3dpro_dedup_host',
    'cvat3dpro_force_local',
    'cvat3dpro_calib_url',
    'cvat3dpro_calib_store',
    worklogKey,
  ]);
  optEnabled.checked = data.cvat3dpro_enabled !== false;
  optDedupHost.checked = data.cvat3dpro_dedup_host !== false;
  optForceLocal.checked = Boolean(data.cvat3dpro_force_local);
  urlCalib.value = data.cvat3dpro_calib_url || DEFAULT_CALIB_URL;

  const store = data.cvat3dpro_calib_store || {};
  const seqCount = store.bySeq ? Object.keys(store.bySeq).length : 0;
  const hasDef = Boolean(store.defaultCameras && Object.keys(store.defaultCameras).length);
  if (seqCount > 0 || hasDef) {
    calibCacheBadge.textContent = seqCount > 0 ? `đã nạp ${seqCount} sequence` : 'đã nạp 1 calib.json';
  }
  renderWorklogSummary(data[worklogKey]);
  pingCalib();
}

optEnabled.addEventListener('change', async () => {
  await chrome.storage.local.set({ cvat3dpro_enabled: optEnabled.checked });
});

optDedupHost.addEventListener('change', async () => {
  await chrome.storage.local.set({ cvat3dpro_dedup_host: optDedupHost.checked });
});

optForceLocal.addEventListener('change', async () => {
  await chrome.storage.local.set({ cvat3dpro_force_local: optForceLocal.checked });
});

btnSave.addEventListener('click', async () => {
  const url = urlCalib.value.trim() || DEFAULT_CALIB_URL;
  await chrome.storage.local.set({ cvat3dpro_calib_url: url });
  saveMsg.textContent = 'Đã lưu';
  setTimeout(() => { saveMsg.textContent = ''; }, 1600);
  pingCalib();
});

btnPing.addEventListener('click', pingCalib);

if (optWorklogEnabled && LOG_UTILS) {
  optWorklogEnabled.addEventListener('change', async () => {
    const key = LOG_UTILS.WORKLOG_STORAGE_KEY;
    const data = await chrome.storage.local.get([key]);
    const clean = LOG_UTILS.sanitizeWorklogStore(data[key]);
    clean.config.enabled = optWorklogEnabled.checked;
    await chrome.storage.local.set({ [key]: clean });
    renderWorklogSummary(clean);
  });
}

if (selWorklogLimit && LOG_UTILS) {
  selWorklogLimit.addEventListener('change', async () => {
    const key = LOG_UTILS.WORKLOG_STORAGE_KEY;
    const data = await chrome.storage.local.get([key]);
    const clean = LOG_UTILS.sanitizeWorklogStore(data[key]);
    const evMax = Number(selWorklogLimit.value) || 50000;
    const sessMap = { 10000: 500, 50000: 2000, 200000: 5000, 500000: 10000 };
    clean.config.maxEvents = evMax;
    clean.config.maxSessions = sessMap[evMax] || 2000;
    await chrome.storage.local.set({ [key]: clean });
    renderWorklogSummary(clean);
  });
}

if (optWorklogServerSync && LOG_UTILS) {
  optWorklogServerSync.addEventListener('change', async () => {
    const key = LOG_UTILS.WORKLOG_STORAGE_KEY;
    const data = await chrome.storage.local.get([key]);
    const clean = LOG_UTILS.sanitizeWorklogStore(data[key]);
    clean.config.localServerSync = optWorklogServerSync.checked;
    await chrome.storage.local.set({ [key]: clean });
    renderWorklogSummary(clean);
  });
}

if (btnExportJson && LOG_UTILS) {
  btnExportJson.addEventListener('click', async () => {
    const key = LOG_UTILS.WORKLOG_STORAGE_KEY;
    const data = await chrome.storage.local.get([key]);
    const txt = LOG_UTILS.buildFullJsonExport(data[key]);
    LOG_UTILS.triggerFileDownload(`cvat3dpro-worklog-${LOG_UTILS.makeExportStamp()}.json`, txt, 'application/json;charset=utf-8');
  });
}

if (btnExportEventsCsv && LOG_UTILS) {
  btnExportEventsCsv.addEventListener('click', async () => {
    const key = LOG_UTILS.WORKLOG_STORAGE_KEY;
    const data = await chrome.storage.local.get([key]);
    const csv = LOG_UTILS.buildEventsCsv(data[key]);
    LOG_UTILS.triggerFileDownload(`cvat3dpro-events-${LOG_UTILS.makeExportStamp()}.csv`, csv, 'text/csv;charset=utf-8');
  });
}

if (btnExportSessionsCsv && LOG_UTILS) {
  btnExportSessionsCsv.addEventListener('click', async () => {
    const key = LOG_UTILS.WORKLOG_STORAGE_KEY;
    const data = await chrome.storage.local.get([key]);
    const csv = LOG_UTILS.buildSessionsCsv(data[key]);
    LOG_UTILS.triggerFileDownload(`cvat3dpro-sessions-${LOG_UTILS.makeExportStamp()}.csv`, csv, 'text/csv;charset=utf-8');
  });
}

if (btnExportFramesCsv && LOG_UTILS) {
  btnExportFramesCsv.addEventListener('click', async () => {
    const key = LOG_UTILS.WORKLOG_STORAGE_KEY;
    const data = await chrome.storage.local.get([key]);
    const csv = LOG_UTILS.buildFramesCsv(data[key]);
    LOG_UTILS.triggerFileDownload(`cvat3dpro-frames-${LOG_UTILS.makeExportStamp()}.csv`, csv, 'text/csv;charset=utf-8');
  });
}

// Two-step inline confirm (no blocking window.confirm): first click arms the button for 4s, second click deletes.
let clearArmTimer = null;
function armClearButton() {
  btnClearLogs.dataset.armed = '1';
  btnClearLogs.textContent = 'Bấm lần nữa để xóa';
  if (clearArmTimer) clearTimeout(clearArmTimer);
  clearArmTimer = setTimeout(() => {
    delete btnClearLogs.dataset.armed;
    btnClearLogs.textContent = 'Xóa';
  }, 4000);
}

if (btnClearLogs && LOG_UTILS) {
  btnClearLogs.addEventListener('click', async () => {
    if (btnClearLogs.dataset.armed !== '1') {
      armClearButton();
      return;
    }
    if (clearArmTimer) clearTimeout(clearArmTimer);
    delete btnClearLogs.dataset.armed;
    btnClearLogs.textContent = 'Xóa';
    const key = LOG_UTILS.WORKLOG_STORAGE_KEY;
    const data = await chrome.storage.local.get([key]);
    const clean = LOG_UTILS.sanitizeWorklogStore(data[key]);
    clean.sessions = [];
    clean.events = [];
    await chrome.storage.local.set({ [key]: clean });
    renderWorklogSummary(clean);
  });
}

// ---- Current tab status + user-added CVAT domains (only run on sites the user enables) ----
const tabBadge = document.getElementById('tabBadge');
const tabStatus = document.getElementById('tabStatus');
const tabHost = document.getElementById('tabHost');
const btnAddDomain = document.getElementById('btnAddDomain');
const domainList = document.getElementById('domainList');
const DOMAINS_KEY = 'cvat3dpro_domains';
let currentTabOrigin = '';

function originPattern(origin) {
  return `${origin}/*`;
}

function scriptIdsFor(origin) {
  const slug = origin.replace(/[^a-z0-9]+/gi, '_').toLowerCase();
  return { iso: `cvat3dpro_iso_${slug}`, main: `cvat3dpro_main_${slug}` };
}

function builtinMatches() {
  const cs = (chrome.runtime.getManifest().content_scripts || [])[0];
  return (cs && cs.matches) || [];
}

function isBuiltinOrigin(origin) {
  try {
    const u = new URL(origin);
    const host = u.hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === 'cvat.ai' || host.endsWith('.cvat.ai')
      || builtinMatches().some((m) => m.startsWith(`${u.protocol}//${host}/`));
  } catch {
    return false;
  }
}

async function registerDomainScripts(origin) {
  const manifest = chrome.runtime.getManifest();
  const [isoCs, mainCs] = manifest.content_scripts || [];
  const ids = scriptIdsFor(origin);
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [ids.iso, ids.main] });
  if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: existing.map((s) => s.id) });
  await chrome.scripting.registerContentScripts([
    { id: ids.iso, matches: [originPattern(origin)], js: isoCs.js, runAt: 'document_idle', world: 'ISOLATED', persistAcrossSessions: true },
    { id: ids.main, matches: [originPattern(origin)], js: mainCs.js, css: mainCs.css, runAt: 'document_idle', world: 'MAIN', persistAcrossSessions: true },
  ]);
}

async function getDomains() {
  const data = await chrome.storage.local.get([DOMAINS_KEY]);
  return Array.isArray(data[DOMAINS_KEY]) ? data[DOMAINS_KEY] : [];
}

async function renderDomainList() {
  const domains = await getDomains();
  domainList.textContent = '';
  domains.forEach((origin) => {
    const chip = document.createElement('span');
    chip.className = 'domain-chip';
    chip.textContent = origin.replace(/^https?:\/\//, '');
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.title = `Ngừng chạy trên ${origin}`;
    rm.textContent = '×';
    rm.addEventListener('click', async () => {
      const ids = scriptIdsFor(origin);
      try { await chrome.scripting.unregisterContentScripts({ ids: [ids.iso, ids.main] }); } catch { /* not registered */ }
      try { await chrome.permissions.remove({ origins: [originPattern(origin)] }); } catch { /* ignore */ }
      const next = (await getDomains()).filter((d) => d !== origin);
      await chrome.storage.local.set({ [DOMAINS_KEY]: next });
      renderDomainList();
      refreshTabStatus();
    });
    chip.appendChild(rm);
    domainList.appendChild(chip);
  });
}

function setTabBadge(cls, text) {
  tabBadge.className = `badge ${cls}`;
  tabBadge.textContent = text;
}

function describeCalib(st) {
  if (st.calibSource === 'exact') return st.usingHostCalib ? 'Calib host' : 'Calib chuẩn';
  if (st.calibSource === 'auto360') return 'Auto 360°';
  if (st.calibSource === 'host') return 'Host 2D';
  return 'Chưa chiếu 2D';
}

async function refreshTabStatus() {
  let tab = null;
  try {
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  } catch {
    tab = null;
  }
  const url = tab && tab.url ? tab.url : '';
  let origin = '';
  try {
    const u = new URL(url);
    if (u.protocol === 'http:' || u.protocol === 'https:') origin = u.origin;
  } catch {
    origin = '';
  }
  currentTabOrigin = origin;
  tabHost.textContent = origin ? origin.replace(/^https?:\/\//, '') : '';
  if (!origin) {
    setTabBadge('badge-off', 'N/A');
    tabStatus.textContent = 'Tab này không phải trang web.';
    btnAddDomain.hidden = true;
    return;
  }

  const domains = await getDomains();
  const enabledHere = isBuiltinOrigin(origin) || domains.includes(origin);
  btnAddDomain.hidden = enabledHere;

  let st = null;
  try {
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: 'MAIN',
      func: () => {
        const P = window.__CVAT3DPRO_PROJ2D__;
        const L = window.__CVAT3DPRO_LOGGER__;
        const mods = Object.keys(window).filter((k) => /^__CVAT3DPRO_[A-Z0-9_]+__$/.test(k));
        let snap = null;
        try { snap = L && L.getLiveSnapshot ? L.getLiveSnapshot() : null; } catch { snap = null; }
        return {
          installed: Boolean(window.__cvat3dproMainInstalled),
          modules: mods.length,
          active: Boolean(document.querySelector('.cvat3dpro-dock, .cvat3dpro-panel')),
          calibSource: P && P.getCalibSource ? P.getCalibSource() : 'none',
          usingHostCalib: Boolean(P && P.isUsingHostCalib && P.isUsingHostCalib()),
          projMode: P && P.getProjMode ? P.getProjMode() : '',
          jobId: snap && snap.currentSession ? snap.currentSession.jobId : null,
          logState: snap ? snap.state : '',
        };
      },
    });
    st = res && res.result;
  } catch {
    st = null;
  }

  if (!st || !st.installed) {
    setTabBadge('badge-off', enabledHere ? 'Chưa nạp' : 'Tắt');
    tabStatus.textContent = enabledHere
      ? 'Extension chưa chạy trên tab này — tải lại trang (F5).'
      : 'Trang này chưa được bật. Bấm “+ Bật trên trang này” nếu đây là CVAT của bạn.';
    return;
  }
  if (!st.active) {
    setTabBadge('badge-wait', 'Chờ job 3D');
    tabStatus.textContent = `Đã nạp ${st.modules} module · mở một job 3D Point Cloud để kích hoạt.`;
    return;
  }
  setTabBadge('badge-ok', 'Đang chạy');
  const job = st.jobId ? `Job #${st.jobId}` : 'Job 3D';
  const log = st.logState === 'active' ? 'đang ghi log' : (st.logState || 'log tắt');
  tabStatus.textContent = `${job} · ${st.modules} module · 2D: ${describeCalib(st)} (${String(st.projMode || '').toUpperCase() || 'OFF'}) · ${log}`;
}

if (btnAddDomain) {
  btnAddDomain.addEventListener('click', async () => {
    const o = currentTabOrigin;
    if (!o) return;
    // Must be called directly from the click (user gesture) for Chrome to show the permission prompt
    const granted = await chrome.permissions.request({ origins: [originPattern(o)] });
    if (!granted) {
      tabStatus.textContent = 'Bạn chưa cấp quyền cho trang này.';
      return;
    }
    await registerDomainScripts(o);
    const domains = await getDomains();
    if (!domains.includes(o)) domains.push(o);
    await chrome.storage.local.set({ [DOMAINS_KEY]: domains });
    tabStatus.textContent = 'Đã bật. Tải lại trang (F5) để extension chạy.';
    btnAddDomain.hidden = true;
    renderDomainList();
  });
}

init();
renderDomainList();
refreshTabStatus();
