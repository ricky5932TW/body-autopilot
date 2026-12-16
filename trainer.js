(() => {
  'use strict';

  const TRAIN_STORAGE_KEY = 'body_autopilot_train_v1';
  const TEMPLATE_STORAGE_KEY = 'body_autopilot_templates_v1';
  const MEDIA_DB_NAME = 'body_autopilot_media_v1';
  const MEDIA_STORE_NAME = 'gifs';

  const GENERIC_PHASE_CUES = {
    eccentric: '離心控制下放，維持張力',
    bottom: '底部穩定停頓，不要借力彈起',
    concentric: '吐氣穩定發力推起',
    top: '頂峰維持控制與張力',
  };

  // ---------- Storage, IndexedDB & Audio Helpers ----------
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

  function loadTemplates() {
    try {
      const raw = localStorage.getItem(TEMPLATE_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return {
        barpath: parsed?.barpath || null,
        mmc: parsed?.mmc || null,
      };
    } catch {
      return { barpath: null, mmc: null };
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

  let audioCtx = null;
  function ensureAudioCtx() {
    if (typeof window === 'undefined') return null;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }

  function playTone(freq, durationSec, type = 'sine', volume = 0.14) {
    try {
      const ctx = ensureAudioCtx();
      if (!ctx) return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(volume, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + durationSec);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + durationSec);
    } catch {
      // Ignore audio errors in restricted contexts
    }
  }

  function speakZh(text) {
    try {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'zh-TW';
      utter.rate = 1.12;
      window.speechSynthesis.speak(utter);
    } catch {
      // Ignore speech errors
    }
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
    if (subName !== 'mmc') {
      stopMotionTracking();
      closeMmcSettingsDrawer();
      if (mmcLive.demoPhase === 'demo_recording') {
        mmcLive.demoPhase = 'demo_ready';
        updateTemplateStatusUi();
      }
    }
    const panels = {
      path: document.getElementById('train-sub-path'),
      mmc: document.getElementById('train-sub-mmc'),
      tempo: document.getElementById('train-sub-tempo'),
    };
    Object.entries(panels).forEach(([key, panel]) => {
      if (!panel) return;
      panel.hidden = key !== subName;
    });
    document.querySelectorAll('[data-train-sub]').forEach((btn) => {
      const active = btn.dataset.trainSub === subName;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    if (subName === 'mmc') {
      updateMmcExerciseLabel();
      updateTemplateStatusUi();
      drawMmcCanvas();
    }
  }

  // ---------- Module 2: Pure DSP Conditioning + Template-Based MMC Engine ----------
  const MOTION_BUF_MAX = 240;
  const DEFAULT_MMC_CONFIG = {
    kStrict: 2.5,
    maxExceedPct: 20,
    maxLogJerk: 0.45,
    phaseOrder: 'con_first',
  };

  const MMC_STATUS_LABELS = {
    idle: '待機中',
    demo: '示範錄製',
    on_form: '動作穩定',
    fatiguing: '力竭掉速',
    form_drift: '動作偏移',
    form_breakdown: '力竭崩壞',
  };

  function createInertialState() {
    return {
      tPrev: null,
      g: [0, 0, 0],
      gInit: false,
      u: [0, 1, 0],
      aDom: 0,
      aDomPrev: 0,
      jerk: 0,
      muNoise: 0,
      madNoise: 0.08,
      sigmaNoise: 0.10,
      smoothMaxAbs: 1.0,
      range: 1.25,
      buf: [],
    };
  }

  // Pure DSP conditioning only (gravity LPF removal, Oja PCA u, 7Hz LPF aDom, jerk, rolling buf, auto-range)
  function stepInertialSample(s, axIn, ayIn, azIn, hasLinearAcc, nowSec) {
    const dt = s.tPrev === null ? 0.02 : clamp(nowSec - s.tPrev, 0.005, 0.05);
    s.tPrev = nowSec;

    let ax = axIn;
    let ay = ayIn;
    let az = azIn;

    if (!hasLinearAcc) {
      if (!s.gInit) {
        s.g = [axIn, ayIn, azIn];
        s.gInit = true;
        ax = 0;
        ay = 0;
        az = 0;
      } else {
        const alphaG = dt / (0.6 + dt);
        s.g[0] = (1 - alphaG) * s.g[0] + alphaG * axIn;
        s.g[1] = (1 - alphaG) * s.g[1] + alphaG * ayIn;
        s.g[2] = (1 - alphaG) * s.g[2] + alphaG * azIn;
        ax = axIn - s.g[0];
        ay = ayIn - s.g[1];
        az = azIn - s.g[2];
      }
    }

    const mag = Math.hypot(ax, ay, az);
    const y = ax * s.u[0] + ay * s.u[1] + az * s.u[2];
    if (mag > 3 * s.sigmaNoise) {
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

    const tauLp = 1 / (2 * Math.PI * 7);
    const alphaLp = dt / (tauLp + dt);
    s.aDomPrev = s.aDom;
    s.aDom = (1 - alphaLp) * s.aDom + alphaLp * y;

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

    return { aDom: s.aDom, jerk: s.jerk, range: s.range };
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
    demoPhase: 'idle', // 'idle' | 'demo_ready' | 'demo_recording'
    postSet: false,
    viewMode: 'template', // 'template' | 'wave'
    breakdownOpen: false,
    selectedRepIndex: null,
    rawSamples: [],
    segmentedReps: [],
    repScores: [],
    setSummary: null,
    lastDspEvalMs: 0,
    config: { ...DEFAULT_MMC_CONFIG },
    dsp: createInertialState(),
  };

  function isMmcDemoMode() {
    return mmcLive.demoPhase !== 'idle';
  }

  function sanitizeMmcConfigLocal(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const k = Number(src.kStrict);
    const ex = Number(src.maxExceedPct);
    const jk = Number(src.maxLogJerk);
    return {
      kStrict: Number.isFinite(k) ? Number(clamp(k, 1.5, 4.0).toFixed(1)) : DEFAULT_MMC_CONFIG.kStrict,
      maxExceedPct: Number.isFinite(ex) ? Math.round(clamp(ex, 10, 40)) : DEFAULT_MMC_CONFIG.maxExceedPct,
      maxLogJerk: Number.isFinite(jk) ? Number(clamp(jk, 0.15, 1.0).toFixed(2)) : DEFAULT_MMC_CONFIG.maxLogJerk,
      phaseOrder: src.phaseOrder === 'ecc_first' ? 'ecc_first' : 'con_first',
    };
  }

  function syncMmcConfigControls() {
    const cfg = mmcLive.config;
    const kInput = document.getElementById('mmc-cfg-k');
    const kVal = document.getElementById('mmc-cfg-k-val');
    const exInput = document.getElementById('mmc-cfg-exceed');
    const exVal = document.getElementById('mmc-cfg-exceed-val');
    const jInput = document.getElementById('mmc-cfg-jerk');
    const jVal = document.getElementById('mmc-cfg-jerk-val');
    const conBtn = document.getElementById('mmc-cfg-order-con');
    const eccBtn = document.getElementById('mmc-cfg-order-ecc');

    if (kInput) kInput.value = String(cfg.kStrict);
    if (kVal) kVal.textContent = cfg.kStrict.toFixed(1);
    if (exInput) exInput.value = String(cfg.maxExceedPct);
    if (exVal) exVal.textContent = `${cfg.maxExceedPct}%`;
    if (jInput) jInput.value = String(cfg.maxLogJerk);
    if (jVal) jVal.textContent = cfg.maxLogJerk.toFixed(2);
    if (conBtn && eccBtn) {
      const isEcc = cfg.phaseOrder === 'ecc_first';
      conBtn.classList.toggle('is-active', !isEcc);
      conBtn.setAttribute('aria-pressed', String(!isEcc));
      eccBtn.classList.toggle('is-active', isEcc);
      eccBtn.setAttribute('aria-pressed', String(isEcc));
    }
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

  function updateMmcExerciseLabel() {
    const el = document.getElementById('mmc-exercise-label');
    if (el) el.textContent = getExerciseName();
  }

  function updateMmcThumbBar() {
    const bar = document.getElementById('mmc-thumb-bar');
    const idleGroup = document.getElementById('mmc-thumb-idle');
    const activeGroup = document.getElementById('mmc-thumb-active');
    const demoReadyGroup = document.getElementById('mmc-thumb-demo-ready');
    const demoRecordingGroup = document.getElementById('mmc-thumb-demo-recording');
    const postGroup = document.getElementById('mmc-thumb-post');
    const idleDemoBtn = document.getElementById('mmc-idle-demo-btn');
    const breakdownBtn = document.getElementById('mmc-breakdown-toggle-btn');
    if (!bar) return;

    const hasTemplate = Boolean(loadTemplates().mmc);
    const mode = mmcLive.demoPhase === 'demo_ready'
      ? 'demo-ready'
      : mmcLive.demoPhase === 'demo_recording'
        ? 'demo-recording'
        : mmcLive.motionListening
          ? 'active'
          : mmcLive.postSet
            ? 'post'
            : 'idle';

    bar.dataset.mode = mode;
    if (idleGroup) idleGroup.hidden = mode !== 'idle';
    if (activeGroup) activeGroup.hidden = mode !== 'active';
    if (demoReadyGroup) demoReadyGroup.hidden = mode !== 'demo-ready';
    if (demoRecordingGroup) demoRecordingGroup.hidden = mode !== 'demo-recording';
    if (postGroup) postGroup.hidden = mode !== 'post';
    if (idleDemoBtn) idleDemoBtn.hidden = hasTemplate;

    if (breakdownBtn) {
      const repCount = mmcLive.setSummary?.repCount || 0;
      breakdownBtn.textContent = mmcLive.breakdownOpen
        ? `收合 ${repCount} 下明細 ▾`
        : `查看 ${repCount} 下明細 ▴`;
      breakdownBtn.setAttribute('aria-expanded', String(mmcLive.breakdownOpen));
      breakdownBtn.disabled = repCount === 0;
    }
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

    const mmcPill = document.getElementById('mmc-template-pill');
    const mmcClear = document.getElementById('mmc-demo-clear-btn');
    const mmcDemoStart = document.getElementById('mmc-demo-start-btn');
    const noTplHint = document.getElementById('mmc-no-template-hint');
    if (mmcPill) {
      const hasTpl = Boolean(templates.mmc);
      const demoActive = isMmcDemoMode();
      mmcPill.dataset.hasTemplate = String(hasTpl);
      mmcPill.dataset.demoMode = String(demoActive);
      if (mmcLive.demoPhase === 'demo_ready') {
        mmcPill.textContent = '準備錄製示範';
      } else if (mmcLive.demoPhase === 'demo_recording') {
        mmcPill.textContent = '示範錄製中…';
      } else if (hasTpl) {
        const t = templates.mmc;
        mmcPill.textContent = `模板 ${t.repCount}下 · ${Number(t.meanDurSec || 0).toFixed(1)}s ▾`;
      } else {
        mmcPill.textContent = '尚未建立模板 ▾';
      }
      if (mmcClear) mmcClear.hidden = !hasTpl;
      if (mmcDemoStart) mmcDemoStart.textContent = hasTpl ? '重新錄製示範組' : '錄製示範組';
      if (noTplHint) noTplHint.hidden = hasTpl || demoActive;
    }
    updateMmcThumbBar();
  }

  function updateMmcHud(stateName, badgeText, cueText, repCountOverride = null) {
    const banner = document.getElementById('mmc-live-banner');
    if (!banner) return;
    banner.dataset.state = stateName;
    const badgeEl = document.getElementById('mmc-live-badge');
    const cueEl = document.getElementById('mmc-live-cue');
    const repsEl = document.getElementById('mmc-banner-reps');
    if (badgeEl) badgeEl.textContent = badgeText;
    if (cueEl) cueEl.textContent = cueText;
    if (repsEl) {
      const n = repCountOverride !== null ? repCountOverride : (mmcLive.setSummary?.repCount || 0);
      repsEl.textContent = `${n} 下`;
    }
  }

  function updateMmcKpis(summary) {
    const tutEl = document.getElementById('mmc-kpi-tut');
    const phasesEl = document.getElementById('mmc-kpi-phases');
    const dropEl = document.getElementById('mmc-kpi-drop');
    const corridorEl = document.getElementById('mmc-kpi-corridor');

    if (!summary || summary.repCount === 0) {
      if (tutEl) tutEl.textContent = '—';
      if (phasesEl) phasesEl.textContent = '—';
      if (dropEl) dropEl.textContent = '—';
      if (corridorEl) corridorEl.textContent = '—';
      return;
    }

    if (tutEl) tutEl.textContent = `${summary.activeTutSec.toFixed(1)}s / ${summary.totalSetSec.toFixed(1)}s`;
    if (phasesEl) phasesEl.textContent = `${summary.meanEstConSec.toFixed(2)}s / ${summary.meanEstEccSec.toFixed(2)}s`;
    if (dropEl) dropEl.textContent = `${summary.peakToFinalDropPct.toFixed(1)}%`;
    if (corridorEl) {
      const hasTpl = Boolean(loadTemplates().mmc);
      corridorEl.textContent = hasTpl ? `${summary.corridorMatchRate.toFixed(1)}%` : '需模板';
    }
  }

  function renderMmcRepBreakdown() {
    const tbody = document.getElementById('mmc-rep-table-body');
    const drawer = document.getElementById('mmc-breakdown-drawer');
    if (!tbody) return;
    const summary = mmcLive.setSummary;
    const tpl = loadTemplates().mmc;
    tbody.innerHTML = '';

    if (!summary || !summary.reps || summary.reps.length === 0) {
      if (drawer) drawer.hidden = true;
      mmcLive.breakdownOpen = false;
      updateMmcThumbBar();
      return;
    }

    const refDur = Number.isFinite(tpl?.meanDurSec) ? tpl.meanDurSec : summary.meanDurSec;
    summary.reps.forEach((rep, idx) => {
      const tr = document.createElement('tr');
      if (mmcLive.selectedRepIndex === idx) tr.classList.add('is-selected');

      const deltaSec = rep.durSec - refDur;
      const deltaStr = `${deltaSec >= 0 ? '+' : ''}${deltaSec.toFixed(2)}s`;
      const lnStr = Number.isFinite(rep.logDurRatio)
        ? `${rep.logDurRatio >= 0 ? '+' : ''}${rep.logDurRatio.toFixed(2)}`
        : '—';
      const balPct = Math.round((rep.areaBalanceRatio || 0) * 100);
      const confClass = rep.phaseConfidence === 'low' ? 'mmc-rep-sub mmc-conf-low' : 'mmc-rep-sub';
      const confText = rep.phaseConfidence === 'low' ? `平衡 ${balPct}%·低信度` : `平衡 ${balPct}%`;
      const statusLabel = MMC_STATUS_LABELS[rep.status] || rep.status;

      tr.innerHTML = `
        <td>${rep.repIndex}</td>
        <td>${rep.durSec.toFixed(2)}s<span class="mmc-rep-sub">${deltaStr} · ln ${lnStr}</span></td>
        <td>${rep.estConSec.toFixed(2)}/${rep.estEccSec.toFixed(2)}s<span class="${confClass}">${confText}</span></td>
        <td>${rep.peakPos.toFixed(2)}</td>
        <td>${rep.dropPctFromSetBest.toFixed(1)}%</td>
        <td><span class="mmc-status-tag" data-status="${rep.status}">${statusLabel}</span></td>
      `;
      tr.addEventListener('click', () => {
        mmcLive.selectedRepIndex = idx;
        setMmcCanvasView('template');
        renderMmcRepBreakdown();
        drawMmcCanvas();
      });
      tbody.appendChild(tr);
    });

    if (drawer) drawer.hidden = !mmcLive.breakdownOpen;
    updateMmcThumbBar();
  }

  function setMmcCanvasView(mode) {
    mmcLive.viewMode = mode === 'wave' ? 'wave' : 'template';
    const tplBtn = document.getElementById('mmc-view-template-btn');
    const waveBtn = document.getElementById('mmc-view-wave-btn');
    const isTpl = mmcLive.viewMode === 'template';
    if (tplBtn) {
      tplBtn.classList.toggle('is-active', isTpl);
      tplBtn.setAttribute('aria-pressed', String(isTpl));
    }
    if (waveBtn) {
      waveBtn.classList.toggle('is-active', !isTpl);
      waveBtn.setAttribute('aria-pressed', String(!isTpl));
    }
    drawMmcCanvas();
  }

  function drawTemplateShapeCanvas(canvas, ctx) {
    const { width, height } = canvas;
    const tpl = loadTemplates().mmc;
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
      ctx.fillText('尚無示範模板 — 請先錄製 2–5 下示範組，或切換「即時波形」', width / 2, height / 2);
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

    // Latest / selected rep alignedA curve (green inside corridor, red where outOfCorridor)
    if (activeRep?.alignedA && activeRep.alignedA.length === M) {
      const aligned = activeRep.alignedA;
      const outArr = activeRep.outOfCorridor || [];
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      for (let i = 1; i < M; i += 1) {
        const isOut = Boolean(outArr[i] || outArr[i - 1]);
        ctx.strokeStyle = isOut ? '#DC2626' : '#0F7A52';
        ctx.beginPath();
        ctx.moveTo(xAt(i - 1), yAt(aligned[i - 1]));
        ctx.lineTo(xAt(i), yAt(aligned[i]));
        ctx.stroke();
      }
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
      const emptyWaveMsg = mmcLive.demoPhase === 'demo_ready'
        ? '點擊下方「開始錄製示範」啟動加速度計'
        : mmcLive.demoPhase === 'demo_recording'
          ? '感測器已啟動，請開始做 2–5 下標準動作…'
          : '啟動感測後將顯示主軸加速度即時波形';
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

  function drawMmcCanvas() {
    const canvas = document.getElementById('mmc-motion-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (mmcLive.viewMode === 'wave') {
      drawRealtimeWaveCanvas(canvas, ctx);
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
    mmcLive.repScores = [];
    mmcLive.setSummary = null;
    mmcLive.lastDspEvalMs = 0;
    mmcLive.dsp = createInertialState();
    updateMmcKpis(null);
    renderMmcRepBreakdown();
    updateMmcThumbBar();
    drawMmcCanvas();
  }

  function scoreSegmentedRepsAndRender(isFinal = false) {
    if (!window.SignalTemplate) return;
    const tpl = loadTemplates().mmc;
    const cfg = mmcLive.config;
    const reps = mmcLive.segmentedReps;

    if (!reps || reps.length === 0) {
      mmcLive.repScores = [];
      mmcLive.setSummary = null;
      updateMmcKpis(null);
      renderMmcRepBreakdown();
      drawMmcCanvas();
      if (isFinal) {
        updateMmcHud('idle', '無完整次數', '未偵測到完整反覆週期，請再試一次', 0);
      }
      return;
    }

    let scored;
    if (tpl) {
      scored = reps.map((r) => window.SignalTemplate.scoreMmcRep(r, tpl, cfg)).filter(Boolean);
    } else {
      // Fallback feature extraction when no template has been recorded yet
      scored = reps.map((r) => {
        const feat = window.SignalTemplate.extractMmcRepFeatures(r, { phaseOrder: cfg.phaseOrder });
        return {
          total: null,
          corridorExceedPct: 0,
          logDurRatio: 0,
          logPeakRatio: 0,
          logJerkRatio: 0,
          isAnomaly: false,
          anomalyReasons: [],
          alignedA: null,
          outOfCorridor: null,
          ...feat,
        };
      });
    }

    mmcLive.repScores = scored;
    const summary = window.SignalTemplate.computeMmcSetSummary(scored, tpl, cfg);
    mmcLive.setSummary = summary;
    if (mmcLive.selectedRepIndex !== null && mmcLive.selectedRepIndex >= summary.reps.length) {
      mmcLive.selectedRepIndex = summary.reps.length - 1;
    }

    updateMmcKpis(summary);
    renderMmcRepBreakdown();
    drawMmcCanvas();

    const latestRep = summary.reps[summary.reps.length - 1];
    const bannerState = isFinal
      ? (summary.setOutcome === 'clean_fatigue' ? 'fatiguing' : summary.setOutcome === 'empty' ? 'idle' : summary.setOutcome)
      : (latestRep?.status || 'on_form');
    const badge = MMC_STATUS_LABELS[bannerState] || '感測中';
    const cue = isFinal
      ? (tpl
        ? `TUT ${summary.activeTutSec.toFixed(1)}s · 掉速 ${summary.peakToFinalDropPct.toFixed(1)}% · 吻合 ${summary.corridorMatchRate.toFixed(1)}%`
        : `完成 ${summary.repCount} 下 · TUT ${summary.activeTutSec.toFixed(1)}s（建立模板後可比對走廊）`)
      : (tpl && latestRep
        ? `第 ${latestRep.repIndex} 下 ${latestRep.durSec.toFixed(2)}s · 掉速 ${latestRep.dropPctFromSetBest.toFixed(1)}% · 走廊 ${Math.round(100 - latestRep.corridorExceedPct)}%`
        : `已偵測 ${summary.repCount} 下 · 持續穩定動作`);

    updateMmcHud(bannerState, badge, cue, summary.repCount);
  }

  function evaluateMmcLive(includeTrailing = false) {
    if (!window.SignalTemplate || mmcLive.rawSamples.length < 35) return;
    const demoActive = isMmcDemoMode();
    const tpl = !demoActive ? loadTemplates().mmc : null;
    const seg = window.SignalTemplate.trimAndSegmentMmc(mmcLive.rawSamples, mmcLive.dsp.sigmaNoise, {
      periodHintSec: tpl?.periodSec,
    });
    const readyCount = includeTrailing ? seg.reps.length : Math.max(0, seg.reps.length - 1);
    mmcLive.segmentedReps = seg.reps.slice(0, readyCount);

    if (demoActive) {
      updateMmcHud('demo', '示範錄製中', `已偵測約 ${seg.reps.length} 下示範動作，完成後點「完成示範建模板」`, seg.reps.length);
      drawMmcCanvas();
      return;
    }
    scoreSegmentedRepsAndRender(includeTrailing);
  }

  function ingestAccelerationSample(ax, ay, az, hasLinearAcc, nowMs, totalVec = null) {
    const s = mmcLive.dsp;
    const tSec = nowMs / 1000;
    stepInertialSample(s, ax, ay, az, hasLinearAcc, tSec);

    mmcLive.rawSamples.push({
      tSec,
      ax: totalVec ? totalVec.ax : ax,
      ay: totalVec ? totalVec.ay : ay,
      az: totalVec ? totalVec.az : az,
      aDom: s.aDom,
      jerk: s.jerk,
    });
    if (mmcLive.rawSamples.length > 3600) mmcLive.rawSamples.shift();

    if (nowMs - mmcLive.lastDspEvalMs >= 350) {
      mmcLive.lastDspEvalMs = nowMs;
      evaluateMmcLive(false);
    }

    if (mmcLive.viewMode === 'wave') {
      drawMmcCanvas();
    }
  }

  function stopMotionTracking() {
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
    updateMmcThumbBar();
  }

  function finishActiveMmcSet() {
    stopMotionTracking();
    if (isMmcDemoMode()) return;
    mmcLive.postSet = true;
    evaluateMmcLive(true);
    updateMmcThumbBar();
  }

  async function startMotionSensor() {
    stopMotionTracking();
    if (!('DeviceMotionEvent' in window)) {
      updateMmcHud('form_drift', '不支援感測', '此裝置無加速度計，請點右上「⚙️ 閥值」使用模擬測試', 0);
      return false;
    }
    try {
      if (typeof DeviceMotionEvent.requestPermission === 'function') {
        const perm = await DeviceMotionEvent.requestPermission();
        if (perm !== 'granted') {
          updateMmcHud('form_drift', '未授權', '需要動作感測權限才能讀取加速度計', 0);
          return false;
        }
      }
    } catch (err) {
      updateMmcHud('form_drift', '授權失敗', `無法取得動作感測權限（${err.message}）`, 0);
      return false;
    }

    resetMmcSession();
    mmcLive.motionListening = true;
    if (typeof document !== 'undefined' && document.body) {
      document.body.classList.add('is-sensing');
    }
    updateMmcThumbBar();
    if (mmcLive.demoPhase === 'demo_recording') {
      updateMmcHud('demo', '示範錄製中', '請做 2–5 下標準動作，完成後點「完成示範建模板」', 0);
    } else {
      updateMmcHud('on_form', '感測中', '追蹤主運動軸加速度，自動切分與評分', 0);
    }

    mmcLive.motionHandler = (ev) => {
      const lin = ev.acceleration;
      const grav = ev.accelerationIncludingGravity;
      const hasLin = Boolean(
        lin
        && Number.isFinite(lin.x)
        && Number.isFinite(lin.y)
        && Number.isFinite(lin.z)
        && (Math.abs(lin.x) + Math.abs(lin.y) + Math.abs(lin.z) > 1e-4)
      );
      const src = hasLin ? lin : grav;
      if (!src) return;
      const tot = (grav && Number.isFinite(grav.x) && Number.isFinite(grav.y) && Number.isFinite(grav.z))
        ? grav
        : src;
      ingestAccelerationSample(
        src.x || 0,
        src.y || 0,
        src.z || 0,
        hasLin,
        performance.now(),
        { ax: tot.x || 0, ay: tot.y || 0, az: tot.z || 0 }
      );
    };
    window.addEventListener('devicemotion', mmcLive.motionHandler);
    return true;
  }

  function closeMmcSettingsDrawer() {
    const drawer = document.getElementById('mmc-settings-drawer');
    const btn = document.getElementById('mmc-settings-btn');
    if (drawer) drawer.hidden = true;
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  function startMotionSimulation(scenario) {
    closeMmcSettingsDrawer();
    stopMotionTracking();
    resetMmcSession();
    if (mmcLive.demoPhase === 'demo_ready') {
      mmcLive.demoPhase = 'demo_recording';
      setMmcCanvasView('wave');
      updateTemplateStatusUi();
    }
    mmcLive.motionListening = true;
    if (typeof document !== 'undefined' && document.body) {
      document.body.classList.add('is-sensing');
    }
    updateMmcThumbBar();

    const startMs = performance.now();
    const durationSec = scenario === 'eccentric_fast' ? 9.2 : 11.4;
    const repIdxRef = { current: 0 };
    if (isMmcDemoMode()) {
      updateMmcHud('demo', '示範模擬中', '正在產生標準示範波形，完成後可點「完成示範建模板」', 0);
    } else {
      updateMmcHud('on_form', '模擬感測中', scenario === 'eccentric_fast' ? '模擬離心急墜衝擊組…' : '模擬標準組＋力竭掉速…', 0);
    }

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

  function enterMmcDemoMode() {
    stopMotionTracking();
    mmcLive.demoPhase = 'demo_ready';
    const menu = document.getElementById('mmc-template-menu');
    const pill = document.getElementById('mmc-template-pill');
    if (menu) menu.hidden = true;
    if (pill) pill.setAttribute('aria-expanded', 'false');
    resetMmcSession();
    setMmcCanvasView('wave');
    updateTemplateStatusUi();
    updateMmcHud('demo', '準備錄製示範', '固定手機後，點擊下方「開始錄製示範」做 2–5 下標準動作', 0);
  }

  async function startMmcDemoRecording() {
    mmcLive.demoPhase = 'demo_recording';
    setMmcCanvasView('wave');
    const ok = await startMotionSensor();
    if (!ok) {
      mmcLive.demoPhase = 'demo_ready';
      updateTemplateStatusUi();
      return;
    }
    updateTemplateStatusUi();
  }

  function cancelMmcDemoMode() {
    stopMotionTracking();
    mmcLive.demoPhase = 'idle';
    resetMmcSession();
    setMmcCanvasView(loadTemplates().mmc ? 'template' : 'wave');
    updateTemplateStatusUi();
    updateMmcHud('idle', '待機中', '已取消示範錄製', 0);
  }

  function renderMmcModule() {
    updateMmcExerciseLabel();
    hydrateMmcConfigFromBridge();
    updateTemplateStatusUi();
    drawMmcCanvas();
  }

  // ---------- Module 3: 4-Phase Tempo Metronome ----------
  const metro = {
    running: false,
    paused: false,
    timerId: null,
    lastTickMs: 0,
    phaseIdx: 0,
    phases: [],
    phaseElapsed: 0,
    lastWholeSecAnnounced: -1,
    currentRep: 0,
    targetReps: 10,
    totalTutSec: 0,
    inPrep: false,
    prepRemaining: 3,
    soundEnabled: true,
    voiceEnabled: false,
  };

  function readTempoConfig() {
    const ecc = Math.max(1, Number(document.getElementById('tempo-ecc').value) || 3);
    const bot = Math.max(0, Number(document.getElementById('tempo-bot').value) || 0);
    const con = Math.max(1, Number(document.getElementById('tempo-con').value) || 1);
    const top = Math.max(0, Number(document.getElementById('tempo-top').value) || 0);
    const reps = Math.max(1, Number(document.getElementById('tempo-target-reps').value) || 10);

    const list = [
      { key: 'eccentric', label: '離心下放', voice: '下放', dur: ecc, cue: GENERIC_PHASE_CUES.eccentric, freq: 392 },
    ];
    if (bot > 0) list.push({ key: 'bottom', label: '底部停頓', voice: '停住', dur: bot, cue: GENERIC_PHASE_CUES.bottom, freq: 330 });
    list.push({ key: 'concentric', label: '向心發力', voice: '推起', dur: con, cue: GENERIC_PHASE_CUES.concentric, freq: 587 });
    if (top > 0) list.push({ key: 'top', label: '頂峰收縮', voice: '穩住', dur: top, cue: GENERIC_PHASE_CUES.top, freq: 659 });

    return { list, reps };
  }

  function renderMetronomeUI(phaseKey, label, remainingSec, totalDur, subcue) {
    const stage = document.getElementById('metronome-stage');
    stage.dataset.phase = phaseKey;
    document.getElementById('metro-phase-label').textContent = label;
    document.getElementById('metro-countdown').textContent = `${Math.max(0, remainingSec).toFixed(1)}s`;
    document.getElementById('metro-rep-counter').textContent = `第 ${metro.currentRep} / ${metro.targetReps} 下`;
    document.getElementById('metro-subcue').textContent = subcue;
    document.getElementById('train-tut-pill').textContent = `TUT ${Math.round(metro.totalTutSec)}s`;

    const pct = totalDur > 0 ? Math.min(100, Math.max(0, ((totalDur - remainingSec) / totalDur) * 100)) : 0;
    document.getElementById('metro-progress-fill').style.width = `${pct.toFixed(1)}%`;
  }

  function enterPhase(idx) {
    metro.phaseIdx = idx;
    metro.phaseElapsed = 0;
    metro.lastWholeSecAnnounced = -1;
    const p = metro.phases[idx];
    if (metro.soundEnabled) playTone(p.freq, 0.14, 'triangle', 0.16);
    if (metro.voiceEnabled) speakZh(p.voice);
    renderMetronomeUI(p.key, p.label, p.dur, p.dur, p.cue);
  }

  function stopMetronome(resetState = false) {
    if (metro.timerId) {
      clearInterval(metro.timerId);
      metro.timerId = null;
    }
    metro.running = false;

    const startBtn = document.getElementById('metro-start-btn');
    const pauseBtn = document.getElementById('metro-pause-btn');

    if (resetState) {
      metro.paused = false;
      metro.currentRep = 0;
      metro.totalTutSec = 0;
      const cfg = readTempoConfig();
      metro.targetReps = cfg.reps;
      startBtn.textContent = '開始節拍';
      pauseBtn.disabled = true;
      renderMetronomeUI('idle', '準備就緒', cfg.list[0].dur, cfg.list[0].dur, '按下開始後倒數 3 秒進入第一下');
    } else {
      metro.paused = true;
      startBtn.textContent = '繼續節拍';
      pauseBtn.disabled = true;
    }
  }

  function startMetronome() {
    if (metro.running) return;
    if (!metro.paused) {
      const cfg = readTempoConfig();
      metro.phases = cfg.list;
      metro.targetReps = cfg.reps;
      metro.currentRep = 1;
      metro.totalTutSec = 0;
      metro.inPrep = true;
      metro.prepRemaining = 3;
      metro.lastWholeSecAnnounced = 3;
      if (metro.soundEnabled) playTone(440, 0.1, 'sine', 0.12);
      renderMetronomeUI('idle', '預備就位', 3, 3, '準備進入第一下');
    }
    metro.running = true;
    metro.paused = false;
    metro.lastTickMs = performance.now();

    document.getElementById('metro-start-btn').textContent = '進行中';
    document.getElementById('metro-pause-btn').disabled = false;

    metro.timerId = setInterval(() => {
      const now = performance.now();
      const dt = (now - metro.lastTickMs) / 1000;
      metro.lastTickMs = now;

      if (metro.inPrep) {
        metro.prepRemaining -= dt;
        const ceilSec = Math.ceil(metro.prepRemaining);
        if (ceilSec > 0 && ceilSec !== metro.lastWholeSecAnnounced) {
          metro.lastWholeSecAnnounced = ceilSec;
          if (metro.soundEnabled) playTone(440, 0.08, 'sine', 0.1);
        }
        if (metro.prepRemaining <= 0) {
          metro.inPrep = false;
          enterPhase(0);
        } else {
          renderMetronomeUI('idle', '預備就位', metro.prepRemaining, 3, '準備進入第一下');
        }
        return;
      }

      const p = metro.phases[metro.phaseIdx];
      metro.phaseElapsed += dt;
      metro.totalTutSec += dt;

      const remaining = p.dur - metro.phaseElapsed;
      const wholeElapsed = Math.floor(metro.phaseElapsed);
      if (wholeElapsed > 0 && wholeElapsed !== metro.lastWholeSecAnnounced && remaining > 0.15) {
        metro.lastWholeSecAnnounced = wholeElapsed;
        if (metro.soundEnabled) playTone(p.freq * 0.85, 0.06, 'sine', 0.08);
      }

      if (remaining <= 0) {
        const nextIdx = metro.phaseIdx + 1;
        if (nextIdx < metro.phases.length) {
          enterPhase(nextIdx);
        } else if (metro.currentRep < metro.targetReps) {
          metro.currentRep += 1;
          enterPhase(0);
        } else {
          if (metro.soundEnabled) playTone(880, 0.3, 'triangle', 0.18);
          if (metro.voiceEnabled) speakZh('完成一組');
          stopMetronome(false);
          metro.paused = false;
          document.getElementById('metro-start-btn').textContent = '再來一組';
          renderMetronomeUI('idle', '本組完成', 0, 1, `累積張力時間 ${Math.round(metro.totalTutSec)} 秒`);
          toast(`完成 ${metro.targetReps} 下，累積 TUT ${Math.round(metro.totalTutSec)} 秒。`);
          return;
        }
      } else {
        renderMetronomeUI(p.key, p.label, remaining, p.dur, p.cue);
      }
    }, 80);
  }

  let restTimerId = null;
  let restRemaining = 0;

  function startRestTimer(seconds) {
    if (restTimerId) clearInterval(restTimerId);
    restRemaining = seconds;
    const lbl = document.getElementById('rest-timer-label');
    lbl.textContent = `組間休息倒數：${restRemaining}s`;

    restTimerId = setInterval(() => {
      restRemaining -= 1;
      if (restRemaining <= 0) {
        clearInterval(restTimerId);
        restTimerId = null;
        lbl.textContent = '休息結束';
        playTone(784, 0.25, 'triangle', 0.16);
        toast('組間休息時間結束。');
      } else {
        lbl.textContent = `組間休息倒數：${restRemaining}s`;
      }
    }, 1000);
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
        const hasEfficacy = Number.isFinite(s.activeTutSec) || Number.isFinite(s.corridorMatchRate);
        const rightMeta = hasEfficacy
          ? `${s.reps || 0} 下 · 吻合 ${Number.isFinite(s.corridorMatchRate) ? `${s.corridorMatchRate}%` : '—'} · 掉速 ${Number.isFinite(s.peakToFinalDropPct) ? `${s.peakToFinalDropPct}%` : '—'}`
          : (s.mode ? `完成 ${s.reps || 0} 下` : `感受度 ${s.rating || 3}/5`);
        const bodyText = hasEfficacy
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

    document.getElementById('train-exercise')?.addEventListener('input', updateMmcExerciseLabel);

    // MMC Template Pill Popover & View Toggle
    document.getElementById('mmc-template-pill')?.addEventListener('click', (e) => {
      const menu = document.getElementById('mmc-template-menu');
      if (!menu) return;
      const nextHidden = !menu.hidden;
      menu.hidden = nextHidden;
      e.currentTarget.setAttribute('aria-expanded', String(!nextHidden));
    });

    document.getElementById('mmc-view-template-btn')?.addEventListener('click', () => setMmcCanvasView('template'));
    document.getElementById('mmc-view-wave-btn')?.addEventListener('click', () => setMmcCanvasView('wave'));

    // MMC Half-Height Settings & Thresholds Drawer
    document.getElementById('mmc-settings-btn')?.addEventListener('click', (e) => {
      const drawer = document.getElementById('mmc-settings-drawer');
      if (!drawer) return;
      const opening = drawer.hidden;
      drawer.hidden = !opening;
      e.currentTarget.setAttribute('aria-expanded', String(opening));
      if (opening) syncMmcConfigControls();
    });

    document.getElementById('mmc-settings-close-btn')?.addEventListener('click', closeMmcSettingsDrawer);

    const applyMmcConfigChange = (partial) => {
      mmcLive.config = sanitizeMmcConfigLocal({ ...mmcLive.config, ...partial });
      syncMmcConfigControls();
      if (mmcLive.segmentedReps.length > 0 && !isMmcDemoMode()) {
        scoreSegmentedRepsAndRender(mmcLive.postSet);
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

    document.getElementById('mmc-cfg-k')?.addEventListener('input', (e) => {
      applyMmcConfigChange({ kStrict: Number(e.target.value) });
    });
    document.getElementById('mmc-cfg-exceed')?.addEventListener('input', (e) => {
      applyMmcConfigChange({ maxExceedPct: Number(e.target.value) });
    });
    document.getElementById('mmc-cfg-jerk')?.addEventListener('input', (e) => {
      applyMmcConfigChange({ maxLogJerk: Number(e.target.value) });
    });
    document.getElementById('mmc-cfg-order-con')?.addEventListener('click', () => {
      applyMmcConfigChange({ phaseOrder: 'con_first' });
    });
    document.getElementById('mmc-cfg-order-ecc')?.addEventListener('click', () => {
      applyMmcConfigChange({ phaseOrder: 'ecc_first' });
    });

    // Inertial Motion Sensor, Thumb Bar & Simulators
    document.getElementById('mmc-motion-start-btn')?.addEventListener('click', startMotionSensor);
    document.getElementById('mmc-motion-stop-btn')?.addEventListener('click', finishActiveMmcSet);
    document.getElementById('mmc-again-btn')?.addEventListener('click', () => {
      resetMmcSession();
      updateMmcHud('idle', '待機中', '準備開始下一組感測', 0);
      startMotionSensor();
    });
    document.getElementById('mmc-breakdown-toggle-btn')?.addEventListener('click', () => {
      mmcLive.breakdownOpen = !mmcLive.breakdownOpen;
      renderMmcRepBreakdown();
    });
    document.getElementById('mmc-motion-sim-ok-btn')?.addEventListener('click', () => startMotionSimulation('controlled_fatigue'));
    document.getElementById('mmc-motion-sim-fast-btn')?.addEventListener('click', () => startMotionSimulation('eccentric_fast'));

    // MMC Demo-Set Template Controls
    document.getElementById('mmc-demo-start-btn')?.addEventListener('click', enterMmcDemoMode);
    document.getElementById('mmc-idle-demo-btn')?.addEventListener('click', enterMmcDemoMode);
    document.getElementById('mmc-hint-demo-btn')?.addEventListener('click', enterMmcDemoMode);
    document.getElementById('mmc-demo-record-btn')?.addEventListener('click', startMmcDemoRecording);
    document.getElementById('mmc-demo-ready-cancel-btn')?.addEventListener('click', cancelMmcDemoMode);
    document.getElementById('mmc-demo-cancel-btn')?.addEventListener('click', cancelMmcDemoMode);

    document.getElementById('mmc-demo-finish-btn')?.addEventListener('click', () => {
      stopMotionTracking();

      if (!window.SignalTemplate) {
        mmcLive.demoPhase = 'idle';
        updateTemplateStatusUi();
        return;
      }
      const seg = window.SignalTemplate.trimAndSegmentMmc(mmcLive.rawSamples, mmcLive.dsp.sigmaNoise);
      if (seg.reps.length === 0) {
        mmcLive.demoPhase = 'demo_ready';
        setMmcCanvasView('wave');
        updateTemplateStatusUi();
        updateMmcHud('demo', '偵測不足', '未偵測到完整反覆次數，請再點「開始錄製示範」重試', 0);
        toast('未偵測到完整示範反覆次數，請再點「開始錄製示範」重試。');
        return;
      }

      mmcLive.demoPhase = 'idle';
      const tpl = window.SignalTemplate.buildMmcTemplate(seg.reps, {
        phaseOrder: mmcLive.config.phaseOrder,
        periodSec: seg.periodSec,
        pcaAxis: seg.pcaAxis,
      });
      const templates = loadTemplates();
      templates.mmc = tpl;
      saveTemplates(templates);
      resetMmcSession();
      setMmcCanvasView('template');
      updateTemplateStatusUi();

      const trimmedPct = Math.round((1 - seg.trimSummary.keptSamples / Math.max(1, seg.trimSummary.totalSamples)) * 100);
      const dropMsg = seg.trimSummary.droppedEdgeReps > 0 ? `（剔除 ${seg.trimSummary.droppedEdgeReps} 段邊界雜訊）` : '';
      const periodNote = seg.periodSec ? ` · 週期 ${seg.periodSec}s` : '';
      toast(`已裁減 ${trimmedPct}% 前後空白${dropMsg}，擷取 ${tpl.repCount} 下${periodNote}建立肌肉念動模板！`);
      updateMmcHud('on_form', '模板已就緒', `平均 ${tpl.meanDurSec}s/下 · 估算發力/離心 ${tpl.meanEstConSec}/${tpl.meanEstEccSec}s`, tpl.repCount);
    });

    document.getElementById('mmc-demo-clear-btn')?.addEventListener('click', () => {
      const templates = loadTemplates();
      templates.mmc = null;
      saveTemplates(templates);
      const menu = document.getElementById('mmc-template-menu');
      const pill = document.getElementById('mmc-template-pill');
      if (menu) menu.hidden = true;
      if (pill) pill.setAttribute('aria-expanded', 'false');
      resetMmcSession();
      updateTemplateStatusUi();
      updateMmcHud('idle', '模板已清除', '已移除肌肉念動示範模板', 0);
      toast('已清除肌肉念動示範模板。');
    });

    document.getElementById('save-mmc-btn')?.addEventListener('click', () => {
      const exerciseName = getExerciseName();
      const sets = loadTrainSets();
      const summary = mmcLive.setSummary;
      const scoredWithTotal = mmcLive.repScores.filter((r) => Number.isFinite(r.total));
      const avgTplScore = scoredWithTotal.length > 0
        ? Math.round(scoredWithTotal.reduce((a, b) => a + b.total, 0) / scoredWithTotal.length)
        : null;
      const repsDetail = (summary?.reps || []).map((r) => ({
        repIndex: r.repIndex,
        durSec: r.durSec,
        estConSec: r.estConSec,
        estEccSec: r.estEccSec,
        areaBalanceRatio: r.areaBalanceRatio,
        phaseConfidence: r.phaseConfidence,
        peakPos: r.peakPos,
        dropPctFromSetBest: r.dropPctFromSetBest,
        logDurRatio: r.logDurRatio,
        logPeakRatio: r.logPeakRatio,
        logJerkRatio: r.logJerkRatio,
        corridorExceedPct: r.corridorExceedPct,
        status: r.status,
        isAnomaly: r.isAnomaly,
        anomalyReasons: r.anomalyReasons,
        total: r.total,
      }));

      sets.unshift({
        type: 'mmc',
        mode: 'motion',
        createdAt: new Date().toISOString(),
        exercise: exerciseName,
        reps: summary?.repCount || 0,
        activeTutSec: summary?.activeTutSec ?? 0,
        totalSetSec: summary?.totalSetSec ?? 0,
        peakToFinalDropPct: summary?.peakToFinalDropPct ?? 0,
        corridorMatchRate: summary?.corridorMatchRate ?? 0,
        meanEstConSec: summary?.meanEstConSec ?? 0,
        meanEstEccSec: summary?.meanEstEccSec ?? 0,
        setOutcome: summary?.setOutcome || 'empty',
        templateScore: avgTplScore,
        repsDetail,
        summary: summary && summary.repCount > 0
          ? `TUT ${summary.activeTutSec.toFixed(1)}s / ${summary.totalSetSec.toFixed(1)}s · 掉速 ${summary.peakToFinalDropPct.toFixed(1)}% · 吻合 ${summary.corridorMatchRate.toFixed(1)}%`
          : '已完成感測紀錄',
      });
      saveTrainSets(sets);
      renderTrainSets();
      toast(`已儲存「${exerciseName}」MMC 組紀錄。`);
    });

    // Metronome
    document.getElementById('toggle-beep-sound').addEventListener('click', (e) => {
      metro.soundEnabled = !metro.soundEnabled;
      e.currentTarget.setAttribute('aria-pressed', String(metro.soundEnabled));
    });

    document.getElementById('toggle-voice-cue').addEventListener('click', (e) => {
      metro.voiceEnabled = !metro.voiceEnabled;
      e.currentTarget.setAttribute('aria-pressed', String(metro.voiceEnabled));
      if (metro.voiceEnabled) speakZh('語音提示已開啟');
    });

    document.getElementById('metro-start-btn').addEventListener('click', startMetronome);
    document.getElementById('metro-pause-btn').addEventListener('click', () => stopMetronome(false));
    document.getElementById('metro-reset-btn').addEventListener('click', () => stopMetronome(true));

    document.querySelectorAll('.rest-preset').forEach((btn) => {
      btn.addEventListener('click', () => startRestTimer(Number(btn.dataset.sec) || 90));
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
        reps: metro.currentRep || Number(document.getElementById('tempo-target-reps').value) || 0,
        tutSec: Math.round(metro.totalTutSec),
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
        scoreSegmentedRepsAndRender(mmcLive.postSet);
      } else {
        drawMmcCanvas();
      }
    });
    window.addEventListener('body-autopilot:tab-changed', (ev) => {
      if (ev.detail?.tab !== 'train') {
        stopMotionTracking();
        closeMmcSettingsDrawer();
        if (mmcLive.demoPhase === 'demo_recording') {
          mmcLive.demoPhase = 'demo_ready';
          updateTemplateStatusUi();
        }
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
      stepInertialSample,
      generateSimulatedAccelSample,
      accelToColor,
    };
  }
})();
