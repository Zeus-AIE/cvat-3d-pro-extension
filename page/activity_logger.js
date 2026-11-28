/* Work Time & Action Telemetry Logger (Popup Utilities + MAIN world Tracker)
 * - Works standalone in popup.html (exposes window.__CVAT3DPRO_LOG_UTILS__)
 * - Works full-featured in CVAT MAIN world (exposes __CVAT3DPRO_LOG_UTILS__ + __CVAT3DPRO_LOGGER__)
 * - Tracks Active / Idle / Away / Paused durations, per-frame time & edits, store diffs, tool actions, and CSV/JSON exports
 */
(() => {
  const WORKLOG_STORAGE_KEY = 'cvat3dpro_worklog_v1';
  const WORKLOG_BACKUP_KEY = 'cvat3dpro_worklog_backup_v1';
  const DEFAULT_LOG_CONFIG = {
    enabled: true,
    idleThresholdSec: 60,
    maxEvents: 50000,
    maxSessions: 2000,
    localServerSync: false,
  };

  const ACTION_LABELS_VI = {
    session_start: 'Bắt đầu phiên',
    session_end: 'Kết thúc phiên',
    frame_change: 'Chuyển frame',
    cuboid_create: 'Tạo cuboid mới',
    cuboid_modify: 'Chỉnh sửa cuboid',
    cuboid_delete: 'Xóa cuboid',
    cuboid_attr_change: 'Đổi nhãn / thuộc tính',
    cuboid_select: 'Chọn cuboid',
    job_save: 'Lưu CVAT',
    undo: 'Hoàn tác (Undo)',
    redo: 'Làm lại (Redo)',
    tool_fit: 'Fit sát điểm (T)',
    tool_yaw_align: 'Căn góc Yaw (Y)',
    tool_l_corner: 'Khớp góc chữ L (A)',
    tool_snap_ground: 'Hạ sát mặt đất (B)',
    tool_flip_180: 'Lật hướng 180° (R)',
    tool_rotate_yaw: 'Xoay hướng ±90°',
    tool_apply_prior: 'Áp kích thước Prior (W)',
    tool_copy_dims: 'Copy kích thước (Alt+C)',
    tool_paste_dims: 'Dán kích thước (Alt+V)',
    tool_sync_track: 'Đồng bộ Track (S)',
    tool_qa_jump: 'Nhảy tới QA Issue (I)',
    tool_issue_resolve: 'Đóng CVAT Issue (Shift+I)',
    tool_qa_dismiss: 'Tắt lỗi QA thủ công (Shift+I)',
    tool_qa_restore: 'Khôi phục lỗi QA đã tắt',
    tool_delete_out_of_range: 'Xóa box ngoài tầm',
    tool_capture_yaw: 'Lấy góc hướng Guideline',
    tool_apply_spawn_yaw: 'Áp góc hướng Guideline',
    tool_auto_orient: 'Tự đặt hướng box mới',
    gizmo_drag: 'Kéo khóa trục X/Y/Z',
    nudge_key: 'Chỉnh phím vi sai',
    proj2d_select: 'Chọn box trên ảnh 2D',
    proj2d_focus: 'Focus box từ ảnh 2D',
    proj2d_mode: 'Đổi chế độ chiếu 2D',
    proj2d_auto_nudge: 'Xoay bù Auto 360°',
    proj2d_calib_import: 'Nạp file calib.json',
    toggle_ground_plane: 'Bật/tắt nền đất giả (Z)',
    idle_start: 'Bắt đầu nhàn rỗi',
    idle_end: 'Quay lại thao tác',
    tab_away: 'Rời tab CVAT',
    tab_return: 'Quay lại tab CVAT',
  };

  function clampInt(val, min, max, fallback) {
    const n = Math.round(Number(val));
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }

  function sanitizeConfig(raw) {
    const d = DEFAULT_LOG_CONFIG;
    if (!raw || typeof raw !== 'object') return { ...d };
    return {
      enabled: typeof raw.enabled === 'boolean' ? raw.enabled : d.enabled,
      idleThresholdSec: clampInt(raw.idleThresholdSec, 15, 1800, d.idleThresholdSec),
      maxEvents: clampInt(raw.maxEvents, 200, 500000, d.maxEvents),
      maxSessions: clampInt(raw.maxSessions, 20, 10000, d.maxSessions),
      localServerSync: typeof raw.localServerSync === 'boolean' ? raw.localServerSync : d.localServerSync,
    };
  }

  function sanitizePerFrameMap(rawMap) {
    const out = {};
    if (!rawMap || typeof rawMap !== 'object') return out;
    for (const [k, pf] of Object.entries(rawMap)) {
      if (!pf || typeof pf !== 'object') continue;
      const frameNum = Number.isInteger(Number(k)) ? Number(k) : (Number.isInteger(pf.frame) ? pf.frame : null);
      if (frameNum === null) continue;
      out[String(frameNum)] = {
        frame: frameNum,
        frameFilename: String(pf.frameFilename || ''),
        visits: Math.max(0, Number(pf.visits) || 0),
        activeMs: Math.max(0, Number(pf.activeMs) || 0),
        actions: Math.max(0, Number(pf.actions) || 0),
        creates: Math.max(0, Number(pf.creates) || 0),
        edits: Math.max(0, Number(pf.edits) || 0),
        deletes: Math.max(0, Number(pf.deletes) || 0),
        boxCountStart: Math.max(0, Number(pf.boxCountStart) || 0),
        boxCountEnd: Math.max(0, Number(pf.boxCountEnd) || 0),
      };
    }
    return out;
  }

  function sanitizeSession(raw) {
    if (!raw || typeof raw !== 'object' || !raw.id) return null;
    const actionCounts = {};
    if (raw.actionCounts && typeof raw.actionCounts === 'object') {
      for (const [ak, av] of Object.entries(raw.actionCounts)) {
        const cnt = Math.max(0, Number(av) || 0);
        if (ak && cnt > 0) actionCounts[String(ak)] = cnt;
      }
    }
    const perFrame = sanitizePerFrameMap(raw.perFrame);
    return {
      id: String(raw.id),
      host: String(raw.host || ''),
      hostMode: raw.hostMode === 'online' ? 'online' : 'local',
      annotator: String(raw.annotator || ''),
      taskId: Number(raw.taskId) || 0,
      jobId: Number(raw.jobId) || 0,
      startedAt: String(raw.startedAt || new Date().toISOString()),
      endedAt: String(raw.endedAt || raw.startedAt || new Date().toISOString()),
      startedAtMs: Number(raw.startedAtMs) || Date.now(),
      endedAtMs: Number(raw.endedAtMs) || Number(raw.startedAtMs) || Date.now(),
      activeMs: Math.max(0, Number(raw.activeMs) || 0),
      idleMs: Math.max(0, Number(raw.idleMs) || 0),
      awayMs: Math.max(0, Number(raw.awayMs) || 0),
      pausedMs: Math.max(0, Number(raw.pausedMs) || 0),
      wallMs: Math.max(0, Number(raw.wallMs) || 0),
      framesVisitedCount: Number.isFinite(Number(raw.framesVisitedCount))
        ? Math.max(0, Number(raw.framesVisitedCount))
        : Object.keys(perFrame).length,
      frameSwitches: Math.max(0, Number(raw.frameSwitches) || 0),
      boxesCreated: Math.max(0, Number(raw.boxesCreated) || 0),
      boxesModified: Math.max(0, Number(raw.boxesModified) || 0),
      boxesDeleted: Math.max(0, Number(raw.boxesDeleted) || 0),
      savesCount: Math.max(0, Number(raw.savesCount) || 0),
      qaJumps: Math.max(0, Number(raw.qaJumps) || 0),
      issuesResolved: Math.max(0, Number(raw.issuesResolved) || 0),
      undoCount: Math.max(0, Number(raw.undoCount) || 0),
      totalActions: Math.max(0, Number(raw.totalActions) || 0),
      actionCounts,
      perFrame,
    };
  }

  function sanitizeEvent(raw) {
    if (!raw || typeof raw !== 'object' || !raw.type) return null;
    return {
      id: String(raw.id || `${Number(raw.tsMs) || 0}_${raw.type}`),
      tsMs: Number(raw.tsMs) || 0,
      tsIso: String(raw.tsIso || new Date(Number(raw.tsMs) || Date.now()).toISOString()),
      sessionId: String(raw.sessionId || ''),
      host: String(raw.host || ''),
      hostMode: raw.hostMode === 'online' ? 'online' : 'local',
      annotator: String(raw.annotator || ''),
      taskId: Number(raw.taskId) || 0,
      jobId: Number(raw.jobId) || 0,
      frame: Number.isInteger(Number(raw.frame)) ? Number(raw.frame) : null,
      frameFilename: String(raw.frameFilename || ''),
      category: String(raw.category || 'action'),
      type: String(raw.type),
      clientID: raw.clientID !== undefined && raw.clientID !== null ? raw.clientID : null,
      label: String(raw.label || ''),
      durationMs: Number.isFinite(Number(raw.durationMs)) ? Math.max(0, Number(raw.durationMs)) : null,
      meta: raw.meta && typeof raw.meta === 'object' ? raw.meta : null,
    };
  }

  function sanitizeWorklogStore(raw) {
    const cfg = sanitizeConfig(raw && raw.config);
    const sessionMap = new Map();
    if (raw && Array.isArray(raw.sessions)) {
      for (const s of raw.sessions) {
        const clean = sanitizeSession(s);
        if (clean) sessionMap.set(clean.id, clean);
      }
    }
    let sessions = Array.from(sessionMap.values()).sort((a, b) => a.startedAtMs - b.startedAtMs);
    if (sessions.length > cfg.maxSessions) {
      sessions = sessions.slice(sessions.length - cfg.maxSessions);
    }

    const eventMap = new Map();
    if (raw && Array.isArray(raw.events)) {
      for (const e of raw.events) {
        const clean = sanitizeEvent(e);
        if (clean) eventMap.set(clean.id, clean);
      }
    }
    let events = Array.from(eventMap.values()).sort((a, b) => a.tsMs - b.tsMs);
    if (events.length > cfg.maxEvents) {
      events = events.slice(events.length - cfg.maxEvents);
    }

    return {
      version: 1,
      config: cfg,
      sessions,
      events,
    };
  }

  function formatDurationHms(ms) {
    const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    return [h, m, s].map((n) => String(n).padStart(2, '0')).join(':');
  }

  function formatDurationShort(ms) {
    const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    if (totalSec < 60) return `${totalSec}s`;
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    if (m < 60) return `${m}m ${String(s).padStart(2, '0')}s`;
    const h = Math.floor(m / 60);
    const remM = m % 60;
    return `${h}h ${String(remM).padStart(2, '0')}m`;
  }

  function escapeCsvCell(val) {
    if (val === null || val === undefined) return '';
    const str = String(val);
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  function mergeSessionsWithLive(storeData, liveSession = null) {
    const clean = sanitizeWorklogStore(storeData);
    const map = new Map(clean.sessions.map((s) => [s.id, s]));
    const liveClean = sanitizeSession(liveSession);
    if (liveClean) {
      map.set(liveClean.id, liveClean);
    }
    return Array.from(map.values()).sort((a, b) => a.startedAtMs - b.startedAtMs);
  }

  function computeWorklogOverview(storeData, liveSession = null) {
    const clean = sanitizeWorklogStore(storeData);
    const sessions = mergeSessionsWithLive(clean, liveSession);
    const actionBreakdown = {};
    const hostBreakdown = { online: 0, local: 0 };

    let totalActiveMs = 0;
    let totalIdleMs = 0;
    let totalAwayMs = 0;
    let totalPausedMs = 0;
    let totalWallMs = 0;
    let totalFramesVisited = 0;
    let totalFrameSwitches = 0;
    let totalBoxesCreated = 0;
    let totalBoxesModified = 0;
    let totalBoxesDeleted = 0;
    let totalSaves = 0;
    let totalQaJumps = 0;
    let totalIssuesResolved = 0;
    let totalUndos = 0;
    let totalActions = 0;

    for (const s of sessions) {
      totalActiveMs += s.activeMs;
      totalIdleMs += s.idleMs;
      totalAwayMs += s.awayMs;
      totalPausedMs += s.pausedMs;
      totalWallMs += s.wallMs;
      const frameCount = Math.max(s.framesVisitedCount || 0, Object.keys(s.perFrame || {}).length);
      totalFramesVisited += frameCount;
      totalFrameSwitches += s.frameSwitches;
      totalBoxesCreated += s.boxesCreated;
      totalBoxesModified += s.boxesModified;
      totalBoxesDeleted += s.boxesDeleted;
      totalSaves += s.savesCount;
      totalQaJumps += s.qaJumps;
      totalIssuesResolved += s.issuesResolved;
      totalUndos += s.undoCount;
      totalActions += s.totalActions;
      hostBreakdown[s.hostMode === 'online' ? 'online' : 'local'] += s.activeMs;
      for (const [ak, av] of Object.entries(s.actionCounts || {})) {
        actionBreakdown[ak] = (actionBreakdown[ak] || 0) + av;
      }
    }

    const activeHours = totalActiveMs / 3600000;
    const avgBoxesPerHour = totalActiveMs > 0
      ? Math.round(((totalBoxesCreated + totalBoxesModified) / activeHours) * 10) / 10
      : 0;
    const avgSecPerFrame = totalFramesVisited > 0
      ? Math.round(((totalActiveMs / 1000) / totalFramesVisited) * 10) / 10
      : 0;

    return {
      totalSessions: sessions.length,
      totalEvents: clean.events.length,
      totalActiveMs,
      totalIdleMs,
      totalAwayMs,
      totalPausedMs,
      totalWallMs,
      totalFramesVisited,
      totalFrameSwitches,
      totalBoxesCreated,
      totalBoxesModified,
      totalBoxesDeleted,
      totalSaves,
      totalQaJumps,
      totalIssuesResolved,
      totalUndos,
      totalActions,
      avgBoxesPerHour,
      avgSecPerFrame,
      actionBreakdown,
      hostBreakdown,
    };
  }

  function buildFullJsonExport(storeData, liveSession = null) {
    const clean = sanitizeWorklogStore(storeData);
    const sessions = mergeSessionsWithLive(clean, liveSession);
    const overview = computeWorklogOverview(clean, liveSession);
    return JSON.stringify(
      {
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        overview,
        sessions,
        events: clean.events,
      },
      null,
      2,
    );
  }

  function buildEventsCsv(storeData) {
    const clean = sanitizeWorklogStore(storeData);
    const header = [
      'timestamp_iso',
      'ts_ms',
      'session_id',
      'host',
      'host_mode',
      'annotator',
      'task_id',
      'job_id',
      'frame',
      'frame_filename',
      'category',
      'event_type',
      'client_id',
      'label',
      'duration_ms',
      'meta_json',
    ];
    const lines = [header.join(',')];
    for (const ev of clean.events) {
      lines.push(
        [
          ev.tsIso,
          ev.tsMs,
          ev.sessionId,
          ev.host,
          ev.hostMode,
          ev.annotator,
          ev.taskId,
          ev.jobId,
          ev.frame !== null ? ev.frame : '',
          ev.frameFilename,
          ev.category,
          ev.type,
          ev.clientID !== null ? ev.clientID : '',
          ev.label,
          ev.durationMs !== null ? ev.durationMs : '',
          ev.meta ? JSON.stringify(ev.meta) : '',
        ]
          .map(escapeCsvCell)
          .join(','),
      );
    }
    return `\uFEFF${lines.join('\r\n')}`;
  }

  function buildSessionsCsv(storeData, liveSession = null) {
    const sessions = mergeSessionsWithLive(storeData, liveSession);
    const header = [
      'session_id',
      'host',
      'host_mode',
      'annotator',
      'task_id',
      'job_id',
      'started_at',
      'ended_at',
      'active_sec',
      'idle_sec',
      'away_sec',
      'paused_sec',
      'wall_sec',
      'active_ratio_pct',
      'frames_visited',
      'frame_switches',
      'boxes_created',
      'boxes_modified',
      'boxes_deleted',
      'saves',
      'qa_jumps',
      'issues_resolved',
      'undo_count',
      'total_actions',
      'boxes_per_hour',
      'sec_per_frame',
      'top_tools',
    ];
    const lines = [header.join(',')];
    for (const s of sessions) {
      const framesCount = Math.max(s.framesVisitedCount || 0, Object.keys(s.perFrame || {}).length);
      const ratio = s.wallMs > 0 ? Math.round((s.activeMs / s.wallMs) * 1000) / 10 : 0;
      const bph = s.activeMs > 0
        ? Math.round(((s.boxesCreated + s.boxesModified) / (s.activeMs / 3600000)) * 10) / 10
        : 0;
      const spf = framesCount > 0 ? Math.round(((s.activeMs / 1000) / framesCount) * 10) / 10 : 0;
      const topTools = Object.entries(s.actionCounts || {})
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([k, v]) => `${k}:${v}`)
        .join('; ');
      lines.push(
        [
          s.id,
          s.host,
          s.hostMode,
          s.annotator,
          s.taskId,
          s.jobId,
          s.startedAt,
          s.endedAt,
          (s.activeMs / 1000).toFixed(1),
          (s.idleMs / 1000).toFixed(1),
          (s.awayMs / 1000).toFixed(1),
          (s.pausedMs / 1000).toFixed(1),
          (s.wallMs / 1000).toFixed(1),
          ratio.toFixed(1),
          framesCount,
          s.frameSwitches,
          s.boxesCreated,
          s.boxesModified,
          s.boxesDeleted,
          s.savesCount,
          s.qaJumps,
          s.issuesResolved,
          s.undoCount,
          s.totalActions,
          bph.toFixed(1),
          spf.toFixed(1),
          topTools,
        ]
          .map(escapeCsvCell)
          .join(','),
      );
    }
    return `\uFEFF${lines.join('\r\n')}`;
  }

  function buildFramesCsv(storeData, liveSession = null) {
    const sessions = mergeSessionsWithLive(storeData, liveSession);
    const header = [
      'session_id',
      'host',
      'annotator',
      'task_id',
      'job_id',
      'frame',
      'frame_filename',
      'visits',
      'active_sec',
      'actions',
      'creates',
      'edits',
      'deletes',
      'box_count_start',
      'box_count_end',
    ];
    const lines = [header.join(',')];
    for (const s of sessions) {
      const frameList = Object.values(s.perFrame || {}).sort((a, b) => a.frame - b.frame);
      for (const pf of frameList) {
        lines.push(
          [
            s.id,
            s.host,
            s.annotator,
            s.taskId,
            s.jobId,
            pf.frame,
            pf.frameFilename,
            pf.visits,
            (pf.activeMs / 1000).toFixed(1),
            pf.actions,
            pf.creates,
            pf.edits,
            pf.deletes,
            pf.boxCountStart,
            pf.boxCountEnd,
          ]
            .map(escapeCsvCell)
            .join(','),
        );
      }
    }
    return `\uFEFF${lines.join('\r\n')}`;
  }

  function makeExportStamp(date = new Date()) {
    const d = date instanceof Date ? date : new Date();
    const p2 = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}${p2(d.getSeconds())}`;
  }

  function triggerFileDownload(filename, content, mimeType = 'text/plain;charset=utf-8') {
    if (typeof Blob === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function' || typeof document === 'undefined' || !document.createElement) {
      return false;
    }
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    if (document.body && typeof document.body.appendChild === 'function') {
      document.body.appendChild(a);
    }
    if (typeof a.click === 'function') {
      a.click();
    }
    if (typeof a.remove === 'function') {
      a.remove();
    }
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }, 1000);
    return true;
  }

  window.__CVAT3DPRO_LOG_UTILS__ = {
    WORKLOG_STORAGE_KEY,
    WORKLOG_BACKUP_KEY,
    DEFAULT_LOG_CONFIG,
    ACTION_LABELS_VI,
    sanitizeWorklogStore,
    formatDurationHms,
    formatDurationShort,
    escapeCsvCell,
    computeWorklogOverview,
    buildFullJsonExport,
    buildEventsCsv,
    buildSessionsCsv,
    buildFramesCsv,
    makeExportStamp,
    triggerFileDownload,
  };

  // Skip attaching runtime CVAT page tracker when loaded in popup.html
  const B = window.__CVAT3DPRO_BRIDGE__;
  if (!B) return;

  let activeStore = null;
  let storeData = sanitizeWorklogStore(null);
  let currentSession = null;
  let curFrame = null;
  let curFrameFilename = '';
  let lastTickMs = 0;
  let lastActivityMs = 0;
  let lastHeartbeatWriteMs = 0;
  let manualPaused = false;
  let trackerState = 'idle'; // 'active' | 'idle' | 'away' | 'paused' | 'disabled'
  let wasHidden = false;
  let wasIdle = false;
  let lastSavingFlag = false;
  let lastActivatedId = null;
  let eventSeq = 1;
  let dirty = false;
  let tickTimer = null;
  let flushTimer = null;
  let listenersBound = false;

  const frameSnapshotMap = new Map();
  const pendingEditBursts = new Map(); // clientID -> { timer, startMs, initPts, latestPts, label }
  const recentToolTargets = new Map(); // clientID -> untilMs
  const recentSelections = new Map(); // clientID -> untilMs
  let pendingNudgeBurst = null; // { timer, startMs, clientID, label, steps, keys }

  const SERVER_SYNC_BACKOFF_MS = 30000;
  let localDirHandle = null;
  let localDirName = '';
  let localDirLastSavedAt = '';
  let localDirLastError = '';
  let localDirWriting = false;

  let localServerUrl = String(B.CALIB_URL_DEFAULT || 'http://127.0.0.1:5055').replace(/\/+$/, '');
  const syncedEventIds = new Set();
  let localServerStatus = 'off'; // 'off' | 'ok' | 'offline'
  let localServerLastSavedAt = '';
  let localServerLastError = '';
  let localServerBackoffUntilMs = 0;
  let localServerWriting = false;

  function formatClockHms(d = new Date()) {
    return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, '0')).join(':');
  }

  function emitTickEvent() {
    try {
      if (typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('cvat3dpro:worklog-tick'));
      }
    } catch {
      // ignore in headless mocks
    }
  }

  function safeLocalStorageGet(key) {
    try {
      return window.localStorage ? window.localStorage.getItem(key) : null;
    } catch {
      return null;
    }
  }

  function safeLocalStorageSet(key, val) {
    try {
      if (window.localStorage) window.localStorage.setItem(key, val);
    } catch {
      // ignore
    }
  }

  function safeLocalStorageRemove(key) {
    try {
      if (window.localStorage) window.localStorage.removeItem(key);
    } catch {
      // ignore
    }
  }

  function isDocHidden() {
    try {
      return typeof document !== 'undefined' && document.hidden === true;
    } catch {
      return false;
    }
  }

  function trimStoreInPlace() {
    const maxEv = storeData.config.maxEvents;
    const maxSess = storeData.config.maxSessions;
    if (storeData.events.length > maxEv) {
      storeData.events = storeData.events.slice(storeData.events.length - maxEv);
    }
    if (storeData.sessions.length > maxSess) {
      storeData.sessions = storeData.sessions.slice(storeData.sessions.length - maxSess);
    }
  }

  function ensurePerFrameEntry(frameNum, frameFilename, boxCount = 0) {
    if (!currentSession || !Number.isInteger(frameNum)) return null;
    const fk = String(frameNum);
    let pf = currentSession.perFrame[fk];
    if (!pf) {
      pf = {
        frame: frameNum,
        frameFilename: String(frameFilename || ''),
        visits: 0,
        activeMs: 0,
        actions: 0,
        creates: 0,
        edits: 0,
        deletes: 0,
        boxCountStart: Math.max(0, Number(boxCount) || 0),
        boxCountEnd: Math.max(0, Number(boxCount) || 0),
      };
      currentSession.perFrame[fk] = pf;
      currentSession.framesVisitedCount = Object.keys(currentSession.perFrame).length;
    } else if (frameFilename && !pf.frameFilename) {
      pf.frameFilename = String(frameFilename);
    }
    return pf;
  }

  function recordEvent(type, category = 'action', details = {}, nowMs = Date.now(), forceRecord = false) {
    if (!currentSession) return null;
    if (!forceRecord && (!storeData.config.enabled || manualPaused)) return null;

    const frameNum = details.frame !== undefined ? details.frame : curFrame;
    const frameFn = details.frameFilename !== undefined ? details.frameFilename : curFrameFilename;
    const ev = {
      id: `${currentSession.id}_${nowMs}_${eventSeq++}`,
      tsMs: nowMs,
      tsIso: new Date(nowMs).toISOString(),
      sessionId: currentSession.id,
      host: currentSession.host,
      hostMode: currentSession.hostMode,
      annotator: currentSession.annotator,
      taskId: currentSession.taskId,
      jobId: currentSession.jobId,
      frame: Number.isInteger(frameNum) ? frameNum : null,
      frameFilename: String(frameFn || ''),
      category: String(category || 'action'),
      type: String(type),
      clientID: details.clientID !== undefined && details.clientID !== null ? details.clientID : null,
      label: String(details.label || ''),
      durationMs: Number.isFinite(Number(details.durationMs)) ? Math.max(0, Math.round(Number(details.durationMs))) : null,
      meta: details.meta && typeof details.meta === 'object' ? details.meta : null,
    };

    storeData.events.push(ev);
    trimStoreInPlace();
    dirty = true;
    return ev;
  }

  function logAction(type, category = 'tool', details = {}) {
    if (!currentSession) return null;
    if (!storeData.config.enabled || manualPaused) return null;
    const nowMs = Date.now();
    lastActivityMs = nowMs;
    if (wasIdle) {
      wasIdle = false;
      recordEvent('idle_end', 'session', { meta: { reason: 'action' } }, nowMs);
    }

    const meta = details.meta && typeof details.meta === 'object'
      ? details.meta
      : (() => {
          const rest = { ...details };
          delete rest.clientID;
          delete rest.label;
          delete rest.durationMs;
          delete rest.frame;
          delete rest.frameFilename;
          return Object.keys(rest).length ? rest : null;
        })();

    const ev = recordEvent(
      type,
      category,
      {
        clientID: details.clientID !== undefined ? details.clientID : null,
        label: details.label || '',
        durationMs: details.durationMs,
        frame: details.frame,
        frameFilename: details.frameFilename,
        meta,
      },
      nowMs,
    );
    if (!ev) return null;

    currentSession.totalActions++;
    currentSession.actionCounts[type] = (currentSession.actionCounts[type] || 0) + 1;
    if (type === 'tool_qa_jump') currentSession.qaJumps++;
    if (type === 'tool_issue_resolve') currentSession.issuesResolved++;
    if (type === 'undo') currentSession.undoCount++;
    const pf = Number.isInteger(curFrame) ? ensurePerFrameEntry(curFrame, curFrameFilename) : null;
    if (pf) pf.actions++;

    emitTickEvent();
    return ev;
  }

  function markToolTarget(clientID, windowMs = 450) {
    if (clientID === null || clientID === undefined) return;
    recentToolTargets.set(clientID, Date.now() + windowMs);
  }

  function markRecentSelection(clientID, windowMs = 350) {
    if (clientID === null || clientID === undefined) return;
    recentSelections.set(clientID, Date.now() + windowMs);
  }

  function flushEditBurst(clientID, emitNow = true) {
    const burst = pendingEditBursts.get(clientID);
    if (!burst) return;
    pendingEditBursts.delete(clientID);
    if (burst.timer) {
      try { clearTimeout(burst.timer); } catch { /* ignore */ }
    }
    if (!emitNow || !currentSession || !storeData.config.enabled || manualPaused) return;

    const a = burst.initPts || [];
    const b = burst.latestPts || [];
    const deltaPosM = Math.round(Math.hypot((b[0] || 0) - (a[0] || 0), (b[1] || 0) - (a[1] || 0), (b[2] || 0) - (a[2] || 0)) * 1000) / 1000;
    const rawYawDiff = ((Number(b[5]) || 0) - (Number(a[5]) || 0)) * 180 / Math.PI;
    const wrappedYaw = ((rawYawDiff + 540) % 360) - 180;
    const deltaYawDeg = Math.round(wrappedYaw * 10) / 10;
    const deltaDimsM = Math.round((Math.abs((b[6] || 0) - (a[6] || 0)) + Math.abs((b[7] || 0) - (a[7] || 0)) + Math.abs((b[8] || 0) - (a[8] || 0))) * 1000) / 1000;
    const durMs = Math.max(0, Date.now() - burst.startMs);

    currentSession.boxesModified++;
    currentSession.totalActions++;
    currentSession.actionCounts.cuboid_modify = (currentSession.actionCounts.cuboid_modify || 0) + 1;
    const pf = Number.isInteger(curFrame) ? ensurePerFrameEntry(curFrame, curFrameFilename) : null;
    if (pf) {
      pf.edits++;
      pf.actions++;
    }
    recordEvent(
      'cuboid_modify',
      'edit',
      {
        clientID,
        label: burst.label,
        durationMs: durMs,
        meta: { deltaPosM, deltaYawDeg, deltaDimsM },
      },
      Date.now(),
    );
    emitTickEvent();
  }

  function flushAllEditBursts() {
    for (const cid of Array.from(pendingEditBursts.keys())) {
      flushEditBurst(cid, true);
    }
  }

  function flushNudgeBurst(emitNow = true) {
    const b = pendingNudgeBurst;
    if (!b) return;
    pendingNudgeBurst = null;
    if (b.timer) {
      try { clearTimeout(b.timer); } catch { /* ignore */ }
    }
    if (!emitNow || !currentSession || !storeData.config.enabled || manualPaused) return;
    const durMs = Math.max(0, Date.now() - b.startMs);
    logAction('nudge_key', 'edit', {
      clientID: b.clientID,
      label: b.label,
      durationMs: durMs,
      meta: { steps: b.steps, keys: b.keys },
    });
  }

  function logNudge(clientID, keyCode, label = '') {
    if (!currentSession || !storeData.config.enabled || manualPaused) return;
    const nowMs = Date.now();
    lastActivityMs = nowMs;
    if (pendingNudgeBurst && pendingNudgeBurst.clientID !== clientID) {
      flushNudgeBurst(true);
    }
    if (!pendingNudgeBurst) {
      pendingNudgeBurst = {
        timer: null,
        startMs: nowMs,
        clientID,
        label: String(label || ''),
        steps: 0,
        keys: {},
      };
    }
    pendingNudgeBurst.steps++;
    if (keyCode) {
      pendingNudgeBurst.keys[keyCode] = (pendingNudgeBurst.keys[keyCode] || 0) + 1;
    }
    if (pendingNudgeBurst.timer) {
      try { clearTimeout(pendingNudgeBurst.timer); } catch { /* ignore */ }
    }
    pendingNudgeBurst.timer = setTimeout(() => flushNudgeBurst(true), 800);
  }

  function seedFrameSnapshot(rt) {
    frameSnapshotMap.clear();
    if (!rt || !Array.isArray(rt.states)) return 0;
    let count = 0;
    for (const st of rt.states) {
      if (!st || st.shapeType !== 'cuboid' || st.clientID === null || st.clientID === undefined) continue;
      count++;
      frameSnapshotMap.set(st.clientID, {
        pts: Array.isArray(st.points) ? st.points.slice(0, 9).map(Number) : [],
        label: (st.label && st.label.name) || 'Object',
        occluded: Boolean(st.occluded),
        outside: Boolean(st.outside),
        pinned: Boolean(st.pinned),
        lock: Boolean(st.lock),
      });
    }
    return count;
  }

  function onStoreUpdate(store) {
    if (store) activeStore = store;
    const targetStore = store || activeStore;
    if (!targetStore || !currentSession) return;
    const rt = B.get3DRuntime(targetStore);
    if (!rt) return;

    const nowMs = Date.now();

    // Detect save completion (true -> false)
    const savingNow = Boolean(rt.isSaving);
    if (lastSavingFlag && !savingNow) {
      currentSession.savesCount++;
      logAction('job_save', 'system', { frame: rt.frameNumber, frameFilename: rt.frameFilename });
      flushNow(false);
    }
    lastSavingFlag = savingNow;

    // Detect frame change
    if (curFrame === null || rt.frameNumber !== curFrame) {
      flushAllEditBursts();
      flushNudgeBurst(true);
      const prevFrame = curFrame;
      const prevFn = curFrameFilename;
      const prevPf = prevFrame !== null ? currentSession.perFrame[String(prevFrame)] : null;
      curFrame = rt.frameNumber;
      curFrameFilename = String(rt.frameFilename || '');
      const boxCount = seedFrameSnapshot(rt);
      const nextPf = ensurePerFrameEntry(curFrame, curFrameFilename, boxCount);
      if (nextPf) {
        nextPf.visits++;
        nextPf.boxCountEnd = boxCount;
      }
      if (prevFrame !== null) {
        currentSession.frameSwitches++;
        logAction('frame_change', 'nav', {
          frame: curFrame,
          frameFilename: curFrameFilename,
          meta: {
            fromFrame: prevFrame,
            toFrame: curFrame,
            fromFilename: prevFn,
            toFilename: curFrameFilename,
            prevFrameActiveMs: prevPf ? prevPf.activeMs : 0,
            boxCount,
          },
        });
      }
      lastActivatedId = rt.activatedStateID ?? null;
      return;
    }

    // Track current cuboids on the same frame
    const curCuboids = new Map();
    for (const st of rt.states || []) {
      if (!st || st.shapeType !== 'cuboid' || st.clientID === null || st.clientID === undefined) continue;
      curCuboids.set(st.clientID, {
        pts: Array.isArray(st.points) ? st.points.slice(0, 9).map(Number) : [],
        label: (st.label && st.label.name) || 'Object',
        occluded: Boolean(st.occluded),
        outside: Boolean(st.outside),
        pinned: Boolean(st.pinned),
        lock: Boolean(st.lock),
      });
    }

    const curPf = ensurePerFrameEntry(curFrame, curFrameFilename, curCuboids.size);
    if (curPf) curPf.boxCountEnd = curCuboids.size;

    // 1. Created cuboids
    for (const [cid, curObj] of curCuboids.entries()) {
      if (!frameSnapshotMap.has(cid)) {
        frameSnapshotMap.set(cid, curObj);
        if (storeData.config.enabled && !manualPaused) {
          currentSession.boxesCreated++;
          if (curPf) curPf.creates++;
          logAction('cuboid_create', 'edit', {
            clientID: cid,
            label: curObj.label,
            meta: { dims: curObj.pts.length >= 9 ? curObj.pts.slice(6, 9).map((v) => Math.round(v * 100) / 100) : null },
          });
        }
      }
    }

    // 2. Deleted cuboids
    for (const [cid, prevObj] of Array.from(frameSnapshotMap.entries())) {
      if (!curCuboids.has(cid)) {
        flushEditBurst(cid, true);
        frameSnapshotMap.delete(cid);
        if (storeData.config.enabled && !manualPaused) {
          currentSession.boxesDeleted++;
          if (curPf) curPf.deletes++;
          logAction('cuboid_delete', 'edit', {
            clientID: cid,
            label: prevObj.label,
          });
        }
      }
    }

    // 3. Attribute & Geometry diffs
    for (const [cid, curObj] of curCuboids.entries()) {
      const prevObj = frameSnapshotMap.get(cid);
      if (!prevObj) continue;

      if (
        prevObj.label !== curObj.label ||
        prevObj.occluded !== curObj.occluded ||
        prevObj.outside !== curObj.outside ||
        prevObj.pinned !== curObj.pinned ||
        prevObj.lock !== curObj.lock
      ) {
        logAction('cuboid_attr_change', 'edit', {
          clientID: cid,
          label: curObj.label,
          meta: {
            fromLabel: prevObj.label,
            toLabel: curObj.label,
            occluded: curObj.occluded,
            outside: curObj.outside,
            pinned: curObj.pinned,
            lock: curObj.lock,
          },
        });
      }

      let maxDiff = 0;
      const nLen = Math.min(9, curObj.pts.length, prevObj.pts.length);
      for (let i = 0; i < nLen; i++) {
        const d = Math.abs((curObj.pts[i] || 0) - (prevObj.pts[i] || 0));
        if (d > maxDiff) maxDiff = d;
      }
      if (maxDiff > 1e-3 && storeData.config.enabled && !manualPaused) {
        lastActivityMs = nowMs;
        const suppressedUntil = recentToolTargets.get(cid) || 0;
        if (suppressedUntil > nowMs) {
          // Tool action already logged; refresh burst baseline if not active
          recentToolTargets.delete(cid);
        } else {
          let burst = pendingEditBursts.get(cid);
          if (!burst) {
            burst = {
              timer: null,
              startMs: nowMs,
              initPts: [...prevObj.pts],
              latestPts: [...curObj.pts],
              label: curObj.label,
            };
            pendingEditBursts.set(cid, burst);
          } else {
            burst.latestPts = [...curObj.pts];
            burst.label = curObj.label;
          }
          if (burst.timer) {
            try { clearTimeout(burst.timer); } catch { /* ignore */ }
          }
          burst.timer = setTimeout(() => flushEditBurst(cid, true), 900);
        }
      }

      frameSnapshotMap.set(cid, curObj);
    }

    // 4. Selection change
    const nextActivated = rt.activatedStateID ?? null;
    if (nextActivated !== lastActivatedId) {
      lastActivatedId = nextActivated;
      if (nextActivated !== null && nextActivated !== undefined) {
        const recentSel = recentSelections.get(nextActivated) || 0;
        if (recentSel > nowMs) {
          recentSelections.delete(nextActivated);
        } else {
          const obj = curCuboids.get(nextActivated);
          logAction('cuboid_select', 'nav', {
            clientID: nextActivated,
            label: obj ? obj.label : '',
          });
        }
      }
    }
  }

  function tickNow(nowMs = Date.now()) {
    if (!currentSession) return trackerState;
    const prevTick = lastTickMs || nowMs;
    const dt = Math.max(0, Math.min(5000, nowMs - prevTick));
    lastTickMs = nowMs;

    const hidden = isDocHidden();
    const idleLimitMs = (storeData.config.idleThresholdSec || 60) * 1000;

    if (!storeData.config.enabled) {
      trackerState = 'disabled';
    } else if (manualPaused) {
      trackerState = 'paused';
      currentSession.pausedMs += dt;
      currentSession.wallMs += dt;
      dirty = true;
    } else if (hidden) {
      trackerState = 'away';
      currentSession.awayMs += dt;
      currentSession.wallMs += dt;
      dirty = true;
      if (!wasHidden) {
        wasHidden = true;
        recordEvent('tab_away', 'session', {}, nowMs);
      }
    } else {
      if (wasHidden) {
        wasHidden = false;
        recordEvent('tab_return', 'session', {}, nowMs);
        lastActivityMs = nowMs;
      }
      if (nowMs - lastActivityMs > idleLimitMs) {
        trackerState = 'idle';
        currentSession.idleMs += dt;
        currentSession.wallMs += dt;
        dirty = true;
        if (!wasIdle) {
          wasIdle = true;
          recordEvent('idle_start', 'session', {}, nowMs);
        }
      } else {
        trackerState = 'active';
        currentSession.activeMs += dt;
        currentSession.wallMs += dt;
        dirty = true;
        if (wasIdle) {
          wasIdle = false;
          recordEvent('idle_end', 'session', {}, nowMs);
        }
        if (Number.isInteger(curFrame)) {
          const pf = ensurePerFrameEntry(curFrame, curFrameFilename);
          if (pf) pf.activeMs += dt;
        }
      }
    }

    currentSession.endedAtMs = nowMs;
    currentSession.endedAt = new Date(nowMs).toISOString();
    emitTickEvent();
    return trackerState;
  }

  function upsertCurrentSessionIntoStore() {
    if (!currentSession) return;
    const copy = sanitizeSession(JSON.parse(JSON.stringify(currentSession)));
    if (!copy) return;
    const idx = storeData.sessions.findIndex((s) => s.id === copy.id);
    if (idx >= 0) storeData.sessions[idx] = copy;
    else storeData.sessions.push(copy);
    trimStoreInPlace();
  }

  async function writeTextToDirHandle(dirHandle, filename, content) {
    const fileHandle = await dirHandle.getFileHandle(filename, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(content);
    await writable.close();
  }

  async function syncToLocalDirectoryNow() {
    if (!localDirHandle || localDirWriting) return false;
    localDirWriting = true;
    try {
      upsertCurrentSessionIntoStore();
      await writeTextToDirHandle(localDirHandle, 'cvat3dpro_worklog.json', buildFullJsonExport(storeData, currentSession));
      await writeTextToDirHandle(localDirHandle, 'cvat3dpro_sessions.csv', buildSessionsCsv(storeData, currentSession));
      await writeTextToDirHandle(localDirHandle, 'cvat3dpro_frames.csv', buildFramesCsv(storeData, currentSession));
      await writeTextToDirHandle(localDirHandle, 'cvat3dpro_events.csv', buildEventsCsv(storeData));
      localDirLastSavedAt = formatClockHms();
      localDirLastError = '';
      emitTickEvent();
      return true;
    } catch (err) {
      localDirLastError = String(err && err.message ? err.message : err || 'Lỗi ghi thư mục');
      emitTickEvent();
      return false;
    } finally {
      localDirWriting = false;
    }
  }

  async function pickLocalLogDirectory() {
    if (typeof window.showDirectoryPicker !== 'function') {
      localDirLastError = 'Trình duyệt không hỗ trợ chọn thư mục trực tiếp';
      emitTickEvent();
      return { ok: false, error: localDirLastError };
    }
    try {
      const handle = await window.showDirectoryPicker({
        id: 'cvat3dpro-worklogs',
        mode: 'readwrite',
        startIn: 'documents',
      });
      if (!handle) return { ok: false, error: 'Đã hủy chọn' };
      localDirHandle = handle;
      localDirName = String(handle.name || 'local-logs');
      localDirLastError = '';
      const ok = await syncToLocalDirectoryNow();
      return { ok, dirName: localDirName, error: localDirLastError || null };
    } catch (err) {
      if (err && err.name === 'AbortError') {
        return { ok: false, cancelled: true };
      }
      localDirLastError = String(err && err.message ? err.message : err || 'Không mở được thư mục');
      emitTickEvent();
      return { ok: false, error: localDirLastError };
    }
  }

  function disconnectLocalLogDirectory() {
    localDirHandle = null;
    localDirName = '';
    localDirLastSavedAt = '';
    localDirLastError = '';
    emitTickEvent();
  }

  async function syncToLocalServerNow(force = false) {
    if (!storeData.config.localServerSync || typeof B.fetchLocalHttp !== 'function') {
      localServerStatus = 'off';
      return false;
    }
    if (localServerWriting) return false;
    const nowMs = Date.now();
    if (!force && nowMs < localServerBackoffUntilMs) {
      return false;
    }

    localServerWriting = true;
    try {
      upsertCurrentSessionIntoStore();
      const unsyncedEvents = force
        ? storeData.events.filter((e) => e && e.id && !syncedEventIds.has(e.id))
        : storeData.events.filter((e) => e && e.id && !syncedEventIds.has(e.id));
      const payload = {
        version: 1,
        session: currentSession ? sanitizeSession(currentSession) : null,
        sessions: force ? storeData.sessions : undefined,
        events: unsyncedEvents,
      };
      const base = (localServerUrl || B.CALIB_URL_DEFAULT || 'http://127.0.0.1:5055').replace(/\/+$/, '');
      const res = await B.fetchLocalHttp(`${base}/api/vf3d/worklog`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        timeoutMs: 4000,
      });
      if (res && res.ok) {
        unsyncedEvents.forEach((e) => syncedEventIds.add(e.id));
        if (syncedEventIds.size > 600000) {
          syncedEventIds.clear();
          storeData.events.forEach((e) => e && e.id && syncedEventIds.add(e.id));
        }
        localServerStatus = 'ok';
        localServerLastSavedAt = formatClockHms();
        localServerLastError = '';
        localServerBackoffUntilMs = 0;
        emitTickEvent();
        return true;
      }
      localServerStatus = 'offline';
      localServerLastError = (res && res.error) || `HTTP ${(res && res.status) || 0}`;
      localServerBackoffUntilMs = nowMs + SERVER_SYNC_BACKOFF_MS;
      emitTickEvent();
      return false;
    } catch (err) {
      localServerStatus = 'offline';
      localServerLastError = String(err && err.message ? err.message : err || 'Offline');
      localServerBackoffUntilMs = nowMs + SERVER_SYNC_BACKOFF_MS;
      emitTickEvent();
      return false;
    } finally {
      localServerWriting = false;
    }
  }

  async function flushNow(syncBackupOnly = false) {
    if (!currentSession && !dirty) return false;
    upsertCurrentSessionIntoStore();
    const snapshot = {
      version: 1,
      config: { ...storeData.config },
      sessions: storeData.sessions,
      events: storeData.events,
    };
    if (syncBackupOnly) {
      try {
        safeLocalStorageSet(WORKLOG_BACKUP_KEY, JSON.stringify({ currentSession, pendingEventsCount: snapshot.events.length, savedAtMs: Date.now() }));
      } catch {
        // ignore quota errors
      }
      return true;
    }
    try {
      const ok = await B.storageSet({ [WORKLOG_STORAGE_KEY]: snapshot });
      if (ok) {
        dirty = false;
        safeLocalStorageRemove(WORKLOG_BACKUP_KEY);
      }
      if (localDirHandle) {
        syncToLocalDirectoryNow();
      }
      if (storeData.config.localServerSync) {
        syncToLocalServerNow(false);
      }
      return ok;
    } catch {
      return false;
    }
  }

  function handleUserInputActivity() {
    const nowMs = Date.now();
    if (nowMs - lastHeartbeatWriteMs < 400) return;
    lastHeartbeatWriteMs = nowMs;
    lastActivityMs = nowMs;
    if (wasIdle && currentSession && storeData.config.enabled && !manualPaused) {
      wasIdle = false;
      recordEvent('idle_end', 'session', { meta: { reason: 'input' } }, nowMs);
      emitTickEvent();
    }
  }

  function onGlobalKeyDown(ev) {
    handleUserInputActivity();
    if (!ev || !(ev.ctrlKey || ev.metaKey) || ev.altKey) return;
    const target = ev.target;
    if (target) {
      const tag = target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) return;
    }
    if (ev.code === 'KeyZ') {
      logAction(ev.shiftKey ? 'redo' : 'undo', 'edit', { frame: curFrame });
    } else if (ev.code === 'KeyY' && !ev.shiftKey) {
      logAction('redo', 'edit', { frame: curFrame });
    }
  }

  function onVisibilityChange() {
    tickNow(Date.now());
    if (isDocHidden()) {
      flushAllEditBursts();
      flushNudgeBurst(true);
      flushNow(false);
    }
  }

  function onPageHide() {
    flushAllEditBursts();
    flushNudgeBurst(true);
    tickNow(Date.now());
    flushNow(true);
  }

  function onStorageChanged(ev) {
    const updated = (ev && ev.detail) || {};
    if ('cvat3dpro_calib_url' in updated) {
      localServerUrl = String(updated.cvat3dpro_calib_url || B.CALIB_URL_DEFAULT || 'http://127.0.0.1:5055').replace(/\/+$/, '');
      localServerBackoffUntilMs = 0;
      emitTickEvent();
    }
    if (WORKLOG_STORAGE_KEY in updated && updated[WORKLOG_STORAGE_KEY]) {
      const extStore = sanitizeWorklogStore(updated[WORKLOG_STORAGE_KEY]);
      storeData.config = extStore.config;
      if (extStore.sessions.length === 0 && extStore.events.length === 0 && currentSession) {
        // Logs were cleared externally (e.g., from popup)
        storeData.events = [];
        storeData.sessions = [];
        resetCurrentSessionCounters();
      }
      emitTickEvent();
    }
  }

  function resetCurrentSessionCounters() {
    if (!currentSession) return;
    const nowMs = Date.now();
    currentSession.startedAtMs = nowMs;
    currentSession.startedAt = new Date(nowMs).toISOString();
    currentSession.endedAtMs = nowMs;
    currentSession.endedAt = currentSession.startedAt;
    currentSession.activeMs = 0;
    currentSession.idleMs = 0;
    currentSession.awayMs = 0;
    currentSession.pausedMs = 0;
    currentSession.wallMs = 0;
    currentSession.frameSwitches = 0;
    currentSession.boxesCreated = 0;
    currentSession.boxesModified = 0;
    currentSession.boxesDeleted = 0;
    currentSession.savesCount = 0;
    currentSession.qaJumps = 0;
    currentSession.issuesResolved = 0;
    currentSession.undoCount = 0;
    currentSession.totalActions = 0;
    currentSession.actionCounts = {};
    currentSession.perFrame = {};
    if (Number.isInteger(curFrame)) {
      const pf = ensurePerFrameEntry(curFrame, curFrameFilename, frameSnapshotMap.size);
      if (pf) pf.visits = 1;
    }
  }

  function bindGlobalListeners() {
    if (listenersBound) return;
    listenersBound = true;
    try {
      document.addEventListener('pointerdown', handleUserInputActivity, { capture: true, passive: true });
      document.addEventListener('wheel', handleUserInputActivity, { capture: true, passive: true });
      document.addEventListener('keydown', onGlobalKeyDown, { capture: true, passive: true });
      document.addEventListener('visibilitychange', onVisibilityChange);
      window.addEventListener('pagehide', onPageHide);
      window.addEventListener('beforeunload', onPageHide);
      window.addEventListener('cvat3dpro:storage-changed', onStorageChanged);
    } catch {
      // ignore if test mock lacks listeners
    }
  }

  function unbindGlobalListeners() {
    if (!listenersBound) return;
    listenersBound = false;
    try {
      document.removeEventListener('pointerdown', handleUserInputActivity, { capture: true });
      document.removeEventListener('wheel', handleUserInputActivity, { capture: true });
      document.removeEventListener('keydown', onGlobalKeyDown, { capture: true });
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onPageHide);
      window.removeEventListener('cvat3dpro:storage-changed', onStorageChanged);
    } catch {
      // ignore
    }
  }

  async function hydrateFromStorage() {
    try {
      const data = await B.storageGet([WORKLOG_STORAGE_KEY, 'cvat3dpro_calib_url']);
      if (data && data.cvat3dpro_calib_url) {
        localServerUrl = String(data.cvat3dpro_calib_url).replace(/\/+$/, '');
      }
      const stored = sanitizeWorklogStore(data && data[WORKLOG_STORAGE_KEY]);
      storeData.config = stored.config;
      const mergedSessMap = new Map(stored.sessions.map((s) => [s.id, s]));
      const mergedEvMap = new Map(stored.events.map((e) => [e.id, e]));

      // Merge any emergency pagehide backup
      const backupRaw = safeLocalStorageGet(WORKLOG_BACKUP_KEY);
      if (backupRaw) {
        try {
          const bk = JSON.parse(backupRaw);
          const bkSess = sanitizeSession(bk && bk.currentSession);
          if (bkSess) {
            const existing = mergedSessMap.get(bkSess.id);
            if (!existing || bkSess.wallMs > existing.wallMs) {
              mergedSessMap.set(bkSess.id, bkSess);
            }
          }
        } catch {
          // ignore malformed backup
        }
        safeLocalStorageRemove(WORKLOG_BACKUP_KEY);
      }

      for (const s of storeData.sessions) mergedSessMap.set(s.id, s);
      for (const e of storeData.events) mergedEvMap.set(e.id, e);
      storeData.sessions = Array.from(mergedSessMap.values()).sort((a, b) => a.startedAtMs - b.startedAtMs);
      storeData.events = Array.from(mergedEvMap.values()).sort((a, b) => a.tsMs - b.tsMs);
      trimStoreInPlace();
      emitTickEvent();
    } catch {
      // ignore storage load failures
    }
  }

  function startActivityLogger(store) {
    stopActivityLogger();
    activeStore = store;
    const rt = B.get3DRuntime(store);
    const nowMs = Date.now();
    const host = (typeof location !== 'undefined' && location.hostname) ? String(location.hostname) : '';
    const isOnline = typeof B.isCvatOnlineHost === 'function' ? B.isCvatOnlineHost() : false;
    const taskId = rt && rt.job ? (Number(rt.job.taskId) || 0) : 0;
    const jobId = rt && rt.job ? (Number(rt.job.id) || 0) : 0;

    curFrame = rt ? rt.frameNumber : 0;
    curFrameFilename = rt ? String(rt.frameFilename || '') : '';
    lastSavingFlag = Boolean(rt && rt.isSaving);
    lastActivatedId = rt ? (rt.activatedStateID ?? null) : null;
    lastTickMs = nowMs;
    lastActivityMs = nowMs;
    manualPaused = false;
    wasHidden = isDocHidden();
    wasIdle = false;
    trackerState = storeData.config.enabled ? (wasHidden ? 'away' : 'active') : 'disabled';

    currentSession = {
      id: `s_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
      host,
      hostMode: isOnline ? 'online' : 'local',
      annotator: (rt && rt.annotator) || '',
      taskId,
      jobId,
      startedAt: new Date(nowMs).toISOString(),
      endedAt: new Date(nowMs).toISOString(),
      startedAtMs: nowMs,
      endedAtMs: nowMs,
      activeMs: 0,
      idleMs: 0,
      awayMs: 0,
      pausedMs: 0,
      wallMs: 0,
      framesVisitedCount: 0,
      frameSwitches: 0,
      boxesCreated: 0,
      boxesModified: 0,
      boxesDeleted: 0,
      savesCount: 0,
      qaJumps: 0,
      issuesResolved: 0,
      undoCount: 0,
      totalActions: 0,
      actionCounts: {},
      perFrame: {},
    };

    const boxCount = seedFrameSnapshot(rt);
    const pf = ensurePerFrameEntry(curFrame, curFrameFilename, boxCount);
    if (pf) pf.visits = 1;
    recordEvent('session_start', 'session', { frame: curFrame, frameFilename: curFrameFilename, meta: { boxCount } }, nowMs, true);

    bindGlobalListeners();
    tickTimer = setInterval(() => tickNow(Date.now()), 1000);
    flushTimer = setInterval(() => flushNow(false), 10000);
    hydrateFromStorage();
    emitTickEvent();
    return currentSession;
  }

  function stopActivityLogger() {
    flushAllEditBursts();
    flushNudgeBurst(true);
    if (tickTimer) {
      try { clearInterval(tickTimer); } catch { /* ignore */ }
      tickTimer = null;
    }
    if (flushTimer) {
      try { clearInterval(flushTimer); } catch { /* ignore */ }
      flushTimer = null;
    }
    unbindGlobalListeners();
    if (currentSession) {
      tickNow(Date.now());
      recordEvent('session_end', 'session', {
        meta: {
          activeMs: currentSession.activeMs,
          idleMs: currentSession.idleMs,
          awayMs: currentSession.awayMs,
          totalActions: currentSession.totalActions,
        },
      }, Date.now(), true);
      flushNow(true);
      flushNow(false);
    }
    currentSession = null;
    activeStore = null;
    curFrame = null;
    curFrameFilename = '';
    frameSnapshotMap.clear();
    recentToolTargets.clear();
    recentSelections.clear();
  }

  function getLiveSnapshot() {
    const nowMs = Date.now();
    const idleMsNow = currentSession ? Math.max(0, nowMs - lastActivityMs) : 0;
    const overview = computeWorklogOverview(storeData, currentSession);
    const recentEvents = storeData.events.slice(-8).reverse();
    const curFrameStats = (currentSession && Number.isInteger(curFrame))
      ? currentSession.perFrame[String(curFrame)] || null
      : null;

    return {
      state: trackerState,
      manualPaused,
      config: { ...storeData.config },
      currentSession: currentSession ? sanitizeSession(currentSession) : null,
      currentFrame: curFrame,
      currentFrameFilename: curFrameFilename,
      currentFrameStats: curFrameStats ? { ...curFrameStats } : null,
      idleSecNow: Math.floor(idleMsNow / 1000),
      overview,
      recentEvents,
      localSync: {
        dirSupported: typeof window.showDirectoryPicker === 'function',
        dirConnected: Boolean(localDirHandle),
        dirName: localDirName,
        dirLastSavedAt: localDirLastSavedAt,
        dirError: localDirLastError,
        serverEnabled: Boolean(storeData.config.localServerSync),
        serverUrl: localServerUrl,
        serverStatus: storeData.config.localServerSync ? localServerStatus : 'off',
        serverLastSavedAt: localServerLastSavedAt,
        serverError: localServerLastError,
      },
    };
  }

  function setPaused(paused) {
    const next = Boolean(paused);
    if (next === manualPaused) return manualPaused;
    tickNow(Date.now());
    manualPaused = next;
    if (!manualPaused) lastActivityMs = Date.now();
    trackerState = !storeData.config.enabled ? 'disabled' : (manualPaused ? 'paused' : 'active');
    emitTickEvent();
    return manualPaused;
  }

  function togglePaused() {
    return setPaused(!manualPaused);
  }

  async function updateConfig(patch) {
    storeData.config = sanitizeConfig({ ...storeData.config, ...(patch || {}) });
    trimStoreInPlace();
    trackerState = !storeData.config.enabled ? 'disabled' : (manualPaused ? 'paused' : (isDocHidden() ? 'away' : 'active'));
    if (!storeData.config.localServerSync) {
      localServerStatus = 'off';
      localServerLastError = '';
    } else if (patch && 'localServerSync' in patch) {
      localServerBackoffUntilMs = 0;
    }
    dirty = true;
    await flushNow(false);
    emitTickEvent();
    return { ...storeData.config };
  }

  async function syncLocalNow() {
    dirty = true;
    await flushNow(false);
    const dirOk = localDirHandle ? await syncToLocalDirectoryNow() : false;
    const srvOk = storeData.config.localServerSync ? await syncToLocalServerNow(true) : false;
    return { dirOk, srvOk };
  }

  function exportJson() {
    upsertCurrentSessionIntoStore();
    const text = buildFullJsonExport(storeData, currentSession);
    triggerFileDownload(`cvat3dpro-worklog-${makeExportStamp()}.json`, text, 'application/json;charset=utf-8');
    return text;
  }

  function exportEventsCsv() {
    const csv = buildEventsCsv(storeData);
    triggerFileDownload(`cvat3dpro-events-${makeExportStamp()}.csv`, csv, 'text/csv;charset=utf-8');
    return csv;
  }

  function exportSessionsCsv() {
    upsertCurrentSessionIntoStore();
    const csv = buildSessionsCsv(storeData, currentSession);
    triggerFileDownload(`cvat3dpro-sessions-${makeExportStamp()}.csv`, csv, 'text/csv;charset=utf-8');
    return csv;
  }

  function exportFramesCsv() {
    upsertCurrentSessionIntoStore();
    const csv = buildFramesCsv(storeData, currentSession);
    triggerFileDownload(`cvat3dpro-frames-${makeExportStamp()}.csv`, csv, 'text/csv;charset=utf-8');
    return csv;
  }

  async function clearAllLogs() {
    pendingEditBursts.forEach((b) => {
      if (b.timer) try { clearTimeout(b.timer); } catch { /* ignore */ }
    });
    pendingEditBursts.clear();
    if (pendingNudgeBurst && pendingNudgeBurst.timer) {
      try { clearTimeout(pendingNudgeBurst.timer); } catch { /* ignore */ }
    }
    pendingNudgeBurst = null;
    storeData.sessions = [];
    storeData.events = [];
    syncedEventIds.clear();
    safeLocalStorageRemove(WORKLOG_BACKUP_KEY);
    resetCurrentSessionCounters();
    await B.storageSet({
      [WORKLOG_STORAGE_KEY]: {
        version: 1,
        config: { ...storeData.config },
        sessions: [],
        events: [],
      },
    });
    dirty = false;
    emitTickEvent();
    return true;
  }

  window.__CVAT3DPRO_LOGGER__ = {
    startActivityLogger,
    stopActivityLogger,
    onStoreUpdate,
    tickNow,
    logAction,
    logNudge,
    markToolTarget,
    markRecentSelection,
    getLiveSnapshot,
    setPaused,
    togglePaused,
    updateConfig,
    flushNow,
    pickLocalLogDirectory,
    disconnectLocalLogDirectory,
    syncLocalNow,
    exportJson,
    exportEventsCsv,
    exportSessionsCsv,
    exportFramesCsv,
    clearAllLogs,
  };
})();
