(() => {
  'use strict';

  const TRAIN_STORAGE_KEY = 'body_autopilot_train_v1';
  const TEMPLATE_STORAGE_KEY = 'body_autopilot_templates_v1';
  const MEDIA_DB_NAME = 'body_autopilot_media_v1';
  const MEDIA_STORE_NAME = 'gifs';

  // ---------- Storage & IndexedDB Helpers ----------
  function loadTrainSets() {
    try {
      const raw = localStorage.getItem(TRAIN_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  function saveTrainSets(list) {
    try {
      localStorage.setItem(TRAIN_STORAGE_KEY, JSON.stringify(list));
      if (typeof window !== 'undefined' && window.BodyAutopilotBridge?.scheduleCloudSync) {
        window.BodyAutopilotBridge.scheduleCloudSync();
      }
    } catch {
      // Ignore quota errors
    }
  }

  function normalizeExerciseKey(name) {
    return (typeof name === 'string' ? name.trim().toLowerCase() : '') || '未命名動作';
  }

  function migrateLegacyMmcTemplate(rawMmc) {
    if (!rawMmc || typeof rawMmc !== 'object' || Array.isArray(rawMmc)) {
      return { byExercise: {} };
    }
    if (rawMmc.byExercise && typeof rawMmc.byExercise === 'object' && !Array.isArray(rawMmc.byExercise)) {
      const next = {};
      for (const [k, v] of Object.entries(rawMmc.byExercise)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        next[k] = v;
      }
      return { byExercise: next };
    }
    if (Array.isArray(rawMmc.mu)) {
      return { byExercise: { 未命名動作: rawMmc } };
    }
    return { byExercise: {} };
  }

  // Warning light triggers on dominant-axis VELOCITY (m/s), not acceleration:
  // fast, unchecked rep speed crosses the threshold (see stepInertialSample vDom).
  function evaluateWarningLight(vDom, threshold) {
    return Number.isFinite(vDom) && Number.isFinite(threshold) && Math.abs(vDom) >= threshold
      ? 'warning'
      : 'working';
  }

  function resolveMmcLightState({ mode, hasDemo, restLightStyle } = {}) {
    if (mode === 'recording') return 'recording';
    if (mode === 'working') return 'working';
    if (mode === 'warning') return 'warning';
    if (mode === 'resting') {
      return restLightStyle === 'resting_off' ? 'resting_off' : 'resting_dim';
    }
    return hasDemo ? 'ready' : 'no_demo';
  }

  function shouldAutoSaveMmcSet({ reps, alreadySaved } = {}) {
    return Boolean(Number.isFinite(reps) && reps > 0 && !alreadySaved);
  }

  function loadTemplates() {
    try {
      const raw = localStorage.getItem(TEMPLATE_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return {
        barpath: parsed?.barpath || null,
        mmc: migrateLegacyMmcTemplate(parsed?.mmc),
      };
    } catch {
      return { barpath: null, mmc: { byExercise: {} } };
    }
  }

  function getMmcTemplateForExercise(name) {
    const key = normalizeExerciseKey(name);
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return null;
    const map = loadTemplates().mmc?.byExercise;
    if (!map || !Object.prototype.hasOwnProperty.call(map, key)) return null;
    return map[key] || null;
  }

  function getCurrentExerciseMmcTemplate() {
    return getMmcTemplateForExercise(getExerciseName());
  }

  function saveCurrentExerciseMmcTemplate(tpl) {
    const key = normalizeExerciseKey(getExerciseName());
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return;
    const templates = loadTemplates();
    templates.mmc.byExercise[key] = tpl;
    saveTemplates(templates);
  }

  function clearCurrentExerciseMmcTemplate() {
    const key = normalizeExerciseKey(getExerciseName());
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return;
    const templates = loadTemplates();
    if (Object.prototype.hasOwnProperty.call(templates.mmc.byExercise, key)) {
      delete templates.mmc.byExercise[key];
      saveTemplates(templates);
    }
  }

  function saveTemplates(templates) {
    try {
      localStorage.setItem(TEMPLATE_STORAGE_KEY, JSON.stringify(templates));
      if (typeof window !== 'undefined' && window.BodyAutopilotBridge?.scheduleCloudSync) {
        window.BodyAutopilotBridge.scheduleCloudSync();
      }
    } catch {
      // Ignore quota errors
    }
  }

  function openMediaDb() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB not supported'));
        return;
      }
      const req = indexedDB.open(MEDIA_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(MEDIA_STORE_NAME)) {
          db.createObjectStore(MEDIA_STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
    });
  }

  async function saveGifBlob(id, blob) {
    const db = await openMediaDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(MEDIA_STORE_NAME, 'readwrite');
      tx.objectStore(MEDIA_STORE_NAME).put(blob, id);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    });
  }

  async function loadGifBlob(id) {
    const db = await openMediaDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(MEDIA_STORE_NAME, 'readonly');
      const req = tx.objectStore(MEDIA_STORE_NAME).get(id);
      req.onsuccess = () => { db.close(); resolve(req.result || null); };
      req.onerror = () => { db.close(); reject(req.error); };
    });
  }

  async function deleteGifBlob(id) {
    const db = await openMediaDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(MEDIA_STORE_NAME, 'readwrite');
      tx.objectStore(MEDIA_STORE_NAME).delete(id);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    });
  }

  function toast(msg) {
    if (typeof window !== 'undefined' && window.BodyAutopilotBridge?.showToast) {
      window.BodyAutopilotBridge.showToast(msg);
    }
  }

  function getExerciseName() {
    const raw = document.getElementById('train-exercise')?.value || '';
    const trimmed = raw.trim();
    return trimmed || '未命名動作';
  }

  function refreshExerciseDatalist() {
    const dl = document.getElementById('train-exercise-history');
    if (!dl) return;
    const sets = loadTrainSets();
    const names = new Set();
    for (const s of sets) {
      if (s?.exercise && s.exercise !== '未命名動作') names.add(s.exercise);
    }
    dl.innerHTML = '';
    for (const name of names) {
      const opt = document.createElement('option');
      opt.value = name;
      dl.appendChild(opt);
    }
  }

  function clamp(v, min, max) {
    return v < min ? min : v > max ? max : v;
  }

  // ---------- Sub-Tab Navigation ----------
  function switchTrainSubTab(subName) {
    const target = subName === 'mmc' ? 'mmc' : 'path';
    if (target !== 'mmc') {
      cancelMmcDemoCountdown();
      stopMotionTracking();
      setMmcImmersive(false);
      closeMmcSettingsDrawer();
      if (mmcLive.demoPhase === 'demo_recording') {
        mmcLive.demoPhase = 'idle';
      }
      if (mmcLive.uiMode !== 'no_demo' && mmcLive.uiMode !== 'ready') {
        mmcLive.uiMode = getCurrentExerciseMmcTemplate() ? 'ready' : 'no_demo';
      }
    }
    const panels = {
      path: document.getElementById('train-sub-path'),
      mmc: document.getElementById('train-sub-mmc'),
    };
    Object.entries(panels).forEach(([key, panel]) => {
      if (!panel) return;
      panel.hidden = key !== target;
    });
    document.querySelectorAll('[data-train-sub]').forEach((btn) => {
      const active = btn.dataset.trainSub === target;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    if (target === 'mmc') {
      updateMmcExerciseLabel();
      updateTemplateStatusUi();
      renderMmcStage();
      drawMmcCanvas();
    }
  }

  // ---------- Module 2: Pure DSP Conditioning + Template-Based MMC Engine ----------
  const MOTION_BUF_MAX = 240;
  const DEFAULT_MMC_CONFIG = {
    kStrict: 2.5,
    phaseOrder: 'con_first',
    velocityThreshold: 0.7,
    velocitySensitivity: 1,
    restLightStyle: 'resting_dim',
  };

  function createScopeState() {
    return {
      triggerLevel: 0.35,
      preTriggerSec: 0.25,
      windowSec: 2.5,
      armed: true,
      lastTriggerT: -Infinity,
      holdoffSec: 0.45,
      triggerT: null,
      activeSweep: [],
      prevSweeps: [],
    };
  }

  const GRAVITY_NOMINAL = 9.80665;
  const DEG_TO_RAD = Math.PI / 180;
  const ADOM_LPF_HZ = 7.0;
  const SHOE_WINDOW_SEC = 0.16;
  const G_GATE = 0.35;
  const G_INNOV_GATE = 0.45;
  const MAHONY_KP = 1.0;
  const MAHONY_KI = 0.05;

  function quatNormalize(q) {
    const n = Math.hypot(q[0], q[1], q[2], q[3]);
    if (!(n > 1e-12)) return [1, 0, 0, 0];
    const inv = 1 / n;
    return [q[0] * inv, q[1] * inv, q[2] * inv, q[3] * inv];
  }

  // Rotate body-frame vector v into world frame: q * [0, v] * q*
  function quatRotateVec(q, v) {
    const [w, x, y, z] = q;
    const [vx, vy, vz] = v;
    const tx = 2 * (y * vz - z * vy);
    const ty = 2 * (z * vx - x * vz);
    const tz = 2 * (x * vy - y * vx);
    return [
      vx + w * tx + (y * tz - z * ty),
      vy + w * ty + (z * tx - x * tz),
      vz + w * tz + (x * ty - y * tx),
    ];
  }

  // Shortest-arc quaternion mapping unit vector `from` to `to`
  function quatFromTwoVectors(from, to) {
    const dot = from[0] * to[0] + from[1] * to[1] + from[2] * to[2];
    if (dot > 0.999999) return [1, 0, 0, 0];
    if (dot < -0.999999) {
      let ax = 1; let ay = 0; let az = 0;
      if (Math.abs(from[0]) > 0.9) { ax = 0; ay = 1; az = 0; }
      const cx = from[1] * az - from[2] * ay;
      const cy = from[2] * ax - from[0] * az;
      const cz = from[0] * ay - from[1] * ax;
      return quatNormalize([0, cx, cy, cz]);
    }
    const cx = from[1] * to[2] - from[2] * to[1];
    const cy = from[2] * to[0] - from[0] * to[2];
    const cz = from[0] * to[1] - from[1] * to[0];
    return quatNormalize([1 + dot, cx, cy, cz]);
  }

  // Exact SO(3) exponential-map quaternion integration
  function quatIntegrate(q, wx, wy, wz, dt) {
    const tx = wx * dt;
    const ty = wy * dt;
    const tz = wz * dt;
    const th = Math.hypot(tx, ty, tz);
    let dw; let dx; let dy; let dz;
    if (th > 1e-8) {
      const half = 0.5 * th;
      const s = Math.sin(half) / th;
      dw = Math.cos(half);
      dx = tx * s;
      dy = ty * s;
      dz = tz * s;
    } else {
      dw = 1;
      dx = 0.5 * tx;
      dy = 0.5 * ty;
      dz = 0.5 * tz;
    }
    const [w, x, y, z] = q;
    return quatNormalize([
      w * dw - x * dx - y * dy - z * dz,
      w * dx + x * dw + y * dz - z * dy,
      w * dy - x * dz + y * dw + z * dx,
      w * dz + x * dy - y * dx + z * dw,
    ]);
  }

  function createInertialState() {
    return {
      sensorSource: null, // session-locked: null | 'linear' | 'gravity'
      tPrev: null,
      q: [1, 0, 0, 0],
      qInit: false,
      eInt: [0, 0, 0],
      g: [0, 0, GRAVITY_NOMINAL],
      gMag: GRAVITY_NOMINAL,
      gInit: false,
      u: [0, 1, 0],
      aDom: 0,
      aDomPrev: 0,
      aPrev: null, // previous world-frame linear acceleration [ax, ay, az]
      v3: [0, 0, 0],
      b3: [0, 0, 0],
      // ZUPT-aided 2-state Kalman velocity estimator (shared isotropic 2x2 P per axis)
      vKal: {
        v: 0,
        b: 0,
        Pv: 0.0025,
        Pb: 0.01,
        Pvb: 0,
        quietDur: 0,
        aWin: [],
        winW: 0,
      },
      _lastVDom: 0,
      _lastBDom: 0,
      jerk: 0,
      muNoise: 0,
      madNoise: 0.08,
      sigmaNoise: 0.10,
      smoothMaxAbs: 1.0,
      range: 1.25,
      buf: [],
    };
  }

  // Reset velocity/covariance between sets while preserving learned bias (b3 / vKal.b).
  function resetVelocityState(s, v0 = 0) {
    if (!s || !s.vKal) return;
    const vInit = Number.isFinite(v0) ? v0 : 0;
    const u = s.u || [0, 1, 0];
    s.v3 = [vInit * u[0], vInit * u[1], vInit * u[2]];
    s.vKal.v = vInit;
    s.vKal.Pv = 0.0025;
    s.vKal.Pb = 0.01;
    s.vKal.Pvb = 0;
    s.vKal.quietDur = 0;
    s.vKal.aWin = [];
    s.vKal.winW = 0;
    s._lastVDom = vInit;
    s.tPrev = null;
    s.aPrev = null;
    s.gInit = false;
    s.q = [1, 0, 0, 0];
    s.qInit = false;
    s.eInt = [0, 0, 0];
    s.aDom = 0;
    s.aDomPrev = 0;
    s.jerk = 0;
  }

  // Pure DSP conditioning (gravity removal, optional Mahony SO(3) rotation, Oja PCA u,
  // 7Hz LPF aDom, jerk, rolling buf, auto-range).
  // Sensitivity ladder: level 1 (strongest damping: tightest leak + fastest ZUPT anchor)
  // ... level 4 (minimal damping), and level 5 (truly unfiltered 3D trapezoidal integration
  // in world frame before projecting to u: no leak, no ZUPT, no bias subtraction).
  const VELOCITY_SENSITIVITY_LEVELS = [
    { tau: 0.25,     zuptSec: 0.08, gateMin: 0.55, gateMax: 0.85, gateSigma: 3.5, stdGate: 0.22, gyroGate: 0.36, unfiltered: false },
    { tau: 0.45,     zuptSec: 0.12, gateMin: 0.45, gateMax: 0.72, gateSigma: 3.0, stdGate: 0.18, gyroGate: 0.28, unfiltered: false },
    { tau: 0.80,     zuptSec: 0.16, gateMin: 0.38, gateMax: 0.60, gateSigma: 2.5, stdGate: 0.15, gyroGate: 0.22, unfiltered: false },
    { tau: 1.40,     zuptSec: 0.22, gateMin: 0.30, gateMax: 0.50, gateSigma: 2.2, stdGate: 0.12, gyroGate: 0.16, unfiltered: false },
    { tau: Infinity, zuptSec: 0.00, gateMin: 0.00, gateMax: 0.00, gateSigma: 0.0, stdGate: 0.00, gyroGate: 0.00, unfiltered: true },
  ];

  function normalizeVec3(v) {
    if (!v) return null;
    if (Array.isArray(v)) {
      return (Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]))
        ? [v[0], v[1], v[2]]
        : null;
    }
    const x = v.ax ?? v.x;
    const y = v.ay ?? v.y;
    const z = v.az ?? v.z;
    return (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) ? [x, y, z] : null;
  }

  function stepInertialSample(s, axIn, ayIn, azIn, hasLinearAcc, nowSec, sensitivity = 1, opts = null) {
    if (!Number.isFinite(axIn) || !Number.isFinite(ayIn) || !Number.isFinite(azIn) || !Number.isFinite(nowSec)) {
      return { aDom: s.aDom, vDom: s.vKal.v, jerk: s.jerk, range: s.range };
    }

    const k = s.vKal;
    const gyroRaw = opts && opts.gyro ? normalizeVec3(opts.gyro) : null;
    const intervalSec = (opts && Number.isFinite(opts.intervalSec) && opts.intervalSec > 0) ? opts.intervalSec : 0.02;

    // Sync external mutations to s.vKal.v / s.vKal.b (e.g. initial velocity injection)
    if (k.v !== s._lastVDom) {
      const dv = k.v - s._lastVDom;
      s.v3[0] += dv * s.u[0];
      s.v3[1] += dv * s.u[1];
      s.v3[2] += dv * s.u[2];
      s._lastVDom = k.v;
    }
    if (k.b !== s._lastBDom) {
      const db = k.b - s._lastBDom;
      s.b3[0] += db * s.u[0];
      s.b3[1] += db * s.u[1];
      s.b3[2] += db * s.u[2];
      s._lastBDom = k.b;
    }

    // Exact dt & discontinuity handling: no fake frame-0 step, no upward burst clamp.
    let isFirstOrGap = (s.tPrev === null);
    let dt = 0;
    if (!isFirstOrGap) {
      const rawDt = nowSec - s.tPrev;
      if (!Number.isFinite(rawDt) || rawDt <= 1e-6) {
        return { aDom: s.aDom, vDom: k.v, jerk: s.jerk, range: s.range };
      }
      const maxGap = Math.min(0.25, Math.max(0.1, 10 * intervalSec));
      if (rawDt > maxGap) {
        isFirstOrGap = true;
      } else {
        dt = rawDt;
      }
    }
    s.tPrev = nowSec;

    // Frame-0 gravity / attitude initialization when !hasLinearAcc
    if (!hasLinearAcc && !s.gInit) {
      const fMag = Math.hypot(axIn, ayIn, azIn);
      s.gMag = fMag > 1.0 ? fMag : GRAVITY_NOMINAL;
      s.g = [axIn, ayIn, azIn];
      s.q = (gyroRaw && fMag > 1e-6) ? quatFromTwoVectors([axIn / fMag, ayIn / fMag, azIn / fMag], [0, 0, 1]) : [1, 0, 0, 0];
      s.qInit = true;
      s.eInt = [0, 0, 0];
      s.gInit = true;
    }

    // Orientation update (Mahony SO(3) ECF when gyro is present) + impulse-gated gravity removal
    let ax; let ay; let az;
    if (gyroRaw) {
      let wx = gyroRaw[0]; let wy = gyroRaw[1]; let wz = gyroRaw[2];
      if (!hasLinearAcc && dt > 0) {
        const fMag = Math.hypot(axIn, ayIn, azIn);
        if (Math.abs(fMag - s.gMag) < G_GATE && fMag > 1e-6) {
          const fx = axIn / fMag; const fy = ayIn / fMag; const fz = azIn / fMag;
          const [qw, qx, qy, qz] = s.q;
          const vx = 2 * (qx * qz - qw * qy);
          const vy = 2 * (qy * qz + qw * qx);
          const vz = qw * qw - qx * qx - qy * qy + qz * qz;
          const ex = fy * vz - fz * vy;
          const ey = fz * vx - fx * vz;
          const ez = fx * vy - fy * vx;
          s.eInt[0] += MAHONY_KI * ex * dt;
          s.eInt[1] += MAHONY_KI * ey * dt;
          s.eInt[2] += MAHONY_KI * ez * dt;
          wx += MAHONY_KP * ex + s.eInt[0];
          wy += MAHONY_KP * ey + s.eInt[1];
          wz += MAHONY_KP * ez + s.eInt[2];
        }
      }
      if (dt > 0) {
        s.q = quatIntegrate(s.q, wx, wy, wz, dt);
      }
      const rw = quatRotateVec(s.q, [axIn, ayIn, azIn]);
      ax = rw[0];
      ay = rw[1];
      az = hasLinearAcc ? rw[2] : (rw[2] - s.gMag);
    } else if (hasLinearAcc) {
      ax = axIn;
      ay = ayIn;
      az = azIn;
    } else {
      // No-gyro fallback: update gravity LPF ONLY when quasi-static so impulses never contaminate s.g
      const fMag = Math.hypot(axIn, ayIn, azIn);
      const innov = Math.hypot(axIn - s.g[0], ayIn - s.g[1], azIn - s.g[2]);
      if (dt > 0 && Math.abs(fMag - s.gMag) < G_GATE && innov < G_INNOV_GATE) {
        const alphaG = 1 - Math.exp(-dt / 0.6);
        s.g[0] += alphaG * (axIn - s.g[0]);
        s.g[1] += alphaG * (ayIn - s.g[1]);
        s.g[2] += alphaG * (azIn - s.g[2]);
        s.gMag = Math.hypot(s.g[0], s.g[1], s.g[2]);
      }
      ax = axIn - s.g[0];
      ay = ayIn - s.g[1];
      az = azIn - s.g[2];
    }

    const mag = Math.hypot(ax, ay, az);
    const y = ax * s.u[0] + ay * s.u[1] + az * s.u[2];
    if (dt > 0 && mag > 3 * s.sigmaNoise) {
      const etaEff = (1.5 * dt) / (1 + mag * mag);
      const ux = s.u[0] + etaEff * y * (ax - y * s.u[0]);
      const uy = s.u[1] + etaEff * y * (ay - y * s.u[1]);
      const uz = s.u[2] + etaEff * y * (az - y * s.u[2]);
      const uNorm = Math.hypot(ux, uy, uz);
      if (uNorm > 1e-6) {
        s.u[0] = ux / uNorm;
        s.u[1] = uy / uNorm;
        s.u[2] = uz / uNorm;
      }
    }

    // Frame-0 or post-gap anchor: zero integration
    if (isFirstOrGap || !s.aPrev) {
      s.aPrev = [ax, ay, az];
      s.aDom = y;
      s.aDomPrev = y;
      s.jerk = 0;
      const vDom0 = s.v3[0] * s.u[0] + s.v3[1] * s.u[1] + s.v3[2] * s.u[2];
      k.v = vDom0;
      s._lastVDom = vDom0;
      return { aDom: s.aDom, vDom: k.v, jerk: s.jerk, range: s.range };
    }

    const tauLp = 1 / (2 * Math.PI * ADOM_LPF_HZ);
    const alphaLp = dt / (tauLp + dt);
    s.aDomPrev = s.aDom;
    s.aDom = (1 - alphaLp) * s.aDom + alphaLp * y;

    // 3D Trapezoidal (Tustin) mean acceleration in world frame before projecting to u
    const aBarX = 0.5 * (s.aPrev[0] + ax);
    const aBarY = 0.5 * (s.aPrev[1] + ay);
    const aBarZ = 0.5 * (s.aPrev[2] + az);
    s.aPrev[0] = ax;
    s.aPrev[1] = ay;
    s.aPrev[2] = az;

    // Canonical ZUPT-aided 2-state Kalman velocity estimator (Foxlin 2005; Skog et al. 2010)
    const level = VELOCITY_SENSITIVITY_LEVELS[clamp(Math.round(sensitivity) - 1, 0, VELOCITY_SENSITIVITY_LEVELS.length - 1)]
      || VELOCITY_SENSITIVITY_LEVELS[0];

    if (level.unfiltered) {
      // L5: True unfiltered 3D trapezoidal integration in world frame
      // (bypasses 7 Hz LPF aDom, bias subtraction, leak, and ZUPT).
      s.b3[0] = 0;
      s.b3[1] = 0;
      s.b3[2] = 0;
      k.b = 0;
      s._lastBDom = 0;
      k.quietDur = 0;
      k.aWin = [];
      k.winW = 0;
      s.v3[0] += aBarX * dt;
      s.v3[1] += aBarY * dt;
      s.v3[2] += aBarZ * dt;
    } else {
      const tauLeak = level.tau;
      const zuptSec = level.zuptSec;
      const decayLeak = Number.isFinite(tauLeak) ? Math.exp(-dt / tauLeak) : 1;
      const aEffX = ax - s.b3[0];
      const aEffY = ay - s.b3[1];
      const aEffZ = az - s.b3[2];
      const aEffMag = Math.hypot(aEffX, aEffY, aEffZ);
      const aRawMag = Math.hypot(ax, ay, az);
      const gNorm = gyroRaw ? Math.hypot(gyroRaw[0], gyroRaw[1], gyroRaw[2]) : 0;

      // Time-weighted Moving-Variance / SHOE sliding window (~160 ms)
      if (!Array.isArray(k.aWin)) k.aWin = [];
      k.aWin.push({ dt, ax, ay, az, g2: gNorm * gNorm });
      k.winW = (k.winW || 0) + dt;
      while (k.aWin.length > 2 && k.winW - k.aWin[0].dt >= SHOE_WINDOW_SEC) {
        k.winW -= k.aWin.shift().dt;
      }
      let meanX = 0; let meanY = 0; let meanZ = 0; let meanG2 = 0;
      const invW = k.winW > 1e-6 ? 1 / k.winW : 1 / Math.max(1, k.aWin.length);
      for (let i = 0; i < k.aWin.length; i += 1) {
        const it = k.aWin[i];
        const w = k.winW > 1e-6 ? it.dt * invW : invW;
        meanX += it.ax * w;
        meanY += it.ay * w;
        meanZ += it.az * w;
        meanG2 += it.g2 * w;
      }
      let varA = 0;
      for (let i = 0; i < k.aWin.length; i += 1) {
        const it = k.aWin[i];
        const w = k.winW > 1e-6 ? it.dt * invW : invW;
        const dx = it.ax - meanX;
        const dy = it.ay - meanY;
        const dz = it.az - meanZ;
        varA += (dx * dx + dy * dy + dz * dz) * w;
      }
      const stdA = Math.sqrt(varA);

      // --- Predict (3D damped trapezoidal + shared 2x2 covariance) ---
      const trapScale = 0.5 * (1 + decayLeak) * dt;
      s.v3[0] = decayLeak * s.v3[0] + (aBarX - s.b3[0]) * trapScale;
      s.v3[1] = decayLeak * s.v3[1] + (aBarY - s.b3[1]) * trapScale;
      s.v3[2] = decayLeak * s.v3[2] + (aBarZ - s.b3[2]) * trapScale;

      const Pv1 = decayLeak * decayLeak * k.Pv
        - 2 * decayLeak * dt * decayLeak * k.Pvb
        + dt * dt * decayLeak * decayLeak * k.Pb;
      const Pvb1 = -dt * decayLeak * k.Pb + decayLeak * k.Pvb;
      k.Pv = Math.max(1e-8, Pv1 + (s.sigmaNoise * dt) * (s.sigmaNoise * dt));
      k.Pvb = Pvb1;
      k.Pb = k.Pb + (0.03 * 0.03) * dt;

      // --- Canonical ZUPT (MV/SHOE stationary detector + 3D bias obs + Joseph hard v=0) ---
      if (zuptSec > 0) {
        const magGate = Math.min(level.gateMax, Math.max(level.gateMin, level.gateSigma * s.sigmaNoise));
        const gyroQuiet = !gyroRaw || meanG2 <= level.gyroGate * level.gyroGate;
        const isQuiet = k.aWin.length >= 4 && stdA < level.stdGate && aEffMag < magGate && aRawMag < 1.5 && gyroQuiet;
        k.quietDur = isQuiet ? k.quietDur + dt : 0;
        if (k.quietDur >= zuptSec) {
          // 1. Direct stationary bias observation: when still, aW = b3 + noise
          const Rb = Math.pow(Math.max(0.05, s.sigmaNoise), 2);
          const Sb = k.Pb + Rb;
          const Kb = k.Pb / Sb;
          s.b3[0] = clamp(s.b3[0] + Kb * (ax - s.b3[0]), -0.5, 0.5);
          s.b3[1] = clamp(s.b3[1] + Kb * (ay - s.b3[1]), -0.5, 0.5);
          s.b3[2] = clamp(s.b3[2] + Kb * (az - s.b3[2]), -0.5, 0.5);
          k.Pb = Math.max(1e-8, (1 - Kb) * k.Pb);
          k.Pvb = 0;

          // 2. Hard ZUPT velocity constraint (Joseph-form scalar update, R_v = 1e-5)
          const Rv = 1e-5;
          const Sv = k.Pv + Rv;
          const Kv = k.Pv / Sv;
          const oneMinusKv = 1 - Kv;
          s.v3[0] *= oneMinusKv;
          s.v3[1] *= oneMinusKv;
          s.v3[2] *= oneMinusKv;
          k.Pv = Math.max(1e-8, oneMinusKv * oneMinusKv * k.Pv + Kv * Kv * Rv);
          if (Math.hypot(s.v3[0], s.v3[1], s.v3[2]) < 1e-3) {
            s.v3[0] = 0;
            s.v3[1] = 0;
            s.v3[2] = 0;
          }
        }
      } else {
        k.quietDur = 0;
      }
    }

    // Project 3D world-frame velocity & bias onto dominant axis AFTER integration
    const vDom = s.v3[0] * s.u[0] + s.v3[1] * s.u[1] + s.v3[2] * s.u[2];
    const bDom = s.b3[0] * s.u[0] + s.b3[1] * s.u[1] + s.b3[2] * s.u[2];
    k.v = vDom;
    k.b = bDom;
    s._lastVDom = vDom;
    s._lastBDom = bDom;

    const alphaJ = dt / (0.04 + dt);
    const rawJerk = (s.aDom - s.aDomPrev) / dt;
    s.jerk = (1 - alphaJ) * s.jerk + alphaJ * rawJerk;

    if (Math.abs(s.aDom) < Math.max(0.6, 4 * s.sigmaNoise)) {
      const alphaN = dt / (2.0 + dt);
      s.muNoise = (1 - alphaN) * s.muNoise + alphaN * s.aDom;
      s.madNoise = (1 - alphaN) * s.madNoise + alphaN * Math.abs(s.aDom - s.muNoise);
      s.sigmaNoise = clamp(1.253 * s.madNoise, 0.04, 0.50);
    }

    s.buf.push({ aDom: s.aDom });
    if (s.buf.length > MOTION_BUF_MAX) s.buf.shift();

    let winMax = 0;
    for (let i = 0; i < s.buf.length; i += 1) {
      const av = Math.abs(s.buf[i].aDom);
      if (av > winMax) winMax = av;
    }
    const targetM = Math.max(Math.abs(s.aDom), 0.85 * winMax);
    const tauRange = targetM > s.smoothMaxAbs ? 0.08 : 1.80;
    const alphaRange = dt / (tauRange + dt);
    s.smoothMaxAbs = (1 - alphaRange) * s.smoothMaxAbs + alphaRange * targetM;
    s.range = Math.max(1.0, s.smoothMaxAbs * 1.25);

    return { aDom: s.aDom, vDom: k.v, jerk: s.jerk, range: s.range };
  }

  function generateSimulatedAccelSample(scenario, tSec, repIdxRef) {
    const ux = 0.25;
    const uy = 0.88;
    const uz = 0.40;
    const uNorm = Math.hypot(ux, uy, uz);
    const u = [ux / uNorm, uy / uNorm, uz / uNorm];

    let sVal = 0;
    if (scenario === 'eccentric_fast') {
      const period = 1.7;
      const k = Math.floor(tSec / period);
      const phi = (tSec % period) / period;
      repIdxRef.current = k;
      const aPlus = 3.8;
      if (k < 3) {
        sVal = aPlus * Math.sin(2 * Math.PI * phi) * Math.sin(Math.PI * phi);
      } else if (phi < 0.55) {
        sVal = aPlus * Math.sin((Math.PI * phi) / 0.55);
      } else {
        const z = (phi - 0.82) / 0.032;
        sVal = 1.2 - 2.3 * aPlus * Math.exp(-0.5 * z * z);
      }
    } else {
      let elapsed = tSec;
      let k = 0;
      let period = 1.8;
      while (elapsed >= period) {
        elapsed -= period;
        k += 1;
        period = 1.8 + 0.12 * k;
      }
      const phi = elapsed / period;
      repIdxRef.current = k;
      const aPeak = 4.2 * Math.max(0.55, 1 - 0.09 * k);
      sVal = aPeak * Math.sin(2 * Math.PI * phi) * Math.sin(Math.PI * phi);
    }

    const n1 = (Math.random() + Math.random() - 1) * 0.08;
    const n2 = (Math.random() + Math.random() - 1) * 0.08;
    const n3 = (Math.random() + Math.random() - 1) * 0.08;

    return [
      sVal * u[0] + n1,
      sVal * u[1] + n2,
      sVal * u[2] + n3,
    ];
  }

  const mmcLive = {
    motionListening: false,
    motionHandler: null,
    motionSimTimer: null,
    demoPhase: 'idle', // 'idle' | 'demo_recording'
    uiMode: 'no_demo', // 'no_demo' | 'ready' | 'countdown' | 'recording' | 'working' | 'warning' | 'resting' | 'summary'
    immersiveActive: false,
    wakeLockSentinel: null,
    wakeLockWanted: false,
    wakeLockRequesting: false,
    wakeLockRequestId: 0,
    wakeLockRetryTimer: null,
    wakeLockAcquiredAt: 0,
    wakeLockLastAttemptMs: 0,
    noSleepVideo: null,
    noSleepPlaying: false,
    countdownTimer: null,
    countdownSec: 0,
    setNum: 1,
    setSaved: false,
    liveVelAbs: 0,
    lastRepDisplayed: 0,
    sessionStats: { sets: 0, reps: 0, activeTutSec: 0 },
    holdRaf: null,
    holdStart: 0,
    postSet: false,
    viewMode: 'template', // 'template' | 'wave' | 'scope'
    breakdownOpen: false,
    selectedRepIndex: null,
    rawSamples: [],
    segmentedReps: [],
    repFeatures: [],
    setSummary: null,
    lastDspEvalMs: 0,
    config: { ...DEFAULT_MMC_CONFIG },
    dsp: createInertialState(),
    scope: createScopeState(),
  };

  function isMmcDemoMode() {
    return mmcLive.demoPhase === 'demo_recording';
  }

  // Self-generated 16x16 1fps black silent clips (~2.7KB total) used only when
  // native Screen Wake Lock is unavailable or rejected (e.g. Low Power Mode / older iOS).
  const MMC_NOSLEEP_WEBM_SRC = 'data:video/webm;base64,GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAAH0EU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggEyTbuMU6uEHFO7a1OsggHe7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjMuMS4xMDFXQYxMYXZmNjMuMS4xMDFEiYhAj0AAAAAAABZUrmvXrgEAAAAAAABO14EBc8WINFH1dX6Oey2cgQAitZyDdW5kiIEAhoVWX1ZQOIOBASPjg4Q7msoA4JCwgRC6gRCagQJVsIRVuYEBVe6BAOwBAAAAAAAAAgAAElTDZ/pzc59jwIBnyJlFo4dFTkNPREVSRIeMTGF2ZjYzLjEuMTAxc3PVY8CLY8WINFH1dX6Oey1nyKBFo4dFTkNPREVSRIeTTGF2YzYzLjEuMTAxIGxpYnZweGfIoUWjiERVUkFUSU9ORIeTMDA6MDA6MDEuMDAwMDAwMDAwAB9DtnWo54EAo6OBAACAEAIAnQEqEAAQAABHCIWFiJmEiAICAAwNYAD+/6tQgBxTu2uRu4+zgQC3iveBAfGCAbHwgQM=';
  const MMC_NOSLEEP_MP4_SRC = 'data:video/mp4;base64,AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAMNbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAA+gAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAjh0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAA+gAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAABAAAAAQAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAPoAAAAAAABAAAAAAGwbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAAQABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABW21pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAARtzdGJsAAAAt3N0c2QAAAAAAAAAAQAAAKdhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAABAAEABIAAAASAAAAAAAAAABFExhdmM2My4xLjEwMSBsaWJ4MjY0AAAAAAAAAAAAAAAAGP//AAAALWF2Y0MBQsAK/+EAFWdCwArd7ARAAAADAEAAAAMAg8SJ4AEABWjODyyAAAAAEHBhc3AAAAABAAAAAQAAABRidHJ0AAAAAAAAE4AAAAAAAAAAGHN0dHMAAAAAAAAAAQAAAAEAAEAAAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAABAAAAAQAAABRzdHN6AAAAAAAAAnAAAAABAAAAFHN0Y28AAAAAAAAAAQAAAz0AAABhdWR0YQAAAFltZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAACxpbHN0AAAAJKl0b28AAAAcZGF0YQAAAAEAAAAATGF2ZjYzLjEuMTAxAAAACGZyZWUAAAJ4bWRhdAAAAl0GBf//WdxF6b3m2Ui3lizYINkj7u94MjY0IC0gY29yZSAxNjUgcjMyMjMgMDQ4MGNiMCAtIEguMjY0L01QRUctNCBBVkMgY29kZWMgLSBDb3B5bGVmdCAyMDAzLTIwMjUgLSBodHRwOi8vd3d3LnZpZGVvbGFuLm9yZy94MjY0Lmh0bWwgLSBvcHRpb25zOiBjYWJhYz0wIHJlZj0xIGRlYmxvY2s9MTowOjAgYW5hbHlzZT0weDE6MHgxMTEgbWU9aGV4IHN1Ym1lPTcgcHN5PTEgcHN5X3JkPTEuMDA6MC4wMCBtaXhlZF9yZWY9MCBtZV9yYW5nZT0xNiBjaHJvbWFfbWU9MSB0cmVsbGlzPTEgOHg4ZGN0PTAgY3FtPTAgZGVhZHpvbmU9MjEsMTEgZmFzdF9wc2tpcD0xIGNocm9tYV9xcF9vZmZzZXQ9LTIgdGhyZWFkcz0xIGxvb2thaGVhZF90aHJlYWRzPTEgc2xpY2VkX3RocmVhZHM9MCBucj0wIGRlY2ltYXRlPTEgaW50ZXJsYWNlZD0wIGJsdXJheV9jb21wYXQ9MCBjb25zdHJhaW5lZF9pbnRyYT0wIGJmcmFtZXM9MCB3ZWlnaHRwPTAga2V5aW50PTEga2V5aW50X21pbj0xIHNjZW5lY3V0PTAgaW50cmFfcmVmcmVzaD0wIHJjPWNyZiBtYnRyZWU9MCBjcmY9MjMuMCBxY29tcD0wLjYwIHFwbWluPTAgcXBtYXg9NjkgcXBzdGVwPTQgaXBfcmF0aW89MS40MCBhcT0xOjEuMDAAgAAAAAtliIQEvJigADijgA==';

  function isMmcWakeLockSupported() {
    return typeof navigator !== 'undefined'
      && 'wakeLock' in navigator
      && typeof navigator.wakeLock?.request === 'function';
  }

  function getDocumentVisibilityState() {
    return typeof document !== 'undefined' && document.visibilityState
      ? document.visibilityState
      : 'visible';
  }

  function shouldRequestMmcWakeLock({
    wanted = false,
    supported = true,
    visibilityState = 'visible',
    hasSentinel = false,
    requesting = false,
  } = {}) {
    return Boolean(
      wanted
      && supported
      && visibilityState === 'visible'
      && !hasSentinel
      && !requesting
    );
  }

  function releaseWakeLockSentinel(sentinel) {
    if (!sentinel || typeof sentinel.release !== 'function') return;
    try {
      const result = sentinel.release();
      if (result && typeof result.catch === 'function') {
        result.catch(() => {});
      }
    } catch {
      // Ignore release error
    }
  }

  function ensureMmcNoSleepVideo() {
    if (typeof document === 'undefined' || !document.body) return null;
    if (mmcLive.noSleepVideo) return mmcLive.noSleepVideo;
    const video = document.createElement('video');
    video.id = 'mmc-nosleep-video';
    video.muted = true;
    video.defaultMuted = true;
    video.loop = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.setAttribute('muted', '');
    video.setAttribute('loop', '');
    video.setAttribute('aria-hidden', 'true');
    video.setAttribute('tabindex', '-1');
    video.style.cssText = 'position:fixed;left:0;bottom:0;width:1px;height:1px;opacity:0.01;pointer-events:none;z-index:0;';
    const webmSource = document.createElement('source');
    webmSource.src = MMC_NOSLEEP_WEBM_SRC;
    webmSource.type = 'video/webm';
    const mp4Source = document.createElement('source');
    mp4Source.src = MMC_NOSLEEP_MP4_SRC;
    mp4Source.type = 'video/mp4';
    video.appendChild(webmSource);
    video.appendChild(mp4Source);
    document.body.appendChild(video);
    mmcLive.noSleepVideo = video;
    return video;
  }

  function startMmcNoSleepFallback() {
    if (!mmcLive.wakeLockWanted || mmcLive.wakeLockSentinel) return;
    if (getDocumentVisibilityState() !== 'visible') return;
    const video = ensureMmcNoSleepVideo();
    if (!video || !video.paused) return;
    try {
      const playResult = video.play();
      if (playResult && typeof playResult.then === 'function') {
        playResult
          .then(() => { mmcLive.noSleepPlaying = true; })
          .catch(() => { mmcLive.noSleepPlaying = false; });
      } else {
        mmcLive.noSleepPlaying = true;
      }
    } catch {
      mmcLive.noSleepPlaying = false;
    }
  }

  function stopMmcNoSleepFallback() {
    mmcLive.noSleepPlaying = false;
    const video = mmcLive.noSleepVideo;
    if (!video) return;
    try {
      if (!video.paused) video.pause();
    } catch {
      // Ignore pause error
    }
  }

  function clearMmcWakeLockRetry() {
    if (mmcLive.wakeLockRetryTimer) {
      clearTimeout(mmcLive.wakeLockRetryTimer);
      mmcLive.wakeLockRetryTimer = null;
    }
  }

  function scheduleMmcWakeLockRetry(delayMs = 600) {
    if (mmcLive.wakeLockRetryTimer || !mmcLive.wakeLockWanted) return;
    mmcLive.wakeLockRetryTimer = setTimeout(() => {
      mmcLive.wakeLockRetryTimer = null;
      if (mmcLive.wakeLockWanted) requestMmcWakeLock();
    }, delayMs);
  }

  async function requestMmcWakeLock() {
    if (!isMmcWakeLockSupported()) {
      startMmcNoSleepFallback();
      return false;
    }
    if (!shouldRequestMmcWakeLock({
      wanted: mmcLive.wakeLockWanted,
      supported: true,
      visibilityState: getDocumentVisibilityState(),
      hasSentinel: Boolean(mmcLive.wakeLockSentinel),
      requesting: mmcLive.wakeLockRequesting,
    })) {
      return Boolean(mmcLive.wakeLockSentinel);
    }
    const requestId = ++mmcLive.wakeLockRequestId;
    mmcLive.wakeLockRequesting = true;
    mmcLive.wakeLockLastAttemptMs = Date.now();
    let sentinel;
    try {
      // Called synchronously before the first await so the browser still sees
      // the user activation from the button/gesture that started the workout.
      sentinel = await navigator.wakeLock.request('screen');
    } catch {
      if (requestId === mmcLive.wakeLockRequestId) {
        mmcLive.wakeLockRequesting = false;
        startMmcNoSleepFallback();
      }
      return false;
    }
    if (requestId === mmcLive.wakeLockRequestId) {
      mmcLive.wakeLockRequesting = false;
    }
    if (requestId !== mmcLive.wakeLockRequestId || !mmcLive.wakeLockWanted || getDocumentVisibilityState() !== 'visible') {
      releaseWakeLockSentinel(sentinel);
      return false;
    }
    mmcLive.wakeLockSentinel = sentinel;
    mmcLive.wakeLockAcquiredAt = Date.now();
    clearMmcWakeLockRetry();
    stopMmcNoSleepFallback();
    if (typeof sentinel.addEventListener === 'function') {
      sentinel.addEventListener('release', () => {
        if (mmcLive.wakeLockSentinel !== sentinel) return;
        mmcLive.wakeLockSentinel = null;
        if (requestId !== mmcLive.wakeLockRequestId || !mmcLive.wakeLockWanted) return;
        // Platform released the lock while still wanted: start the silent-video
        // fallback immediately and retry once the lock had been held long enough.
        startMmcNoSleepFallback();
        if (Date.now() - mmcLive.wakeLockAcquiredAt >= 1000) {
          scheduleMmcWakeLockRetry();
        }
      });
    }
    return true;
  }

  function releaseMmcWakeLock() {
    clearMmcWakeLockRetry();
    mmcLive.wakeLockRequestId += 1;
    mmcLive.wakeLockRequesting = false;
    const sentinel = mmcLive.wakeLockSentinel;
    mmcLive.wakeLockSentinel = null;
    releaseWakeLockSentinel(sentinel);
    stopMmcNoSleepFallback();
  }

  function setMmcWakeLockWanted(wanted) {
    const next = Boolean(wanted);
    mmcLive.wakeLockWanted = next;
    if (!next) {
      releaseMmcWakeLock();
      return;
    }
    requestMmcWakeLock();
  }

  function setMmcImmersive(active) {
    const next = Boolean(active);
    if (next) {
      mmcLive.immersiveActive = true;
      if (typeof document !== 'undefined' && document.body) {
        document.body.classList.add('mmc-immersive');
      }
      setMmcWakeLockWanted(true);
    } else {
      mmcLive.immersiveActive = false;
      if (typeof document !== 'undefined' && document.body) {
        document.body.classList.remove('mmc-immersive');
      }
      setMmcWakeLockWanted(false);
    }
  }

  function sanitizeMmcConfigLocal(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const k = Number(src.kStrict);
    const hasVel = src.velocityThreshold !== null && src.velocityThreshold !== undefined && src.velocityThreshold !== '' && typeof src.velocityThreshold !== 'boolean';
    const rawVel = hasVel ? Number(src.velocityThreshold) : NaN;
    // Round to 0.05 m/s steps so the 0.05-step slider always lands on exact values.
    const velocityThreshold = Number.isFinite(rawVel)
      ? Math.round(clamp(rawVel, 0.1, 1.5) * 20) / 20
      : DEFAULT_MMC_CONFIG.velocityThreshold;
    const restLightStyle = src.restLightStyle === 'resting_off' ? 'resting_off' : 'resting_dim';
    const rawSens = Number(src.velocitySensitivity);
    const velocitySensitivity = Number.isFinite(rawSens) && rawSens >= 1 && rawSens <= 5
      ? Math.round(rawSens)
      : DEFAULT_MMC_CONFIG.velocitySensitivity;
    return {
      kStrict: Number.isFinite(k) ? Number(clamp(k, 1.5, 4.0).toFixed(1)) : DEFAULT_MMC_CONFIG.kStrict,
      phaseOrder: src.phaseOrder === 'ecc_first' ? 'ecc_first' : 'con_first',
      velocityThreshold,
      velocitySensitivity,
      restLightStyle,
    };
  }

  function syncMmcConfigControls() {
    const cfg = mmcLive.config;
    const kInput = document.getElementById('mmc-cfg-k');
    const kVal = document.getElementById('mmc-cfg-k-val');
    const conBtn = document.getElementById('mmc-cfg-order-con');
    const eccBtn = document.getElementById('mmc-cfg-order-ecc');
    const velInput = document.getElementById('mmc-cfg-vel-threshold');
    const velVal = document.getElementById('mmc-cfg-vel-threshold-val');

    if (kInput) kInput.value = String(cfg.kStrict);
    if (kVal) kVal.textContent = cfg.kStrict.toFixed(1);
    if (velInput) velInput.value = cfg.velocityThreshold.toFixed(2);
    if (velVal) velVal.textContent = `${cfg.velocityThreshold.toFixed(2)} m/s`;
    if (conBtn && eccBtn) {
      const isEcc = cfg.phaseOrder === 'ecc_first';
      conBtn.classList.toggle('is-active', !isEcc);
      conBtn.setAttribute('aria-pressed', String(!isEcc));
      eccBtn.classList.toggle('is-active', isEcc);
      eccBtn.setAttribute('aria-pressed', String(isEcc));
    }
    document.querySelectorAll('[data-rest-style]').forEach((btn) => {
      const active = btn.dataset.restStyle === cfg.restLightStyle;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    document.querySelectorAll('[data-vel-sens]').forEach((btn) => {
      const active = Number(btn.dataset.velSens) === cfg.velocitySensitivity;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    updateMmcVelMeter(mmcLive.liveVelAbs);
  }

  function setMmcSyncBadge(state, text) {
    const badge = document.getElementById('mmc-sync-badge');
    if (!badge) return;
    badge.dataset.sync = state;
    badge.textContent = text;
  }

  function hydrateMmcConfigFromBridge() {
    if (typeof window !== 'undefined' && window.BodyAutopilotBridge?.getMmcConfig) {
      mmcLive.config = sanitizeMmcConfigLocal(window.BodyAutopilotBridge.getMmcConfig());
    }
    syncMmcConfigControls();
  }

  function updateMmcVelMeter(velAbs) {
    const fill = document.getElementById('mmc-accel-fill');
    const mark = document.getElementById('mmc-accel-thresh-mark');
    const liveVal = document.getElementById('mmc-accel-live-val');
    const threshVal = document.getElementById('mmc-accel-thresh-val');
    const thresh = mmcLive.config.velocityThreshold;
    const val = Number.isFinite(velAbs) ? Math.abs(velAbs) : 0;
    const maxScale = 2.0;
    const fillPct = Math.min(100, (val / maxScale) * 100);
    const threshPct = Math.min(100, (thresh / maxScale) * 100);

    if (fill) {
      fill.style.width = `${fillPct.toFixed(1)}%`;
      fill.classList.toggle('over', val >= thresh);
    }
    if (mark) mark.style.left = `${threshPct.toFixed(1)}%`;
    if (liveVal) liveVal.textContent = `即時 ${val.toFixed(2)} m/s`;
    if (threshVal) threshVal.textContent = `門檻 ${thresh.toFixed(2)} m/s`;
  }

  function renderMmcStage() {
    const panel = document.getElementById('train-sub-mmc');
    if (!panel) return;
    const glow = document.getElementById('mmc-edge-glow');
    const topStatusText = document.getElementById('mmc-top-status-text');
    const standbyStage = document.getElementById('mmc-standby-stage');
    const activeStage = document.getElementById('mmc-active-stage');
    const summaryCard = document.getElementById('mmc-session-summary');
    const standbyControls = document.getElementById('mmc-standby-controls');
    const activeControls = document.getElementById('mmc-active-controls');
    const standbyMeta = document.getElementById('mmc-standby-meta');
    const standbyTitle = document.getElementById('mmc-standby-title');
    const standbySub = document.getElementById('mmc-standby-sub');
    const countdownNum = document.getElementById('mmc-countdown-num');
    const btnDemo = document.getElementById('mmc-btn-demo');
    const activeMeta = document.getElementById('mmc-active-meta');
    const repHero = document.getElementById('mmc-rep-hero');
    const activeSub = document.getElementById('mmc-active-sub');
    const accelWrap = document.getElementById('mmc-accel-meter-wrap');
    const btnToggleWork = document.getElementById('mmc-btn-toggle-work');

    const exerciseName = getExerciseName();
    const tpl = getCurrentExerciseMmcTemplate();
    const hasDemo = Boolean(tpl);
    const mode = mmcLive.uiMode;
    const light = resolveMmcLightState({
      mode,
      hasDemo,
      restLightStyle: mmcLive.config.restLightStyle,
    });

    panel.dataset.light = light;
    if (glow) glow.dataset.light = light;

    const isSummary = mode === 'summary';
    const isActiveScreen = mode === 'working' || mode === 'warning' || mode === 'resting';
    const isStandbyScreen = !isActiveScreen && !isSummary;

    if (standbyStage) standbyStage.hidden = !isStandbyScreen;
    if (standbyControls) standbyControls.hidden = !isStandbyScreen;
    if (activeStage) activeStage.hidden = !isActiveScreen;
    if (activeControls) activeControls.hidden = !isActiveScreen;
    if (summaryCard) summaryCard.hidden = !isSummary;

    if (isSummary) {
      if (topStatusText) topStatusText.textContent = `訓練摘要 · ${exerciseName}`;
      return;
    }

    if (isStandbyScreen) {
      const isCountdown = mode === 'countdown' && mmcLive.countdownSec > 0;
      if (countdownNum) {
        countdownNum.hidden = !isCountdown;
        if (isCountdown) countdownNum.textContent = String(mmcLive.countdownSec);
      }
      if (isCountdown) {
        if (topStatusText) topStatusText.textContent = `準備錄示範 · ${exerciseName}`;
        if (standbyMeta) standbyMeta.textContent = '3 秒視覺倒數 · 準備就位';
        if (standbyTitle) standbyTitle.textContent = '雙手就位準備錄製';
        if (standbySub) standbySub.textContent = '倒數結束後邊框轉為紅白慢閃即開始擷取示範基準。';
        if (btnDemo) btnDemo.textContent = '取消倒數';
      } else if (mode === 'recording') {
        const demoReps = mmcLive.segmentedReps.length;
        if (topStatusText) topStatusText.textContent = `錄示範中 · ${exerciseName}`;
        if (standbyMeta) standbyMeta.textContent = '紅白慢閃 · 擷取基準';
        if (standbyTitle) standbyTitle.textContent = demoReps > 0 ? `已偵測 ${demoReps} 下示範` : '正在錄製示範…';
        if (standbySub) standbySub.textContent = '請完成 2–5 下標準控制動作，結束後再按一次完成。';
        if (btnDemo) btnDemo.textContent = '完成示範';
      } else if (hasDemo) {
        if (topStatusText) topStatusText.textContent = `Ready · ${exerciseName}`;
        if (standbyMeta) standbyMeta.textContent = '紫燈長亮 · READY';
        if (standbyTitle) standbyTitle.textContent = `示範已就緒（${tpl.repCount || 0} 下）`;
        if (standbySub) standbySub.textContent = '將手機磁吸在器械上，戴手套直接按下方「開啟訓練」。';
        if (btnDemo) btnDemo.textContent = '重錄示範';
      } else {
        if (topStatusText) topStatusText.textContent = `未錄示範 · ${exerciseName}`;
        if (standbyMeta) standbyMeta.textContent = '紅燈長亮 · 未錄示範';
        if (standbyTitle) standbyTitle.textContent = '尚未錄製示範';
        if (standbySub) standbySub.textContent = '可先點「錄示範」做 2–5 下標準動作，或直接按「開啟訓練」。';
        if (btnDemo) btnDemo.textContent = '錄示範';
      }
      return;
    }

    const reps = mmcLive.setSummary?.repCount || 0;
    if (repHero) {
      repHero.textContent = String(reps);
      if (reps > mmcLive.lastRepDisplayed) {
        mmcLive.lastRepDisplayed = reps;
        repHero.classList.remove('bump');
        void repHero.offsetWidth;
        repHero.classList.add('bump');
        setTimeout(() => repHero.classList.remove('bump'), 140);
      }
    }
    if (accelWrap) accelWrap.hidden = mode === 'resting';
    updateMmcVelMeter(mmcLive.liveVelAbs);

    if (mode === 'working') {
      if (topStatusText) topStatusText.textContent = `作組中 · 第 ${mmcLive.setNum} 組 · ${exerciseName}`;
      if (activeMeta) activeMeta.textContent = `第 ${mmcLive.setNum} 組 · 進行中`;
      if (activeSub) activeSub.textContent = '專心完成動作；邊框轉為暖黃色快閃時，請放慢速度。';
      if (btnToggleWork) {
        btnToggleWork.textContent = '切換休息（結算本組）';
        btnToggleWork.classList.remove('is-resting');
      }
    } else if (mode === 'warning') {
      if (topStatusText) topStatusText.textContent = `動作太快 · 第 ${mmcLive.setNum} 組 · ${exerciseName}`;
      if (activeMeta) activeMeta.textContent = '暖黃色快閃 · 慢一點';
      if (activeSub) activeSub.textContent = `速度 ${mmcLive.liveVelAbs.toFixed(2)} ≥ 門檻 ${mmcLive.config.velocityThreshold.toFixed(2)} m/s，放慢控制`;
      if (btnToggleWork) {
        btnToggleWork.textContent = '切換休息（結算本組）';
        btnToggleWork.classList.remove('is-resting');
      }
    } else {
      if (topStatusText) topStatusText.textContent = `休息中 · 已完成 ${mmcLive.setNum} 組 · ${exerciseName}`;
      if (activeMeta) {
        activeMeta.textContent = mmcLive.config.restLightStyle === 'resting_off' ? '熄燈 · 組間休息' : '暗藍微光 · 組間休息';
      }
      if (activeSub) activeSub.textContent = '已自動結算並暫停感測，準備好直接按大按鈕開下一組';
      if (btnToggleWork) {
        btnToggleWork.textContent = `開始第 ${mmcLive.setNum + 1} 組`;
        btnToggleWork.classList.add('is-resting');
      }
    }
  }

  function setMmcLightMode(nextMode) {
    mmcLive.uiMode = nextMode;
    renderMmcStage();
  }

  function updateStandbyNotice(titleText, subText) {
    const standbyTitle = document.getElementById('mmc-standby-title');
    const standbySub = document.getElementById('mmc-standby-sub');
    if (standbyTitle) standbyTitle.textContent = titleText;
    if (standbySub) standbySub.textContent = subText;
  }

  function updateMmcExerciseLabel() {
    const hasDemo = Boolean(getCurrentExerciseMmcTemplate());
    if (mmcLive.uiMode === 'no_demo' || mmcLive.uiMode === 'ready') {
      mmcLive.uiMode = hasDemo ? 'ready' : 'no_demo';
    }
    renderMmcStage();
  }

  function updateTemplateStatusUi() {
    const templates = loadTemplates();
    const pathStatus = document.getElementById('path-template-status');
    const pathClear = document.getElementById('path-demo-clear-btn');
    if (pathStatus && pathClear) {
      if (tracker.demoMode) {
        pathStatus.textContent = '示範組錄製中…';
      } else if (templates.barpath) {
        const t = templates.barpath;
        pathStatus.textContent = `已建立 (${t.repCount} 下 · ${t.meanDurSec}s/下)`;
      } else {
        pathStatus.textContent = '尚未建立模板';
      }
      pathClear.hidden = !templates.barpath;
    }

    const mmcClear = document.getElementById('mmc-demo-clear-btn');
    const hasMmcTpl = Boolean(getCurrentExerciseMmcTemplate());
    if (mmcClear) mmcClear.hidden = !hasMmcTpl;
    if (mmcLive.uiMode === 'no_demo' || mmcLive.uiMode === 'ready') {
      mmcLive.uiMode = hasMmcTpl ? 'ready' : 'no_demo';
    }
    renderMmcStage();
  }

  function updateMmcKpis(summary) {
    const tutEl = document.getElementById('mmc-kpi-tut');
    const phasesEl = document.getElementById('mmc-kpi-phases');

    if (!summary || summary.repCount === 0) {
      if (tutEl) tutEl.textContent = '—';
      if (phasesEl) phasesEl.textContent = '—';
      return;
    }

    if (tutEl) tutEl.textContent = `${summary.activeTutSec.toFixed(1)}s / ${summary.totalSetSec.toFixed(1)}s`;
    if (phasesEl) phasesEl.textContent = `${summary.meanEstConSec.toFixed(2)}s / ${summary.meanEstEccSec.toFixed(2)}s`;
  }

  function renderMmcRepBreakdown() {
    const tbody = document.getElementById('mmc-rep-table-body');
    const drawer = document.getElementById('mmc-breakdown-drawer');
    if (!tbody) return;
    const summary = mmcLive.setSummary;
    const tpl = getCurrentExerciseMmcTemplate();
    tbody.innerHTML = '';

    if (!summary || !summary.reps || summary.reps.length === 0) {
      if (drawer) drawer.hidden = true;
      mmcLive.breakdownOpen = false;
      return;
    }

    const refDur = Number.isFinite(tpl?.meanDurSec) ? tpl.meanDurSec : summary.meanDurSec;
    summary.reps.forEach((rep, idx) => {
      const tr = document.createElement('tr');
      if (mmcLive.selectedRepIndex === idx) tr.classList.add('is-selected');

      const deltaSec = rep.durSec - refDur;
      const deltaStr = `${deltaSec >= 0 ? '+' : ''}${deltaSec.toFixed(2)}s`;
      const balPct = Math.round((rep.areaBalanceRatio || 0) * 100);

      tr.innerHTML = `
        <td>${rep.repIndex}</td>
        <td>${rep.durSec.toFixed(2)}s<span class="mmc-rep-sub">${deltaStr}</span></td>
        <td>${rep.estConSec.toFixed(2)}/${rep.estEccSec.toFixed(2)}s<span class="mmc-rep-sub">平衡 ${balPct}%</span></td>
        <td>${rep.peakPos.toFixed(2)}</td>
      `;
      tr.addEventListener('click', () => {
        mmcLive.selectedRepIndex = idx;
        if (mmcLive.viewMode !== 'scope') {
          setMmcCanvasView('template');
        }
        renderMmcRepBreakdown();
        drawMmcCanvas();
      });
      tbody.appendChild(tr);
    });

    if (drawer) drawer.hidden = false;
    mmcLive.breakdownOpen = true;
  }

  function setMmcCanvasView(mode) {
    mmcLive.viewMode = mode === 'wave' || mode === 'scope' ? mode : 'template';
    const tplBtn = document.getElementById('mmc-view-template-btn');
    const waveBtn = document.getElementById('mmc-view-wave-btn');
    const scopeBtn = document.getElementById('mmc-view-scope-btn');
    const pairs = [
      [tplBtn, mmcLive.viewMode === 'template'],
      [waveBtn, mmcLive.viewMode === 'wave'],
      [scopeBtn, mmcLive.viewMode === 'scope'],
    ];
    for (const [btn, active] of pairs) {
      if (!btn) continue;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }
    drawMmcCanvas();
  }

  function drawTemplateShapeCanvas(canvas, ctx) {
    const { width, height } = canvas;
    const tpl = getCurrentExerciseMmcTemplate();
    const padL = 30;
    const padR = 12;
    const padT = 32;
    const padB = 24;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);

    if (!tpl || !Array.isArray(tpl.mu) || !Array.isArray(tpl.mu[0])) {
      ctx.fillStyle = '#7D8897';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('尚無模板 — 請點擊「錄製模板」建立動作波形，或切換「即時波形 / 示波器觸發」', width / 2, height / 2);
      ctx.textAlign = 'left';
      return;
    }

    const mu = tpl.mu[0];
    const sigma = (tpl.sigma && tpl.sigma[0]) || mu.map(() => 0.45);
    const M = mu.length;
    const k = mmcLive.config.kStrict;

    const reps = mmcLive.setSummary?.reps || [];
    const activeIdx = mmcLive.selectedRepIndex !== null && reps[mmcLive.selectedRepIndex]
      ? mmcLive.selectedRepIndex
      : (reps.length > 0 ? reps.length - 1 : -1);
    const activeRep = activeIdx >= 0 ? reps[activeIdx] : null;

    // Compute Y bounds across corridor and active rep
    let yMin = -2.2;
    let yMax = 2.2;
    for (let i = 0; i < M; i += 1) {
      const hi = mu[i] + k * sigma[i];
      const lo = mu[i] - k * sigma[i];
      if (hi > yMax) yMax = hi;
      if (lo < yMin) yMin = lo;
      if (activeRep?.alignedA && Number.isFinite(activeRep.alignedA[i])) {
        if (activeRep.alignedA[i] > yMax) yMax = activeRep.alignedA[i];
        if (activeRep.alignedA[i] < yMin) yMin = activeRep.alignedA[i];
      }
    }
    const ySpan = Math.max(1.5, yMax - yMin);
    yMin -= ySpan * 0.08;
    yMax += ySpan * 0.08;

    const xAt = (i) => padL + (i / Math.max(1, M - 1)) * plotW;
    const yAt = (v) => padT + ((yMax - v) / (yMax - yMin)) * plotH;

    // Subtle shaded estimated concentric / eccentric zones (explicitly labeled as single-IMU estimate)
    const phaseOrder = mmcLive.config.phaseOrder || tpl.phaseOrder || 'con_first';
    const splitRatio = clamp(
      Number.isFinite(activeRep?.phaseSplitRatio) ? activeRep.phaseSplitRatio : (tpl.meanPhaseSplitRatio || 0.5),
      0.1,
      0.9
    );
    const splitX = padL + splitRatio * plotW;
    const phase1IsCon = phaseOrder !== 'ecc_first';

    ctx.fillStyle = phase1IsCon ? 'rgba(15, 122, 82, 0.06)' : 'rgba(37, 99, 235, 0.06)';
    ctx.fillRect(padL, padT, splitX - padL, plotH);
    ctx.fillStyle = phase1IsCon ? 'rgba(37, 99, 235, 0.06)' : 'rgba(15, 122, 82, 0.06)';
    ctx.fillRect(splitX, padT, padL + plotW - splitX, plotH);

    // Phase split divider
    ctx.save();
    ctx.strokeStyle = 'rgba(16, 21, 27, 0.14)';
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(splitX, padT);
    ctx.lineTo(splitX, padT + plotH);
    ctx.stroke();
    ctx.restore();

    // Phase zone labels
    ctx.font = '10px sans-serif';
    ctx.fillStyle = '#515C6B';
    ctx.textAlign = 'center';
    ctx.fillText(phase1IsCon ? '估算發力' : '估算離心', (padL + splitX) / 2, padT + 12);
    ctx.fillText(phase1IsCon ? '估算離心' : '估算發力', (splitX + padL + plotW) / 2, padT + 12);
    ctx.textAlign = 'left';

    // Zero reference line
    if (yMin < 0 && yMax > 0) {
      const y0 = yAt(0);
      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, y0);
      ctx.lineTo(padL + plotW, y0);
      ctx.stroke();
    }

    // Translucent μ ± kσ corridor polygon
    ctx.beginPath();
    for (let i = 0; i < M; i += 1) {
      const x = xAt(i);
      const y = yAt(mu[i] + k * sigma[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    for (let i = M - 1; i >= 0; i -= 1) {
      ctx.lineTo(xAt(i), yAt(mu[i] - k * sigma[i]));
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(15, 122, 82, 0.14)';
    ctx.fill();

    // Solid μ centerline
    ctx.beginPath();
    for (let i = 0; i < M; i += 1) {
      const x = xAt(i);
      const y = yAt(mu[i]);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = '#64748B';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Latest / selected rep alignedA curve (single neutral accent color)
    if (activeRep?.alignedA && activeRep.alignedA.length === M) {
      const aligned = activeRep.alignedA;
      ctx.strokeStyle = '#0F7A52';
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 0; i < M; i += 1) {
        const x = xAt(i);
        const y = yAt(aligned[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // Top-left metadata & axis labels
    ctx.fillStyle = '#515C6B';
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'left';
    const repLabel = activeRep
      ? `第 ${activeRep.repIndex} 下 · 走廊 μ±${k.toFixed(1)}σ（單 IMU 估算）`
      : `模板走廊 μ±${k.toFixed(1)}σ（單 IMU 估算）`;
    ctx.fillText(repLabel, 8, 18);

    ctx.fillStyle = '#7D8897';
    ctx.fillText('0%', padL, height - 7);
    ctx.textAlign = 'center';
    ctx.fillText('50%', padL + plotW / 2, height - 7);
    ctx.textAlign = 'right';
    ctx.fillText('100%', padL + plotW, height - 7);
    ctx.textAlign = 'left';
    ctx.fillText('+z', 8, padT + 10);
    ctx.fillText('-z', 8, padT + plotH);
  }

  function drawRealtimeWaveCanvas(canvas, ctx) {
    const { width, height } = canvas;
    const s = mmcLive.dsp;
    const R = s.range;
    const padT = 32;
    const padB = 18;
    const plotH = height - padT - padB;
    const yAt = (v) => padT + (plotH * 0.5) * (1 - clamp(v, -R, R) / R);

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);

    const yZero = yAt(0);
    ctx.strokeStyle = '#D5DCE4';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, yZero);
    ctx.lineTo(width, yZero);
    ctx.stroke();

    ctx.fillStyle = '#515C6B';
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`+${R.toFixed(1)} m/s²`, 8, 18);
    ctx.fillText('0', 8, yZero - 3);
    ctx.fillText(`-${R.toFixed(1)} m/s²`, 8, height - 6);

    if (s.buf.length < 2) {
      ctx.fillStyle = '#7D8897';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      const emptyWaveMsg = mmcLive.demoPhase === 'demo_recording'
        ? '感測器已啟動，請開始做 2–5 下標準動作…'
        : '點擊「開始訓練」或「錄製模板」顯示主軸加速度即時波形';
      ctx.fillText(emptyWaveMsg, width / 2, yZero - 10);
      ctx.textAlign = 'left';
      return;
    }

    ctx.strokeStyle = '#0F7A52';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < s.buf.length; i += 1) {
      const x = (i / (MOTION_BUF_MAX - 1)) * width;
      const y = yAt(s.buf[i].aDom);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  function updateMmcScopeTrigger(currSample) {
    const sc = mmcLive.scope;
    const s = mmcLive.dsp;
    const tpl = getCurrentExerciseMmcTemplate();
    const thresh = Math.max(0.35, 3.5 * s.sigmaNoise);
    const windowSec = tpl?.periodSec ? clamp(tpl.periodSec * 1.15, 1.5, 5.0) : 2.5;
    sc.triggerLevel = thresh;
    sc.windowSec = windowSec;

    const raw = mmcLive.rawSamples;
    const prev = raw.length >= 2 ? raw[raw.length - 2] : null;

    if (!sc.armed && currSample.aDom < 0.4 * thresh) {
      sc.armed = true;
    }

    const canTrigger = sc.armed
      && prev
      && prev.aDom < thresh
      && currSample.aDom >= thresh
      && (currSample.tSec - sc.lastTriggerT >= sc.holdoffSec);

    if (canTrigger) {
      if (sc.activeSweep.length >= 2) {
        sc.prevSweeps.push(sc.activeSweep);
        if (sc.prevSweeps.length > 2) sc.prevSweeps.shift();
      }
      sc.armed = false;
      sc.lastTriggerT = currSample.tSec;
      sc.triggerT = currSample.tSec;

      const minT = currSample.tSec - sc.preTriggerSec;
      const sweep = [];
      for (let i = raw.length - 1; i >= 0; i -= 1) {
        if (raw[i].tSec < minT) break;
        sweep.push({ dt: raw[i].tSec - currSample.tSec, aDom: raw[i].aDom });
      }
      sweep.reverse();
      sc.activeSweep = sweep;
    } else if (sc.triggerT !== null) {
      const relT = currSample.tSec - sc.triggerT;
      if (relT <= sc.windowSec) {
        sc.activeSweep.push({ dt: relT, aDom: currSample.aDom });
      } else {
        sc.triggerT = null;
      }
    }
  }

  function repSliceToScopeSweep(rep, preTriggerSec) {
    const slice = rep?.slice;
    if (!Array.isArray(slice) || slice.length < 2) return [];
    const t0 = slice[0].tSec;
    const sweep = [];
    const raw = mmcLive.rawSamples;
    if (Array.isArray(raw) && raw.length > 0 && preTriggerSec > 0) {
      const minT = t0 - preTriggerSec;
      for (let i = 0; i < raw.length; i += 1) {
        const pt = raw[i];
        if (pt.tSec >= minT && pt.tSec < t0) {
          sweep.push({ dt: pt.tSec - t0, aDom: pt.aDom });
        }
      }
    }
    for (let i = 0; i < slice.length; i += 1) {
      sweep.push({ dt: slice[i].tSec - t0, aDom: slice[i].aDom });
    }
    return sweep;
  }

  function drawOscilloscopeCanvas(canvas, ctx) {
    const { width, height } = canvas;
    const sc = mmcLive.scope;
    const padL = 34;
    const padR = 12;
    const padT = 32;
    const padB = 24;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);

    const isPostInspect = !mmcLive.motionListening && mmcLive.segmentedReps.length > 0;
    let activeSweep = sc.activeSweep;
    let ghostSweeps = sc.prevSweeps;
    let activeRepIdx = -1;
    let tMin = -sc.preTriggerSec;
    let tMax = sc.windowSec;
    const triggerLevel = sc.triggerLevel;

    if (isPostInspect) {
      const reps = mmcLive.segmentedReps;
      activeRepIdx = mmcLive.selectedRepIndex !== null && reps[mmcLive.selectedRepIndex]
        ? mmcLive.selectedRepIndex
        : reps.length - 1;
      activeSweep = repSliceToScopeSweep(reps[activeRepIdx], sc.preTriggerSec);
      ghostSweeps = [];
      for (let i = Math.max(0, activeRepIdx - 2); i < activeRepIdx; i += 1) {
        const gs = repSliceToScopeSweep(reps[i], sc.preTriggerSec);
        if (gs.length >= 2) ghostSweeps.push(gs);
      }
      let maxDt = 0;
      for (const sw of [...ghostSweeps, activeSweep]) {
        for (let i = 0; i < sw.length; i += 1) {
          if (sw[i].dt > maxDt) maxDt = sw[i].dt;
        }
      }
      tMax = Math.max(sc.windowSec, maxDt * 1.05, 1.5);
    }

    let maxAbs = Math.max(1.25, mmcLive.dsp.range, triggerLevel * 1.6);
    for (const sw of [...ghostSweeps, activeSweep]) {
      for (let i = 0; i < sw.length; i += 1) {
        const av = Math.abs(sw[i].aDom);
        if (av * 1.15 > maxAbs) maxAbs = av * 1.15;
      }
    }
    const R = maxAbs;
    const xAt = (dt) => padL + ((dt - tMin) / Math.max(0.1, tMax - tMin)) * plotW;
    const yAt = (v) => padT + (plotH * 0.5) * (1 - clamp(v, -R, R) / R);

    // Zero reference line
    const yZero = yAt(0);
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL, yZero);
    ctx.lineTo(padL + plotW, yZero);
    ctx.stroke();

    // Dashed trigger-level horizontal line
    const yTrig = yAt(triggerLevel);
    ctx.save();
    ctx.strokeStyle = '#D97706';
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(padL, yTrig);
    ctx.lineTo(padL + plotW, yTrig);
    ctx.stroke();
    ctx.restore();

    // Vertical t=0 trigger crosshair
    const xZero = xAt(0);
    ctx.save();
    ctx.strokeStyle = 'rgba(16, 21, 27, 0.28)';
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(xZero, padT);
    ctx.lineTo(xZero, padT + plotH);
    ctx.stroke();
    ctx.restore();

    const drawTrace = (sweep, strokeStyle, lineWidth) => {
      if (!sweep || sweep.length < 2) return;
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = lineWidth;
      ctx.lineCap = 'round';
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < sweep.length; i += 1) {
        const pt = sweep[i];
        if (pt.dt < tMin || pt.dt > tMax) continue;
        const x = xAt(pt.dt);
        const y = yAt(pt.aDom);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      if (started) ctx.stroke();
    };

    const hasAnyTrace = (activeSweep && activeSweep.length >= 2) || ghostSweeps.length > 0;
    if (!hasAnyTrace) {
      ctx.fillStyle = '#7D8897';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      const emptyMsg = mmcLive.motionListening
        ? `等待上升沿觸發（門檻 ${triggerLevel.toFixed(2)} m/s²）…`
        : '點擊「開始訓練」後將以示波器觸發對齊每下波形';
      ctx.fillText(emptyMsg, padL + plotW / 2, yZero - 10);
      ctx.textAlign = 'left';
    } else {
      // Ghost persistence traces (oldest faintest)
      ghostSweeps.forEach((gs, i) => {
        const alpha = ghostSweeps.length === 1 ? 0.28 : (i === 0 ? 0.16 : 0.30);
        drawTrace(gs, `rgba(15, 122, 82, ${alpha})`, 1.6);
      });
      drawTrace(activeSweep, '#0F7A52', 2.4);
    }

    // Metadata & axis labels
    ctx.fillStyle = '#515C6B';
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'left';
    const headerLabel = isPostInspect
      ? `第 ${activeRepIdx + 1} 下 · 示波器觸發（門檻 ${triggerLevel.toFixed(2)} m/s²）`
      : `示波器觸發 · 門檻 ${triggerLevel.toFixed(2)} m/s² · 視窗 ${tMax.toFixed(1)}s`;
    ctx.fillText(headerLabel, 8, 18);

    ctx.fillStyle = '#D97706';
    ctx.textAlign = 'right';
    ctx.fillText(`Trig ${triggerLevel.toFixed(2)}`, padL + plotW, Math.max(padT + 10, yTrig - 4));

    ctx.fillStyle = '#7D8897';
    ctx.textAlign = 'left';
    ctx.fillText(`+${R.toFixed(1)}`, 4, padT + 9);
    ctx.fillText('0', 14, yZero + 3);
    ctx.fillText(`-${R.toFixed(1)}`, 4, padT + plotH);

    ctx.fillText(`${tMin.toFixed(2)}s`, padL, height - 7);
    ctx.textAlign = 'center';
    ctx.fillText('0s', xZero, height - 7);
    ctx.textAlign = 'right';
    ctx.fillText(`+${tMax.toFixed(1)}s`, padL + plotW, height - 7);
    ctx.textAlign = 'left';
  }

  function drawMmcCanvas() {
    const canvas = document.getElementById('mmc-motion-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (mmcLive.viewMode === 'wave') {
      drawRealtimeWaveCanvas(canvas, ctx);
    } else if (mmcLive.viewMode === 'scope') {
      drawOscilloscopeCanvas(canvas, ctx);
    } else {
      drawTemplateShapeCanvas(canvas, ctx);
    }
  }

  function resetMmcSession() {
    mmcLive.postSet = false;
    mmcLive.breakdownOpen = false;
    mmcLive.selectedRepIndex = null;
    mmcLive.rawSamples = [];
    mmcLive.segmentedReps = [];
    mmcLive.repFeatures = [];
    mmcLive.setSummary = null;
    mmcLive.lastDspEvalMs = 0;
    mmcLive.liveVelAbs = 0;
    mmcLive.lastRepDisplayed = 0;
    mmcLive.dsp = createInertialState();
    mmcLive.scope = createScopeState();
    updateMmcKpis(null);
    renderMmcRepBreakdown();
    renderMmcStage();
    drawMmcCanvas();
  }

  function analyzeSegmentedRepsAndRender(isFinal = false) {
    if (!window.SignalTemplate) return;
    const tpl = getCurrentExerciseMmcTemplate();
    const cfg = mmcLive.config;
    const reps = mmcLive.segmentedReps;

    if (!reps || reps.length === 0) {
      mmcLive.repFeatures = [];
      mmcLive.setSummary = null;
      updateMmcKpis(null);
      renderMmcRepBreakdown();
      renderMmcStage();
      drawMmcCanvas();
      return;
    }

    const analyzed = reps
      .map((r) => window.SignalTemplate.alignMmcRepToTemplate(r, tpl, cfg))
      .filter(Boolean);

    mmcLive.repFeatures = analyzed;
    const summary = window.SignalTemplate.summarizeMmcSetKinematics(analyzed, tpl, cfg);
    mmcLive.setSummary = summary;
    if (mmcLive.selectedRepIndex !== null && mmcLive.selectedRepIndex >= summary.reps.length) {
      mmcLive.selectedRepIndex = summary.reps.length - 1;
    }

    updateMmcKpis(summary);
    renderMmcRepBreakdown();
    renderMmcStage();
    drawMmcCanvas();
  }

  function evaluateMmcLive(includeTrailing = false) {
    if (!window.SignalTemplate || mmcLive.rawSamples.length < 35) return;
    const demoActive = isMmcDemoMode();
    const tpl = !demoActive ? getCurrentExerciseMmcTemplate() : null;
    const seg = window.SignalTemplate.trimAndSegmentMmc(mmcLive.rawSamples, mmcLive.dsp.sigmaNoise, {
      periodHintSec: tpl?.periodSec,
    });
    const latestSampleT = mmcLive.rawSamples[mmcLive.rawSamples.length - 1]?.tSec ?? 0;
    const lastRep = seg.reps[seg.reps.length - 1];
    const lastRepEndT = lastRep?.slice?.[lastRep.slice.length - 1]?.tSec ?? Infinity;
    const trailingSettled = Boolean(lastRep && (latestSampleT - lastRepEndT >= 0.35));
    const readyCount = (includeTrailing || trailingSettled)
      ? seg.reps.length
      : Math.max(0, seg.reps.length - 1);
    mmcLive.segmentedReps = seg.reps.slice(0, readyCount);

    if (demoActive) {
      renderMmcStage();
      drawMmcCanvas();
      return;
    }
    analyzeSegmentedRepsAndRender(includeTrailing);
  }

  function ingestAccelerationSample(ax, ay, az, hasLinearAcc, nowMs, totalVec = null, sensorOpts = null) {
    const s = mmcLive.dsp;
    const tSec = nowMs / 1000;
    const opts = sensorOpts
      ? {
          gyro: sensorOpts.gyro || null,
          intervalSec: Number.isFinite(sensorOpts.intervalSec) ? sensorOpts.intervalSec : null,
        }
      : null;
    const out = stepInertialSample(s, ax, ay, az, hasLinearAcc, tSec, mmcLive.config.velocitySensitivity, opts);

    const liveVel = Number.isFinite(out.vDom) ? Math.abs(out.vDom) : 0;
    mmcLive.liveVelAbs = liveVel;
    if (mmcLive.uiMode === 'working' || mmcLive.uiMode === 'warning') {
      const nextLight = evaluateWarningLight(out.vDom, mmcLive.config.velocityThreshold);
      if (nextLight !== mmcLive.uiMode) {
        setMmcLightMode(nextLight);
      } else {
        updateMmcVelMeter(liveVel);
      }
    }

    const sample = {
      tSec,
      ax: totalVec ? totalVec.ax : ax,
      ay: totalVec ? totalVec.ay : ay,
      az: totalVec ? totalVec.az : az,
      aDom: s.aDom,
      jerk: s.jerk,
    };
    mmcLive.rawSamples.push(sample);
    if (mmcLive.rawSamples.length > 3600) mmcLive.rawSamples.shift();

    updateMmcScopeTrigger(sample);

    if (nowMs - mmcLive.lastDspEvalMs >= 350) {
      mmcLive.lastDspEvalMs = nowMs;
      evaluateMmcLive(false);
    }

    if (mmcLive.viewMode === 'wave' || mmcLive.viewMode === 'scope') {
      drawMmcCanvas();
    }
  }

  function cancelMmcDemoCountdown() {
    if (mmcLive.countdownTimer) {
      clearInterval(mmcLive.countdownTimer);
      mmcLive.countdownTimer = null;
    }
    mmcLive.countdownSec = 0;
    const countdownEl = document.getElementById('mmc-countdown-num');
    if (countdownEl) countdownEl.hidden = true;
    if (mmcLive.uiMode === 'countdown') {
      setMmcLightMode(getCurrentExerciseMmcTemplate() ? 'ready' : 'no_demo');
    }
  }

  function stopMotionTracking() {
    cancelMmcDemoCountdown();
    if (mmcLive.motionHandler) {
      window.removeEventListener('devicemotion', mmcLive.motionHandler);
      mmcLive.motionHandler = null;
    }
    if (mmcLive.motionSimTimer) {
      clearInterval(mmcLive.motionSimTimer);
      mmcLive.motionSimTimer = null;
    }
    mmcLive.motionListening = false;
    if (typeof document !== 'undefined' && document.body) {
      document.body.classList.remove('is-sensing');
    }
  }

  function autoSaveCurrentMmcSet() {
    const summary = mmcLive.setSummary;
    const reps = summary?.repCount || 0;
    if (!shouldAutoSaveMmcSet({ reps, alreadySaved: mmcLive.setSaved })) {
      return false;
    }
    mmcLive.setSaved = true;
    const exerciseName = getExerciseName();
    const sets = loadTrainSets();
    const repsDetail = (summary?.reps || []).map((r) => ({
      repIndex: r.repIndex,
      durSec: r.durSec,
      estConSec: r.estConSec,
      estEccSec: r.estEccSec,
      areaBalanceRatio: r.areaBalanceRatio,
      peakPos: r.peakPos,
      peakNeg: r.peakNeg,
    }));

    sets.unshift({
      type: 'mmc',
      mode: 'motion',
      createdAt: new Date().toISOString(),
      exercise: exerciseName,
      reps,
      activeTutSec: summary?.activeTutSec ?? 0,
      totalSetSec: summary?.totalSetSec ?? 0,
      meanDurSec: summary?.meanDurSec ?? 0,
      meanEstConSec: summary?.meanEstConSec ?? 0,
      meanEstEccSec: summary?.meanEstEccSec ?? 0,
      repsDetail,
      summary: `TUT ${(summary.activeTutSec || 0).toFixed(1)}s / ${(summary.totalSetSec || 0).toFixed(1)}s · 估算發力/離心 ${(summary.meanEstConSec || 0).toFixed(2)}/${(summary.meanEstEccSec || 0).toFixed(2)}s`,
    });
    saveTrainSets(sets);
    renderTrainSets();

    mmcLive.sessionStats.sets += 1;
    mmcLive.sessionStats.reps += reps;
    mmcLive.sessionStats.activeTutSec += Number(summary.activeTutSec || 0);
    return true;
  }

  function finishActiveMmcSet() {
    stopMotionTracking();
    if (isMmcDemoMode()) return;
    mmcLive.postSet = true;
    evaluateMmcLive(true);
    autoSaveCurrentMmcSet();
    setMmcLightMode('resting');
  }

  async function ensureMotionPermission() {
    if (typeof window === 'undefined' || !('DeviceMotionEvent' in window)) {
      updateStandbyNotice('不支援感測', '此裝置無加速度計，請點右上「⚙️」使用模擬測試');
      toast('此裝置無加速度計，請點右上「⚙️」使用模擬測試。');
      return false;
    }
    try {
      if (typeof DeviceMotionEvent.requestPermission === 'function') {
        const perm = await DeviceMotionEvent.requestPermission();
        if (perm !== 'granted') {
          updateStandbyNotice('未授權動作感測', '需要動作感測權限才能讀取加速度計');
          toast('需要動作感測權限才能讀取加速度計。');
          return false;
        }
      }
      return true;
    } catch (err) {
      updateStandbyNotice('授權失敗', `無法取得動作感測權限（${err?.message || '未知錯誤'}）`);
      toast(`無法取得動作感測權限（${err?.message || '未知錯誤'}）`);
      return false;
    }
  }

  function resolveMotionEventSample(ev, sensorSource = null) {
    const lin = ev && ev.acceleration ? ev.acceleration : null;
    const grav = ev && ev.accelerationIncludingGravity ? ev.accelerationIncludingGravity : null;
    const linOk = Boolean(
      lin
      && Number.isFinite(lin.x)
      && Number.isFinite(lin.y)
      && Number.isFinite(lin.z)
    );
    const gravOk = Boolean(
      grav
      && Number.isFinite(grav.x)
      && Number.isFinite(grav.y)
      && Number.isFinite(grav.z)
    );

    let nextSource = (sensorSource === 'linear' || sensorSource === 'gravity') ? sensorSource : null;
    if (nextSource === null) {
      if (linOk) nextSource = 'linear';
      else if (gravOk) nextSource = 'gravity';
    }

    let ax;
    let ay;
    let az;
    let hasLinearAcc;
    if (nextSource === 'linear') {
      if (!linOk) return { valid: false, sensorSource: nextSource };
      ax = lin.x;
      ay = lin.y;
      az = lin.z;
      hasLinearAcc = true;
    } else if (nextSource === 'gravity') {
      if (!gravOk) return { valid: false, sensorSource: nextSource };
      ax = grav.x;
      ay = grav.y;
      az = grav.z;
      hasLinearAcc = false;
    } else {
      return { valid: false, sensorSource: null };
    }

    const totalVec = gravOk ? { ax: grav.x, ay: grav.y, az: grav.z } : { ax, ay, az };
    const rr = ev && ev.rotationRate ? ev.rotationRate : null;
    const gyro = (
      rr
      && Number.isFinite(rr.beta)
      && Number.isFinite(rr.gamma)
      && Number.isFinite(rr.alpha)
    )
      ? { x: rr.beta * DEG_TO_RAD, y: rr.gamma * DEG_TO_RAD, z: rr.alpha * DEG_TO_RAD }
      : null;

    let intervalSec = null;
    if (ev && Number.isFinite(ev.interval) && ev.interval > 0) {
      const cand = ev.interval > 1 ? ev.interval / 1000 : ev.interval;
      if (cand >= 0.001 && cand <= 0.25) {
        intervalSec = cand;
      }
    }

    return {
      valid: true,
      sensorSource: nextSource,
      ax,
      ay,
      az,
      hasLinearAcc,
      totalVec,
      gyro,
      intervalSec,
    };
  }

  async function startMotionSensor({ skipPermission = false } = {}) {
    stopMotionTracking();
    if (!skipPermission) {
      const granted = await ensureMotionPermission();
      if (!granted) return false;
    } else if (typeof window === 'undefined' || !('DeviceMotionEvent' in window)) {
      updateStandbyNotice('不支援感測', '此裝置無加速度計，請點右上「⚙️」使用模擬測試');
      return false;
    }

    resetMmcSession();
    mmcLive.dsp.sensorSource = null;
    mmcLive.motionListening = true;
    if (typeof document !== 'undefined' && document.body) {
      document.body.classList.add('is-sensing');
    }

    mmcLive.motionHandler = (ev) => {
      const sample = resolveMotionEventSample(ev, mmcLive.dsp.sensorSource);
      mmcLive.dsp.sensorSource = sample.sensorSource;
      if (!sample.valid) return;
      ingestAccelerationSample(
        sample.ax,
        sample.ay,
        sample.az,
        sample.hasLinearAcc,
        performance.now(),
        sample.totalVec,
        { gyro: sample.gyro, intervalSec: sample.intervalSec }
      );
    };
    window.addEventListener('devicemotion', mmcLive.motionHandler);
    return true;
  }

  function openMmcSettingsDrawer() {
    const drawer = document.getElementById('mmc-settings-drawer');
    const btn = document.getElementById('mmc-settings-btn');
    if (!drawer) return;
    drawer.hidden = false;
    if (btn) btn.setAttribute('aria-expanded', 'true');
    syncMmcConfigControls();
    renderMmcRepBreakdown();
    drawMmcCanvas();
  }

  function closeMmcSettingsDrawer() {
    const drawer = document.getElementById('mmc-settings-drawer');
    const btn = document.getElementById('mmc-settings-btn');
    if (drawer) drawer.hidden = true;
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  function startMotionSimulation(scenario) {
    closeMmcSettingsDrawer();
    cancelMmcDemoCountdown();
    stopMotionTracking();
    resetMmcSession();
    if (!isMmcDemoMode()) {
      if (mmcLive.uiMode !== 'resting' && mmcLive.uiMode !== 'working' && mmcLive.uiMode !== 'warning') {
        mmcLive.setNum = 1;
        mmcLive.sessionStats = { sets: 0, reps: 0, activeTutSec: 0 };
      }
      mmcLive.setSaved = false;
      setMmcImmersive(true);
      setMmcLightMode('working');
    }
    mmcLive.motionListening = true;
    if (typeof document !== 'undefined' && document.body) {
      document.body.classList.add('is-sensing');
    }

    const startMs = performance.now();
    const durationSec = scenario === 'eccentric_fast' ? 9.2 : 11.4;
    const repIdxRef = { current: 0 };

    mmcLive.motionSimTimer = setInterval(() => {
      const nowMs = performance.now();
      const tSec = (nowMs - startMs) / 1000;
      if (tSec > durationSec) {
        if (isMmcDemoMode()) {
          stopMotionTracking();
          evaluateMmcLive(true);
        } else {
          finishActiveMmcSet();
        }
        return;
      }
      const [ax, ay, az] = generateSimulatedAccelSample(scenario, tSec, repIdxRef);
      ingestAccelerationSample(ax, ay, az, true, nowMs);
    }, 25);
  }

  async function startMmcDemoRecording() {
    cancelMmcDemoCountdown();
    setMmcWakeLockWanted(true);
    const permitted = await ensureMotionPermission();
    if (!permitted) {
      setMmcWakeLockWanted(false);
      return;
    }

    mmcLive.countdownSec = 3;
    setMmcLightMode('countdown');

    mmcLive.countdownTimer = setInterval(async () => {
      mmcLive.countdownSec -= 1;
      if (mmcLive.countdownSec > 0) {
        const countdownEl = document.getElementById('mmc-countdown-num');
        if (countdownEl) countdownEl.textContent = String(mmcLive.countdownSec);
        return;
      }
      clearInterval(mmcLive.countdownTimer);
      mmcLive.countdownTimer = null;
      mmcLive.countdownSec = 0;
      const countdownEl = document.getElementById('mmc-countdown-num');
      if (countdownEl) countdownEl.hidden = true;

      mmcLive.demoPhase = 'demo_recording';
      setMmcCanvasView('wave');
      setMmcLightMode('recording');
      const ok = await startMotionSensor({ skipPermission: true });
      if (!ok) {
        mmcLive.demoPhase = 'idle';
        setMmcLightMode(getCurrentExerciseMmcTemplate() ? 'ready' : 'no_demo');
        setMmcWakeLockWanted(false);
        return;
      }
      updateTemplateStatusUi();
    }, 1000);
  }

  function finishMmcDemoRecording() {
    stopMotionTracking();
    setMmcWakeLockWanted(false);

    if (!window.SignalTemplate) {
      mmcLive.demoPhase = 'idle';
      setMmcLightMode(getCurrentExerciseMmcTemplate() ? 'ready' : 'no_demo');
      updateTemplateStatusUi();
      return;
    }
    const seg = window.SignalTemplate.trimAndSegmentMmc(mmcLive.rawSamples, mmcLive.dsp.sigmaNoise);
    if (seg.reps.length === 0) {
      mmcLive.demoPhase = 'idle';
      setMmcCanvasView(getCurrentExerciseMmcTemplate() ? 'template' : 'wave');
      setMmcLightMode(getCurrentExerciseMmcTemplate() ? 'ready' : 'no_demo');
      updateTemplateStatusUi();
      updateStandbyNotice('偵測不足', '未偵測到完整反覆次數，請再點擊「錄示範」重試');
      toast('未偵測到完整反覆次數，請再點擊「錄示範」重試。');
      return;
    }

    mmcLive.demoPhase = 'idle';
    const tpl = window.SignalTemplate.buildMmcTemplate(seg.reps, {
      phaseOrder: mmcLive.config.phaseOrder,
      periodSec: seg.periodSec,
      pcaAxis: seg.pcaAxis,
    });
    saveCurrentExerciseMmcTemplate(tpl);
    resetMmcSession();
    setMmcCanvasView('template');
    setMmcLightMode('ready');
    updateTemplateStatusUi();

    const trimmedPct = Math.round((1 - seg.trimSummary.keptSamples / Math.max(1, seg.trimSummary.totalSamples)) * 100);
    const dropMsg = seg.trimSummary.droppedEdgeReps > 0 ? `（剔除 ${seg.trimSummary.droppedEdgeReps} 段邊界雜訊）` : '';
    const periodNote = seg.periodSec ? ` · 週期 ${seg.periodSec}s` : '';
    toast(`已裁減 ${trimmedPct}% 前後空白${dropMsg}，擷取 ${tpl.repCount} 下${periodNote}建立肌肉念動模板！`);
  }

  async function startMmcWorkoutSession() {
    cancelMmcDemoCountdown();
    if (isMmcDemoMode()) {
      mmcLive.demoPhase = 'idle';
    }
    mmcLive.setNum = 1;
    mmcLive.setSaved = false;
    mmcLive.liveVelAbs = 0;
    resetVelocityState(mmcLive.dsp);
    mmcLive.lastRepDisplayed = 0;
    mmcLive.sessionStats = { sets: 0, reps: 0, activeTutSec: 0 };

    // Enter immersive mode + request Wake Lock synchronously while the click's
    // transient user activation is still valid (iOS consumes it in the permission await).
    setMmcImmersive(true);
    const ok = await startMotionSensor();
    if (!ok) {
      setMmcImmersive(false);
      return;
    }
    setMmcLightMode('working');
  }

  async function toggleMmcWorkRest() {
    if (mmcLive.uiMode === 'resting') {
      mmcLive.setNum += 1;
      mmcLive.setSaved = false;
      mmcLive.liveVelAbs = 0;
      resetVelocityState(mmcLive.dsp);
      mmcLive.lastRepDisplayed = 0;
      const ok = await startMotionSensor();
      if (ok) { setMmcLightMode('working'); }
      return;
    }
    stopMotionTracking();
    mmcLive.postSet = true;
    evaluateMmcLive(true);
    autoSaveCurrentMmcSet();
    setMmcLightMode('resting');
  }

  function endMmcWorkoutSession() {
    const wasWorking = mmcLive.uiMode === 'working' || mmcLive.uiMode === 'warning';
    stopMotionTracking();
    if (wasWorking) {
      mmcLive.postSet = true;
      evaluateMmcLive(true);
      autoSaveCurrentMmcSet();
    }
    setMmcImmersive(false);

    const exEl = document.getElementById('mmc-summary-exercise');
    const setsEl = document.getElementById('mmc-summary-sets');
    const repsEl = document.getElementById('mmc-summary-reps');
    const tutEl = document.getElementById('mmc-summary-tut');
    if (exEl) exEl.textContent = getExerciseName();
    if (setsEl) setsEl.textContent = `${mmcLive.sessionStats.sets} 組`;
    if (repsEl) repsEl.textContent = `${mmcLive.sessionStats.reps} 下`;
    if (tutEl) tutEl.textContent = `${mmcLive.sessionStats.activeTutSec.toFixed(1)}s`;

    setMmcLightMode('summary');
  }

  function renderMmcModule() {
    updateMmcExerciseLabel();
    hydrateMmcConfigFromBridge();
    updateTemplateStatusUi();
    renderMmcStage();
    drawMmcCanvas();
  }

  // ---------- Module 1: Free-Weight Bar Path Tracker + Decayed Mean Centerline + Accel Color + GIF Archive ----------
  const TRAIL_DECAY_MS = 4500;
  const CENTERLINE_TAU_SEC = 3.5;
  const GIF_W = 380;
  const GIF_H = 250;
  const MAX_GIF_FRAMES = 60;

  const tracker = {
    facingMode: 'environment',
    switching: false,
    demoMode: false,
    allPoints: [], // full set points: { x, y, t, vx, vy, aVert, aMag }
    meanX: null,
    weightedSumX: 0,
    weightSum: 0,
    prevPointMs: 0,
    prevVx: 0,
    prevVy: 0,
    smoothAx: 0,
    smoothAy: 0,
    accelScale: 140,
    capturedFrames: [], // { rgba: Uint8ClampedArray, t: number, ptIdx: number }
    captureIntervalMs: 120,
    lastCaptureMs: 0,
    captureCanvas: null,
    captureCtx: null,
    camStream: null,
    camRafId: null,
    engine: null,
    lastTrackState: null,
    lastStats: null,
  };

  function getTrackerEngine() {
    if (!tracker.engine && typeof window !== 'undefined' && window.BarPathTracker) {
      tracker.engine = new window.BarPathTracker({ width: 380, height: 250 });
    }
    return tracker.engine;
  }

  function resetTrackerSeries() {
    tracker.allPoints = [];
    tracker.meanX = null;
    tracker.weightedSumX = 0;
    tracker.weightSum = 0;
    tracker.prevPointMs = 0;
    tracker.prevVx = 0;
    tracker.prevVy = 0;
    tracker.smoothAx = 0;
    tracker.smoothAy = 0;
    tracker.accelScale = 140;
    tracker.capturedFrames = [];
    tracker.captureIntervalMs = 120;
    tracker.lastCaptureMs = 0;
  }

  function pushTrackedPoint(res, nowMs) {
    const dt = tracker.prevPointMs > 0 ? clamp((nowMs - tracker.prevPointMs) / 1000, 0.01, 0.12) : 0.033;
    tracker.prevPointMs = nowMs;

    // Exponentially time-decayed running mean centerline X
    const decay = Math.exp(-dt / CENTERLINE_TAU_SEC);
    tracker.weightedSumX = tracker.weightedSumX * decay + res.x;
    tracker.weightSum = tracker.weightSum * decay + 1;
    tracker.meanX = tracker.weightedSumX / tracker.weightSum;

    // Smoothed 2D acceleration from Kalman velocity
    const rawAx = (res.vx - tracker.prevVx) / dt;
    const rawAy = (res.vy - tracker.prevVy) / dt;
    tracker.prevVx = res.vx;
    tracker.prevVy = res.vy;

    const alphaAcc = dt / (0.08 + dt);
    tracker.smoothAx = (1 - alphaAcc) * tracker.smoothAx + alphaAcc * rawAx;
    tracker.smoothAy = (1 - alphaAcc) * tracker.smoothAy + alphaAcc * rawAy;

    // Upward vertical acceleration is positive when vy decreases (image Y points down)
    const aVert = -tracker.smoothAy;
    const aMag = Math.hypot(tracker.smoothAx, tracker.smoothAy);

    // Smooth adaptive accel scale
    const targetScale = Math.max(90, Math.abs(aVert) * 1.15);
    const scaleAlpha = targetScale > tracker.accelScale ? 0.12 : 0.02;
    tracker.accelScale = (1 - scaleAlpha) * tracker.accelScale + scaleAlpha * targetScale;

    tracker.allPoints.push({
      x: res.x,
      y: res.y,
      t: Date.now(),
      vx: res.vx,
      vy: res.vy,
      aVert,
      aMag,
    });
    if (tracker.allPoints.length > 1800) {
      tracker.allPoints.shift();
    }
  }

  function accelToColor(aVert, aScale, alpha = 1) {
    const norm = clamp(aVert / Math.max(80, aScale), -1, 1);
    let r;
    let g;
    let b;
    if (norm < -0.22) {
      // Braking / downward acceleration -> Cobalt Blue (#2563EB) to Cyan (#0EA5E9)
      const t = clamp((-norm - 0.22) / 0.78, 0, 1);
      r = Math.round(14 + (37 - 14) * t);
      g = Math.round(165 + (99 - 165) * t);
      b = Math.round(233 + (235 - 233) * t);
    } else if (norm <= 0.22) {
      // Steady velocity -> Emerald Green (#0F7A52)
      r = 15;
      g = 122;
      b = 82;
    } else {
      // Upward / explosive acceleration -> Amber (#D97706) to Crimson (#DC2626)
      const t = clamp((norm - 0.22) / 0.78, 0, 1);
      r = Math.round(217 + (220 - 217) * t);
      g = Math.round(119 + (38 - 119) * t);
      b = Math.round(6 + (38 - 6) * t);
    }
    return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
  }

  function computePathMetrics(points, meanXOverride = null) {
    if (!points || points.length < 2) return null;
    let sumX = 0;
    for (let i = 0; i < points.length; i += 1) sumX += points[i].x;
    const refX = meanXOverride !== null ? meanXOverride : sumX / points.length;

    let maxDrift = 0;
    let minY = points[0].y;
    let maxY = points[0].y;
    let peakAccel = 0;

    for (let i = 0; i < points.length; i += 1) {
      const pt = points[i];
      const drift = Math.abs(pt.x - refX);
      if (drift > maxDrift) maxDrift = drift;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
      const a = Math.abs(pt.aVert || 0);
      if (a > peakAccel) peakAccel = a;
    }

    const romPx = Math.round(maxY - minY);
    const durationSec = Math.max(0.1, (points[points.length - 1].t - points[0].t) / 1000);
    const stability = Math.max(0, Math.min(100, Math.round(100 - maxDrift * 1.45)));

    let templateScore = null;
    const tpl = !tracker.demoMode ? loadTemplates().barpath : null;
    if (tpl && window.SignalTemplate && points.length >= 20) {
      const seg = window.SignalTemplate.trimAndSegmentBarPath(points);
      if (seg.reps.length > 0) {
        const scores = seg.reps.map((r) => window.SignalTemplate.scoreBarPathRep(r, tpl)).filter(Boolean);
        if (scores.length > 0) {
          templateScore = Math.round(scores.reduce((acc, s) => acc + s.total, 0) / scores.length);
        }
      }
    }

    return {
      stability,
      maxDriftPx: Math.round(maxDrift),
      romPx,
      peakAccel: Math.round(peakAccel),
      durationSec: Number(durationSec.toFixed(1)),
      templateScore,
    };
  }

  function updatePathKpis(stats) {
    tracker.lastStats = stats;
    document.getElementById('path-stability-val').textContent = stats ? `${stats.stability} / 100` : '— / 100';
    document.getElementById('path-drift-val').textContent = stats ? `${stats.maxDriftPx} px` : '— px';
    document.getElementById('path-rom-val').textContent = stats ? `${stats.romPx} px` : '— px';
    document.getElementById('path-accel-val').textContent = stats ? `${stats.peakAccel} px/s²` : '— px/s²';
    document.getElementById('path-duration-val').textContent = stats ? `${stats.durationSec} s` : '— s';
    document.getElementById('path-template-score-val').textContent = stats && stats.templateScore !== null
      ? `${stats.templateScore} / 100`
      : '—';
  }

  function drawTrackerReticle(ctx, trackState) {
    if (!trackState || trackState.status === 'idle') return;
    const { x, y, status } = trackState;
    const r = 11;
    ctx.save();
    if (status === 'tracking') {
      ctx.strokeStyle = '#0F7A52';
      ctx.lineWidth = 2;
      ctx.strokeRect(x - r, y - r, r * 2, r * 2);
    } else if (status === 'coasting') {
      ctx.strokeStyle = '#D97706';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(x - r, y - r, r * 2, r * 2);
    } else if (status === 'lost') {
      ctx.strokeStyle = '#DC2626';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x - 8, y - 8);
      ctx.lineTo(x + 8, y + 8);
      ctx.moveTo(x + 8, y - 8);
      ctx.lineTo(x - 8, y + 8);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawAccelLegend(ctx, width, height) {
    ctx.save();
    ctx.fillStyle = 'rgba(16, 21, 27, 0.72)';
    ctx.fillRect(8, height - 24, 186, 18);
    ctx.font = '10px sans-serif';
    ctx.textBaseline = 'middle';
    const items = [
      { color: '#2563EB', label: '減速' },
      { color: '#0F7A52', label: '穩定' },
      { color: '#DC2626', label: '加速爆發' },
    ];
    let x = 14;
    const cy = height - 15;
    for (const item of items) {
      ctx.fillStyle = item.color;
      ctx.fillRect(x, cy - 3, 10, 6);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(item.label, x + 13, cy);
      x += item.label.length * 11 + 20;
    }
    ctx.restore();
  }

  function drawTrajectoryOverlay(ctx, width, height, clearBg = true, opts = {}) {
    const showFullSet = Boolean(opts.fullSet);
    const scaleX = opts.scaleX || 1;
    const scaleY = opts.scaleY || 1;

    if (clearBg) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);

      ctx.strokeStyle = '#EEF1F6';
      ctx.lineWidth = 1;
      for (let x = 40; x < width; x += 40) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();
      }
      for (let y = 40; y < height; y += 40) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
      }
    }

    const pts = tracker.allPoints;
    const centerX = (tracker.meanX !== null ? tracker.meanX : (pts.length > 0 ? pts[0].x : (width / scaleX) / 2)) * scaleX;

    ctx.save();
    ctx.setLineDash([6, 5]);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    if (clearBg) ctx.strokeStyle = '#7D8897';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(centerX, 14 * scaleY);
    ctx.lineTo(centerX, height - 14 * scaleY);
    ctx.stroke();
    ctx.restore();

    if (pts.length === 0) {
      if (clearBg) {
        ctx.fillStyle = '#7D8897';
        ctx.font = '12px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('開啟鏡頭後點擊畫面鎖定槓鈴端點', width / 2, height / 2);
      }
      return;
    }

    const nowMs = Date.now();
    for (let i = 1; i < pts.length; i += 1) {
      const prev = pts[i - 1];
      const curr = pts[i];
      let alpha = 1;
      let lineW = 3.2;
      if (!showFullSet) {
        const ageMs = nowMs - curr.t;
        if (ageMs > TRAIL_DECAY_MS) continue;
        const life = clamp(1 - ageMs / TRAIL_DECAY_MS, 0, 1);
        alpha = 0.1 + 0.9 * life;
        lineW = 1.5 + 2.1 * life;
      }
      ctx.strokeStyle = accelToColor(curr.aVert, tracker.accelScale, alpha);
      ctx.lineWidth = lineW * Math.min(scaleX, scaleY);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(prev.x * scaleX, prev.y * scaleY);
      ctx.lineTo(curr.x * scaleX, curr.y * scaleY);
      ctx.stroke();
    }

    const markerIdx = typeof opts.highlightPtIdx === 'number'
      ? clamp(opts.highlightPtIdx, 0, pts.length - 1)
      : pts.length - 1;
    const marker = pts[markerIdx];
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(marker.x * scaleX, marker.y * scaleY, 5 * Math.min(scaleX, scaleY), 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#10151B';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    drawAccelLegend(ctx, width, height);
  }

  function renderIdlePathCanvas() {
    const canvas = document.getElementById('barpath-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    drawTrajectoryOverlay(ctx, canvas.width, canvas.height, true, { fullSet: true });
    updatePathKpis(computePathMetrics(tracker.allPoints, tracker.meanX));
  }

  function captureGifKeyframe(srcCanvas, nowMs) {
    if (nowMs - tracker.lastCaptureMs < tracker.captureIntervalMs) return;
    tracker.lastCaptureMs = nowMs;

    if (!tracker.captureCanvas) {
      tracker.captureCanvas = document.createElement('canvas');
      tracker.captureCanvas.width = GIF_W;
      tracker.captureCanvas.height = GIF_H;
      tracker.captureCtx = tracker.captureCanvas.getContext('2d', { willReadFrequently: true });
    }
    tracker.captureCtx.drawImage(srcCanvas, 0, 0, GIF_W, GIF_H);
    const frameImg = tracker.captureCtx.getImageData(0, 0, GIF_W, GIF_H);

    tracker.capturedFrames.push({
      rgba: frameImg.data,
      t: Date.now(),
      ptIdx: Math.max(0, tracker.allPoints.length - 1),
    });

    // Subsample evenly if exceeding budget so full set remains covered
    if (tracker.capturedFrames.length > MAX_GIF_FRAMES) {
      tracker.capturedFrames = tracker.capturedFrames.filter((_, idx) => idx % 2 === 0);
      tracker.captureIntervalMs = Math.min(480, tracker.captureIntervalMs * 2);
    }
  }

  function buildArchiveGifBlob(exerciseName, stats) {
    if (!window.SimpleGifEncoder || tracker.capturedFrames.length === 0) return null;

    const compCanvas = document.createElement('canvas');
    compCanvas.width = GIF_W;
    compCanvas.height = GIF_H;
    const compCtx = compCanvas.getContext('2d', { willReadFrequently: true });

    const bgCanvas = document.createElement('canvas');
    bgCanvas.width = GIF_W;
    bgCanvas.height = GIF_H;
    const bgCtx = bgCanvas.getContext('2d');

    const scaleX = GIF_W / 380;
    const scaleY = GIF_H / 250;

    // Global set mean X for archived centerline
    const pts = tracker.allPoints;
    const globalMeanX = pts.length > 0
      ? pts.reduce((acc, p) => acc + p.x, 0) / pts.length
      : 190;
    const savedMeanX = tracker.meanX;
    tracker.meanX = globalMeanX;

    const outFrames = [];
    for (let i = 0; i < tracker.capturedFrames.length; i += 1) {
      const f = tracker.capturedFrames[i];
      const imgData = new ImageData(new Uint8ClampedArray(f.rgba), GIF_W, GIF_H);
      bgCtx.putImageData(imgData, 0, 0);
      compCtx.drawImage(bgCanvas, 0, 0);

      // Foreground: ALL set trajectories + mean centerline + current frame dot
      drawTrajectoryOverlay(compCtx, GIF_W, GIF_H, false, {
        fullSet: true,
        scaleX,
        scaleY,
        highlightPtIdx: f.ptIdx,
      });

      // Top HUD overlay with measured indicators + Date/Time stamp
      const d = new Date();
      const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
      compCtx.fillStyle = 'rgba(16, 21, 27, 0.80)';
      compCtx.fillRect(0, 0, GIF_W, 36);
      compCtx.fillStyle = '#FFFFFF';
      compCtx.font = 'bold 11px sans-serif';
      compCtx.textAlign = 'left';
      compCtx.fillText(exerciseName, 8, 14);
      compCtx.font = '10px sans-serif';
      compCtx.textAlign = 'right';
      compCtx.fillStyle = '#E5E7EB';
      compCtx.fillText(dateStr, GIF_W - 8, 14);
      compCtx.textAlign = 'left';

      const tplTxt = stats?.templateScore !== null && stats?.templateScore !== undefined
        ? ` · 模板 ${stats.templateScore}`
        : '';
      compCtx.font = '10px sans-serif';
      compCtx.fillStyle = '#D1FAE5';
      compCtx.fillText(
        `穩定 ${stats?.stability ?? 100} · 偏移 ${stats?.maxDriftPx ?? 0}px · 峰值加速度 ${stats?.peakAccel ?? 0}${tplTxt}`,
        8,
        29
      );

      const delayMs = i + 1 < tracker.capturedFrames.length
        ? clamp(tracker.capturedFrames[i + 1].t - f.t, 60, 350)
        : tracker.captureIntervalMs;

      outFrames.push({
        rgba: new Uint8ClampedArray(compCtx.getImageData(0, 0, GIF_W, GIF_H).data),
        delayMs,
      });
    }

    tracker.meanX = savedMeanX;
    return window.SimpleGifEncoder.encodeGifBlob(outFrames, GIF_W, GIF_H, {
      loop: 0,
      defaultDelayMs: tracker.captureIntervalMs,
    });
  }

  function stopCameraTracker() {
    if (tracker.camRafId) {
      cancelAnimationFrame(tracker.camRafId);
      tracker.camRafId = null;
    }
    if (tracker.camStream) {
      tracker.camStream.getTracks().forEach((t) => t.stop());
      tracker.camStream = null;
    }
    const engine = getTrackerEngine();
    if (engine) engine.reset();
    tracker.lastTrackState = null;

    const video = document.getElementById('cam-video');
    if (video) video.srcObject = null;
    document.getElementById('cam-start-btn').disabled = false;
    document.getElementById('cam-stop-btn').disabled = true;
  }

  async function startCameraTracker() {
    if (tracker.switching) return;
    tracker.switching = true;
    const statusEl = document.getElementById('cam-status-text');
    if (!navigator.mediaDevices?.getUserMedia) {
      statusEl.textContent = '此瀏覽器不支援鏡頭存取（需在 HTTPS 環境下使用）。';
      tracker.switching = false;
      return;
    }
    try {
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: tracker.facingMode }, width: { ideal: 640 }, height: { ideal: 480 } },
        });
      } catch (constraintErr) {
        if (constraintErr?.name === 'OverconstrainedError' || constraintErr?.name === 'NotFoundError') {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { width: { ideal: 640 }, height: { ideal: 480 } },
          });
        } else {
          throw constraintErr;
        }
      }

      tracker.camStream = stream;
      resetTrackerSeries();
      tracker.lastTrackState = null;
      const engine = getTrackerEngine();
      if (engine) engine.reset();

      const actualFacing = stream.getVideoTracks()[0]?.getSettings?.().facingMode || tracker.facingMode;
      const shouldMirror = actualFacing === 'user';

      const video = document.getElementById('cam-video');
      video.srcObject = stream;
      await video.play();

      document.getElementById('cam-start-btn').disabled = true;
      document.getElementById('cam-stop-btn').disabled = false;
      const backendTag = engine ? engine.backend : 'pyrlk';
      const facingLabel = shouldMirror ? '前鏡頭・鏡像' : '後鏡頭';
      statusEl.textContent = `${facingLabel}已啟動（${backendTag}）：點擊畫面上的槓鈴端點或標記以鎖定追蹤。`;

      const canvas = document.getElementById('barpath-canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });

      const loop = () => {
        if (!tracker.camStream) return;
        if (shouldMirror) {
          ctx.save();
          ctx.translate(canvas.width, 0);
          ctx.scale(-1, 1);
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          ctx.restore();
        } else {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        }

        const nowPerf = performance.now();
        if (engine && engine.status !== 'idle') {
          const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const res = engine.update(img, nowPerf);
          tracker.lastTrackState = res;
          if (res.status === 'tracking' || res.status === 'coasting') {
            pushTrackedPoint(res, nowPerf);
            // Capture clean background frame BEFORE drawing live overlay
            captureGifKeyframe(canvas, nowPerf);
          }
          if (res.status === 'tracking') {
            statusEl.textContent = `追蹤鎖定中（信心 ${Math.round(res.confidence * 100)}% · 特徵點 ${res.inlierCount}/9 · GIF ${tracker.capturedFrames.length} 幀）`;
          } else if (res.status === 'coasting') {
            statusEl.textContent = `短暫遮擋推估中（重鎖定搜尋 #${res.lostFrames}）`;
          } else if (res.status === 'lost') {
            statusEl.textContent = '目標已遺失，請重新點擊畫面上的槓鈴端點。';
          }
        }

        drawTrajectoryOverlay(ctx, canvas.width, canvas.height, false, { fullSet: false });
        drawTrackerReticle(ctx, tracker.lastTrackState);
        updatePathKpis(computePathMetrics(tracker.allPoints, tracker.meanX));
        tracker.camRafId = requestAnimationFrame(loop);
      };

      tracker.camRafId = requestAnimationFrame(loop);
    } catch (err) {
      statusEl.textContent = `無法開啟鏡頭（${err.message}），請確認已授權相機權限。`;
    } finally {
      tracker.switching = false;
    }
  }

  async function setCameraFacing(nextFacing) {
    if (tracker.switching || tracker.facingMode === nextFacing) return;
    tracker.facingMode = nextFacing;
    const envBtn = document.getElementById('cam-facing-env-btn');
    const userBtn = document.getElementById('cam-facing-user-btn');
    const isUser = nextFacing === 'user';
    envBtn.classList.toggle('is-active', !isUser);
    envBtn.setAttribute('aria-pressed', String(!isUser));
    userBtn.classList.toggle('is-active', isUser);
    userBtn.setAttribute('aria-pressed', String(isUser));

    if (tracker.camStream) {
      stopCameraTracker();
      await startCameraTracker();
    } else {
      document.getElementById('cam-status-text').textContent =
        `已選擇${isUser ? '前鏡頭（鏡像）' : '後鏡頭'}，點擊「開啟鏡頭追蹤」開始。`;
    }
  }

  // ---------- Archive List Rendering & GIF Modal ----------
  const activeObjectUrls = [];

  function revokeActiveObjectUrls() {
    while (activeObjectUrls.length > 0) {
      URL.revokeObjectURL(activeObjectUrls.pop());
    }
  }

  function openGifDialog(blob, record) {
    const dialog = document.getElementById('gif-preview-dialog');
    const img = document.getElementById('gif-dialog-img');
    const meta = document.getElementById('gif-dialog-meta');
    const dl = document.getElementById('gif-dialog-download');
    if (!dialog || !img || !dl) return;

    if (img.dataset.objUrl) {
      URL.revokeObjectURL(img.dataset.objUrl);
    }
    const url = URL.createObjectURL(blob);
    img.dataset.objUrl = url;
    img.src = url;
    dl.href = url;
    dl.download = `barpath-${record.id || Date.now()}.gif`;
    if (meta) {
      const tpl = record.templateScore !== null && record.templateScore !== undefined
        ? ` · 模板 ${record.templateScore}/100`
        : '';
      meta.textContent = `${record.exercise} · 穩定度 ${record.stabilityScore}/100 · 偏移 ${record.maxDriftPx}px · 峰值加速度 ${record.peakAccel || 0}${tpl}`;
    }
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', 'open');
  }

  function renderTrainSets() {
    const list = document.getElementById('train-sets-list');
    const empty = document.getElementById('train-sets-empty');
    if (!list || !empty) return;
    revokeActiveObjectUrls();
    refreshExerciseDatalist();

    const sets = loadTrainSets();
    list.innerHTML = '';
    empty.hidden = sets.length > 0;

    for (const s of sets.slice(0, 10)) {
      const li = document.createElement('li');
      li.className = 'history-item';
      const d = new Date(s.createdAt);
      const timeStr = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

      if (s.type === 'mmc') {
        const hasKinematics = Number.isFinite(s.activeTutSec) || Number.isFinite(s.totalSetSec);
        const rightMeta = `${s.reps || 0} 下`;
        const bodyText = hasKinematics
          ? `TUT ${Number(s.activeTutSec || 0).toFixed(1)}s / ${Number(s.totalSetSec || 0).toFixed(1)}s · 估算發力/離心 ${Number(s.meanEstConSec || 0).toFixed(2)}/${Number(s.meanEstEccSec || 0).toFixed(2)}s`
          : (s.summary || s.note || '已完成組中感測紀錄');
        li.innerHTML = `
          <div class="history-item-head tabular-nums">
            <span>[MMC] ${s.exercise} · ${timeStr}</span>
            <span>${rightMeta}</span>
          </div>
          <p class="history-item-body tabular-nums">${bodyText}</p>
        `;
      } else {
        const tplMeta = s.templateScore !== null && s.templateScore !== undefined
          ? ` · 模板 ${s.templateScore}/100`
          : '';
        li.innerHTML = `
          <div class="history-item-head tabular-nums">
            <span>[軌跡] ${s.exercise} · ${timeStr}</span>
            <span>穩定度 ${s.stabilityScore}/100 · 偏移 ${s.maxDriftPx}px</span>
          </div>
          <p class="history-item-body tabular-nums">
            垂直行程 ${s.romPx}px · 峰值加速度 ${s.peakAccel || 0} px/s² · 耗時 ${s.durationSec || s.tutSec || 0}s${tplMeta}
          </p>
        `;

        if (s.hasGif && s.gifId) {
          const wrap = document.createElement('div');
          wrap.className = 'archive-gif-wrap';
          li.appendChild(wrap);

          loadGifBlob(s.gifId).then((blob) => {
            if (!blob || !wrap.isConnected) return;
            const url = URL.createObjectURL(blob);
            activeObjectUrls.push(url);

            const img = document.createElement('img');
            img.className = 'archive-gif-thumb';
            img.src = url;
            img.alt = `${s.exercise} 封存軌跡 GIF`;
            img.addEventListener('click', () => openGifDialog(blob, s));

            const actions = document.createElement('div');
            actions.className = 'archive-gif-actions';

            const viewBtn = document.createElement('button');
            viewBtn.type = 'button';
            viewBtn.className = 'btn btn-secondary btn-sm';
            viewBtn.textContent = '放大檢視';
            viewBtn.addEventListener('click', () => openGifDialog(blob, s));

            const dlLink = document.createElement('a');
            dlLink.className = 'btn btn-secondary btn-sm';
            dlLink.href = url;
            dlLink.download = `barpath-${s.id || 'archive'}.gif`;
            dlLink.textContent = '下載 GIF';

            actions.appendChild(viewBtn);
            actions.appendChild(dlLink);
            wrap.appendChild(img);
            wrap.appendChild(actions);
          }).catch(() => {
            // Ignore missing IndexedDB blob on other devices
          });
        }
      }
      list.appendChild(li);
    }
  }

  // ---------- Bind Events ----------
  function bindTrainerEvents() {
    document.querySelectorAll('[data-train-sub]').forEach((btn) => {
      btn.addEventListener('click', () => switchTrainSubTab(btn.dataset.trainSub));
    });

    const onExerciseChange = () => {
      updateMmcExerciseLabel();
      updateTemplateStatusUi();
      drawMmcCanvas();
    };
    document.getElementById('train-exercise')?.addEventListener('input', onExerciseChange);
    document.getElementById('train-exercise')?.addEventListener('change', onExerciseChange);

    // MMC Canvas View Toggle (Template / Realtime Wave / Oscilloscope Trigger)
    document.getElementById('mmc-view-template-btn')?.addEventListener('click', () => setMmcCanvasView('template'));
    document.getElementById('mmc-view-wave-btn')?.addEventListener('click', () => setMmcCanvasView('wave'));
    document.getElementById('mmc-view-scope-btn')?.addEventListener('click', () => setMmcCanvasView('scope'));

    // MMC Consolidated Settings & Technical Drawer
    document.getElementById('mmc-settings-btn')?.addEventListener('click', () => {
      const drawer = document.getElementById('mmc-settings-drawer');
      if (!drawer) return;
      if (drawer.hidden) {
        openMmcSettingsDrawer();
      } else {
        closeMmcSettingsDrawer();
      }
    });

    document.getElementById('mmc-settings-close-btn')?.addEventListener('click', closeMmcSettingsDrawer);

    const applyMmcConfigChange = (partial) => {
      mmcLive.config = sanitizeMmcConfigLocal({ ...mmcLive.config, ...partial });
      syncMmcConfigControls();
      if (mmcLive.uiMode === 'working' || mmcLive.uiMode === 'warning') {
        const nextLight = evaluateWarningLight(mmcLive.dsp.vDom, mmcLive.config.velocityThreshold);
        setMmcLightMode(nextLight);
      } else {
        renderMmcStage();
      }
      if (mmcLive.segmentedReps.length > 0 && !isMmcDemoMode()) {
        analyzeSegmentedRepsAndRender(mmcLive.postSet);
      } else {
        drawMmcCanvas();
      }
      if (typeof window !== 'undefined' && window.BodyAutopilotBridge?.saveMmcConfig) {
        setMmcSyncBadge('saving', '同步中…');
        window.BodyAutopilotBridge.saveMmcConfig(mmcLive.config).then((res) => {
          if (!res) return;
          if (res.mode === 'cloud') setMmcSyncBadge('ok', '已同步');
          else if (res.mode === 'local') setMmcSyncBadge('local', '本機已存');
          else setMmcSyncBadge('error', '同步失敗');
        }).catch(() => {
          setMmcSyncBadge('error', '同步失敗');
        });
      }
    };

    document.getElementById('mmc-cfg-vel-threshold')?.addEventListener('input', (e) => {
      applyMmcConfigChange({ velocityThreshold: Number(e.target.value) });
    });
    document.querySelectorAll('[data-rest-style]').forEach((btn) => {
      btn.addEventListener('click', () => {
        applyMmcConfigChange({ restLightStyle: btn.dataset.restStyle });
      });
    });
    document.querySelectorAll('[data-vel-sens]').forEach((btn) => {
      btn.addEventListener('click', () => {
        applyMmcConfigChange({ velocitySensitivity: Number(btn.dataset.velSens) });
      });
    });
    document.getElementById('mmc-cfg-k')?.addEventListener('input', (e) => {
      applyMmcConfigChange({ kStrict: Number(e.target.value) });
    });
    document.getElementById('mmc-cfg-order-con')?.addEventListener('click', () => {
      applyMmcConfigChange({ phaseOrder: 'con_first' });
    });
    document.getElementById('mmc-cfg-order-ecc')?.addEventListener('click', () => {
      applyMmcConfigChange({ phaseOrder: 'ecc_first' });
    });

    // Minimalist Standby Controls (Demo Countdown + Template-Optional Start)
    document.getElementById('mmc-btn-demo')?.addEventListener('click', () => {
      if (mmcLive.countdownTimer) {
        cancelMmcDemoCountdown();
        if (!mmcLive.immersiveActive) setMmcWakeLockWanted(false);
      } else if (isMmcDemoMode()) {
        finishMmcDemoRecording();
      } else {
        startMmcDemoRecording();
      }
    });

    document.getElementById('mmc-btn-open')?.addEventListener('click', () => {
      startMmcWorkoutSession();
    });

    // Active Workout Controls (Oversized Work <-> Rest Toggle + 1s rAF Long-Press End)
    document.getElementById('mmc-btn-toggle-work')?.addEventListener('click', () => {
      toggleMmcWorkRest();
    });

    const btnEnd = document.getElementById('mmc-btn-end');
    const endHoldFill = document.getElementById('mmc-end-hold-fill');
    const END_HOLD_MS = 1000;

    const cancelEndHold = () => {
      if (mmcLive.holdRaf) {
        cancelAnimationFrame(mmcLive.holdRaf);
        mmcLive.holdRaf = null;
      }
      if (endHoldFill) endHoldFill.style.width = '0%';
    };

    if (btnEnd) {
      btnEnd.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        cancelEndHold();
        mmcLive.holdStart = performance.now();
        const tick = (now) => {
          const elapsed = now - mmcLive.holdStart;
          const pct = Math.min(100, (elapsed / END_HOLD_MS) * 100);
          if (endHoldFill) endHoldFill.style.width = `${pct}%`;
          if (elapsed >= END_HOLD_MS) {
            cancelEndHold();
            endMmcWorkoutSession();
            return;
          }
          mmcLive.holdRaf = requestAnimationFrame(tick);
        };
        mmcLive.holdRaf = requestAnimationFrame(tick);
      });
      btnEnd.addEventListener('pointerup', cancelEndHold);
      btnEnd.addEventListener('pointerleave', cancelEndHold);
      btnEnd.addEventListener('pointercancel', cancelEndHold);
    }

    // Post-Session Summary Card Actions
    document.getElementById('mmc-summary-drawer-btn')?.addEventListener('click', () => {
      openMmcSettingsDrawer();
    });
    document.getElementById('mmc-summary-dismiss-btn')?.addEventListener('click', () => {
      setMmcLightMode(getCurrentExerciseMmcTemplate() ? 'ready' : 'no_demo');
    });

    document.getElementById('mmc-motion-sim-ok-btn')?.addEventListener('click', () => startMotionSimulation('controlled_fatigue'));
    document.getElementById('mmc-motion-sim-fast-btn')?.addEventListener('click', () => startMotionSimulation('eccentric_fast'));

    document.getElementById('mmc-demo-clear-btn')?.addEventListener('click', () => {
      clearCurrentExerciseMmcTemplate();
      resetMmcSession();
      setMmcLightMode('no_demo');
      updateTemplateStatusUi();
      toast('已清除肌肉念動模板。');
    });

    // Trajectory Camera controls
    document.getElementById('cam-facing-env-btn').addEventListener('click', () => setCameraFacing('environment'));
    document.getElementById('cam-facing-user-btn').addEventListener('click', () => setCameraFacing('user'));
    document.getElementById('cam-start-btn').addEventListener('click', startCameraTracker);
    document.getElementById('cam-stop-btn').addEventListener('click', stopCameraTracker);

    // Bar Path Demo-Set Template Controls
    document.getElementById('path-demo-start-btn').addEventListener('click', () => {
      tracker.demoMode = true;
      resetTrackerSeries();
      const engine = getTrackerEngine();
      if (engine) engine.reset();
      tracker.lastTrackState = null;
      document.getElementById('path-demo-start-btn').disabled = true;
      document.getElementById('path-demo-finish-btn').disabled = false;
      updateTemplateStatusUi();
      if (!tracker.camStream) renderIdlePathCanvas();
      toast('已進入槓鈴示範組錄製：請開啟鏡頭並鎖定端點做 2-5 下標準動作。');
    });

    document.getElementById('path-demo-finish-btn').addEventListener('click', () => {
      tracker.demoMode = false;
      document.getElementById('path-demo-start-btn').disabled = false;
      document.getElementById('path-demo-finish-btn').disabled = true;

      if (!window.SignalTemplate) return;
      const seg = window.SignalTemplate.trimAndSegmentBarPath(tracker.allPoints);
      if (seg.reps.length === 0) {
        updateTemplateStatusUi();
        toast('未偵測到完整上下行程（至少需 1 下明確位移），請再試一次。');
        return;
      }

      const tpl = window.SignalTemplate.buildBarPathTemplate(seg.reps);
      const templates = loadTemplates();
      templates.barpath = tpl;
      saveTemplates(templates);
      updateTemplateStatusUi();

      const trimmedPct = Math.round((1 - seg.trimSummary.keptPts / Math.max(1, seg.trimSummary.totalPts)) * 100);
      const dropMsg = seg.trimSummary.droppedEdgeReps > 0 ? `（剔除 ${seg.trimSummary.droppedEdgeReps} 段出槓/放槓雜訊）` : '';
      toast(`已裁減 ${trimmedPct}% 前後空白${dropMsg}，擷取 ${tpl.repCount} 下建立軌跡模板！`);
    });

    document.getElementById('path-demo-clear-btn').addEventListener('click', () => {
      const templates = loadTemplates();
      templates.barpath = null;
      saveTemplates(templates);
      updateTemplateStatusUi();
      updatePathKpis(computePathMetrics(tracker.allPoints, tracker.meanX));
      toast('已清除軌跡示範模板。');
    });

    const canvas = document.getElementById('barpath-canvas');
    function canvasCoords(ev) {
      const rect = canvas.getBoundingClientRect();
      return {
        x: ((ev.clientX - rect.left) / rect.width) * canvas.width,
        y: ((ev.clientY - rect.top) / rect.height) * canvas.height,
      };
    }

    canvas.addEventListener('pointerdown', (ev) => {
      if (!tracker.camStream) {
        document.getElementById('cam-status-text').textContent = '請先點擊「開啟鏡頭追蹤」，再點擊畫面上的槓鈴端點鎖定目標。';
        return;
      }
      const pt = canvasCoords(ev);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const engine = getTrackerEngine();
      if (engine) {
        resetTrackerSeries();
        tracker.lastTrackState = engine.init(img, pt.x, pt.y, performance.now());
        pushTrackedPoint({ x: pt.x, y: pt.y, vx: 0, vy: 0 }, performance.now());
        document.getElementById('cam-status-text').textContent = `已鎖定特徵點 (${Math.round(pt.x)}, ${Math.round(pt.y)})，追蹤中。`;
      }
    });

    document.getElementById('clear-path-btn').addEventListener('click', () => {
      resetTrackerSeries();
      tracker.lastTrackState = null;
      const engine = getTrackerEngine();
      if (engine) engine.reset();
      if (!tracker.camStream) renderIdlePathCanvas();
      else updatePathKpis(null);
    });

    document.getElementById('save-set-btn').addEventListener('click', async () => {
      const exerciseName = getExerciseName();
      const stats = computePathMetrics(tracker.allPoints, tracker.meanX)
        || tracker.lastStats
        || { stability: 100, maxDriftPx: 0, romPx: 0, peakAccel: 0, durationSec: 0, templateScore: null };

      const recordId = `path_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      let hasGif = false;
      let gifId = null;

      if (tracker.capturedFrames.length > 0 && window.SimpleGifEncoder) {
        try {
          toast('正在合成軌跡封存 GIF…');
          const blob = buildArchiveGifBlob(exerciseName, stats);
          if (blob) {
            await saveGifBlob(recordId, blob);
            hasGif = true;
            gifId = recordId;
          }
        } catch {
          hasGif = false;
          gifId = null;
        }
      }

      const sets = loadTrainSets();
      sets.unshift({
        id: recordId,
        type: 'path',
        createdAt: new Date().toISOString(),
        exercise: exerciseName,
        reps: 0,
        tutSec: Math.round(stats.durationSec || 0),
        durationSec: stats.durationSec,
        stabilityScore: stats.stability,
        maxDriftPx: stats.maxDriftPx,
        romPx: stats.romPx,
        peakAccel: stats.peakAccel,
        templateScore: stats.templateScore,
        hasGif,
        gifId,
      });
      saveTrainSets(sets);
      renderTrainSets();
      toast(hasGif ? `已封存「${exerciseName}」軌跡 GIF！` : `已儲存「${exerciseName}」軌跡紀錄。`);
    });

    document.getElementById('close-gif-dialog-btn')?.addEventListener('click', () => {
      const dialog = document.getElementById('gif-preview-dialog');
      if (dialog?.open) dialog.close();
      else dialog?.removeAttribute('open');
    });

    document.getElementById('sync-trained-btn').addEventListener('click', () => {
      if (window.BodyAutopilotBridge?.markTodayTrained) {
        window.BodyAutopilotBridge.markTodayTrained();
        toast('已更新本週重訓次數。');
      }
    });
  }

  // Boot (browser) or export DSP helpers (Node unit tests)
  if (typeof document !== 'undefined') {
    bindTrainerEvents();
    renderMmcModule();
    renderIdlePathCanvas();
    renderTrainSets();
    window.addEventListener('body-autopilot:cloud-synced', () => {
      renderTrainSets();
      hydrateMmcConfigFromBridge();
      updateTemplateStatusUi();
      if (mmcLive.segmentedReps.length > 0 && !isMmcDemoMode()) {
        analyzeSegmentedRepsAndRender(mmcLive.postSet);
      } else {
        drawMmcCanvas();
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        if (mmcLive.wakeLockWanted) requestMmcWakeLock();
        return;
      }
      clearMmcWakeLockRetry();
      stopMmcNoSleepFallback();
    });
    const retryMmcWakeLockOnGesture = () => {
      if (!mmcLive.wakeLockWanted || mmcLive.wakeLockSentinel) return;
      if (Date.now() - mmcLive.wakeLockLastAttemptMs < 750) return;
      startMmcNoSleepFallback();
      requestMmcWakeLock();
    };
    ['pointerdown', 'touchstart', 'click', 'keydown'].forEach((eventName) => {
      document.addEventListener(eventName, retryMmcWakeLockOnGesture, { capture: true, passive: true });
    });
    window.addEventListener('body-autopilot:tab-changed', (ev) => {
      if (ev.detail?.tab !== 'train') {
        cancelMmcDemoCountdown();
        stopMotionTracking();
        setMmcImmersive(false);
        closeMmcSettingsDrawer();
        if (mmcLive.demoPhase === 'demo_recording') {
          mmcLive.demoPhase = 'idle';
        }
        if (mmcLive.uiMode !== 'no_demo' && mmcLive.uiMode !== 'ready') {
          mmcLive.uiMode = getCurrentExerciseMmcTemplate() ? 'ready' : 'no_demo';
        }
        updateTemplateStatusUi();
      } else {
        updateMmcExerciseLabel();
        updateTemplateStatusUi();
        drawMmcCanvas();
      }
    });
    window.addEventListener('body-autopilot:mmc-config-synced', (ev) => {
      const d = ev?.detail;
      if (!d) return;
      if (d.mode === 'cloud') setMmcSyncBadge('ok', '已同步');
      else if (d.mode === 'local') setMmcSyncBadge('local', '本機已存');
      else setMmcSyncBadge('error', '同步失敗');
    });
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      createInertialState,
      resetVelocityState,
      stepInertialSample,
      resolveMotionEventSample,
      generateSimulatedAccelSample,
      accelToColor,
      normalizeExerciseKey,
      migrateLegacyMmcTemplate,
      evaluateWarningLight,
      resolveMmcLightState,
      shouldAutoSaveMmcSet,
      shouldRequestMmcWakeLock,
      getMmcTemplateForExercise,
      getCurrentExerciseMmcTemplate,
      saveCurrentExerciseMmcTemplate,
      clearCurrentExerciseMmcTemplate,
    };
  }
})();
