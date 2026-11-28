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

if (btnClearLogs && LOG_UTILS) {
  btnClearLogs.addEventListener('click', async () => {
    if (!window.confirm('Xác nhận xóa toàn bộ nhật ký làm việc đã lưu?')) return;
    const key = LOG_UTILS.WORKLOG_STORAGE_KEY;
    const data = await chrome.storage.local.get([key]);
    const clean = LOG_UTILS.sanitizeWorklogStore(data[key]);
    clean.sessions = [];
    clean.events = [];
    await chrome.storage.local.set({ [key]: clean });
    renderWorklogSummary(clean);
  });
}

init();
