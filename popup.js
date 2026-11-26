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
  const data = await chrome.storage.local.get([
    'cvat3dpro_enabled',
    'cvat3dpro_dedup_host',
    'cvat3dpro_force_local',
    'cvat3dpro_calib_url',
    'cvat3dpro_calib_store',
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
init();
