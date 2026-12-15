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
    if (subName !== 'mmc') stopMotionTracking();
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
  }

  // ---------- Module 2: Pure-Accelerometer Adaptive Motion Engine ----------
  const MOTION_BUF_MAX = 240;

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
      aRef: 1.5,
      eRef: 1.5,
      jRef: 12.0,
      tEnter: 0.45,
      tExit: 0.22,
      tShockA: 2.33,
      tShockJ: 19.8,
      phase: 'IDLE',
      repSign: null,
      pendingSign: 1,
      repCount: 0,
      repStartT: 0,
      enterHold: 0,
      exitHold: 0,
      peakPos: 0,
      peakNeg: 0,
      peakJerkNeg: 0,
      shockFlagged: false,
      repPeaks: [],
      basePeak: null,
      fatigueStreak: 0,
      fatigueRatio: 0,
      lastAlertT: -Infinity,
      lastTurnaroundT: -Infinity,
      smoothMaxAbs: 1.0,
      range: 1.25,
      buf: [],
    };
  }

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

    if (s.phase === 'IDLE' && Math.abs(s.aDom) < Math.max(0.6, 4 * s.sigmaNoise)) {
      const alphaN = dt / (2.0 + dt);
      s.muNoise = (1 - alphaN) * s.muNoise + alphaN * s.aDom;
      s.madNoise = (1 - alphaN) * s.madNoise + alphaN * Math.abs(s.aDom - s.muNoise);
      s.sigmaNoise = clamp(1.253 * s.madNoise, 0.04, 0.50);
    }

    s.tEnter = Math.max(4.5 * s.sigmaNoise, 0.28 * s.aRef);
    s.tExit = Math.max(2.2 * s.sigmaNoise, 0.12 * s.aRef);
    s.tShockA = Math.max(6.0 * s.sigmaNoise, 1.55 * s.eRef);
    s.tShockJ = Math.max(18.0, 1.65 * s.jRef);

    const events = [];
    const activeSign = s.repSign !== null ? s.repSign : (s.aDom >= 0 ? 1 : -1);
    const signedA = s.aDom * (s.phase === 'IDLE' ? activeSign : s.pendingSign);

    const completeRep = (reenterConcentric) => {
      const completedStartT = s.repStartT;
      const completedSign = s.pendingSign;
      if (s.repSign === null) s.repSign = s.pendingSign;
      s.repCount += 1;
      s.repPeaks.push(s.peakPos);

      events.push({
        type: 'REP_COMPLETE',
        repCount: s.repCount,
        startT: completedStartT,
        endT: nowSec,
        domSign: completedSign,
      });

      if (s.repCount === 1) {
        s.aRef = Math.max(0.8, s.peakPos);
        s.eRef = Math.max(0.8, s.peakNeg);
        s.jRef = Math.max(8.0, s.peakJerkNeg);
        s.basePeak = s.peakPos;
      } else {
        s.aRef = 0.75 * s.aRef + 0.25 * s.peakPos;
        if (!s.shockFlagged) {
          s.eRef = 0.75 * s.eRef + 0.25 * s.peakNeg;
          s.jRef = 0.75 * s.jRef + 0.25 * s.peakJerkNeg;
        }
        if (s.repCount === 2) {
          s.basePeak = 0.5 * (s.repPeaks[0] + s.repPeaks[1]);
        } else if (s.basePeak > 0) {
          s.fatigueRatio = 1 - s.peakPos / s.basePeak;
          if (s.fatigueRatio >= 0.20) {
            s.fatigueStreak += 1;
          } else {
            s.fatigueStreak = 0;
          }
          if (s.fatigueStreak >= 2 || s.fatigueRatio >= 0.25) {
            s.lastAlertT = nowSec;
            events.push({
              type: 'FATIGUE_SLOWDOWN',
              repCount: s.repCount,
              fatigueRatio: s.fatigueRatio,
            });
          }
        }
      }

      if (reenterConcentric) {
        s.phase = 'CONCENTRIC';
        s.repStartT = nowSec;
        s.peakPos = signedA;
        s.peakNeg = 0;
        s.peakJerkNeg = 0;
        s.shockFlagged = false;
        s.exitHold = 0;
      } else {
        s.phase = 'IDLE';
      }
    };

    if (s.phase === 'IDLE') {
      if (Math.abs(s.aDom) > s.tEnter && (s.repSign === null || signedA > s.tEnter)) {
        s.enterHold += dt;
      } else {
        s.enterHold = 0;
      }
      if (s.enterHold >= 0.04) {
        s.pendingSign = s.repSign !== null ? s.repSign : (s.aDom >= 0 ? 1 : -1);
        s.phase = 'CONCENTRIC';
        s.repStartT = nowSec;
        s.peakPos = Math.abs(s.aDom);
        s.peakNeg = 0;
        s.peakJerkNeg = 0;
        s.shockFlagged = false;
        s.exitHold = 0;
        if (nowSec - s.lastTurnaroundT > 0.9) {
          s.lastTurnaroundT = nowSec;
          events.push({ type: 'TURNAROUND' });
        }
      }
    } else if (s.phase === 'CONCENTRIC') {
      s.peakPos = Math.max(s.peakPos, signedA);
      if (signedA < -s.tEnter) {
        s.phase = 'ECCENTRIC';
        s.peakNeg = -signedA;
        s.peakJerkNeg = Math.abs(s.jerk);
      } else if (nowSec - s.repStartT > 4.0) {
        s.phase = 'IDLE';
      }
    } else if (s.phase === 'ECCENTRIC') {
      s.peakNeg = Math.max(s.peakNeg, -signedA);
      s.peakJerkNeg = Math.max(s.peakJerkNeg, Math.abs(s.jerk));

      const extremePreCalib = s.repCount === 0 && s.peakNeg > Math.max(6.5, 8 * s.sigmaNoise);
      const postCalibShock = s.repCount >= 1 && (s.peakJerkNeg > s.tShockJ || s.peakNeg > s.tShockA);
      if ((extremePreCalib || postCalibShock) && !s.shockFlagged) {
        s.shockFlagged = true;
        if (nowSec - s.lastAlertT > 0.8) {
          s.lastAlertT = nowSec;
          events.push({
            type: 'ECCENTRIC_SHOCK',
            peakNeg: s.peakNeg,
            tShockA: s.tShockA,
          });
        }
      }

      if (Math.abs(s.aDom) < s.tExit) {
        s.exitHold += dt;
      } else {
        s.exitHold = 0;
      }

      const nextConcentric = signedA > s.tEnter;
      if ((s.exitHold >= 0.10 || nextConcentric) && nowSec - s.repStartT >= 0.45) {
        completeRep(nextConcentric);
      } else if (nowSec - s.repStartT > 6.0) {
        s.phase = 'IDLE';
      }
    }

    s.buf.push({ aDom: s.aDom, shock: s.shockFlagged });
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

    return events;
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
    voiceEnabled: true,
    sonifyEnabled: true,
    alertsCount: 0,
    fatigueReached: false,
    lastInterruptMs: 0,
    events: [],
    motionListening: false,
    motionHandler: null,
    motionSimTimer: null,
    demoMode: false,
    rawSamples: [],
    repScores: [],
    scoredRepCount: 0,
    lastDspEvalMs: 0,
    dsp: createInertialState(),
  };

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

    const mmcStatus = document.getElementById('mmc-template-status');
    const mmcClear = document.getElementById('mmc-demo-clear-btn');
    if (mmcStatus && mmcClear) {
      if (mmcLive.demoMode) {
        mmcStatus.textContent = '示範組感測中…';
      } else if (templates.mmc) {
        const t = templates.mmc;
        mmcStatus.textContent = `已建立 (${t.repCount} 下 · ${t.meanDurSec}s/下)`;
      } else {
        mmcStatus.textContent = '尚未建立模板';
      }
      mmcClear.hidden = !templates.mmc;
    }
  }

  function updateMmcHud(stateName, badgeText, cueText, metricText) {
    const banner = document.getElementById('mmc-live-banner');
    if (!banner) return;
    banner.dataset.state = stateName;
    document.getElementById('mmc-live-badge').textContent = badgeText;
    document.getElementById('mmc-live-cue').textContent = cueText;
    document.getElementById('mmc-kpi-reps').textContent = `${mmcLive.dsp.repCount} 下`;
    document.getElementById('mmc-kpi-alerts').textContent = `${mmcLive.alertsCount} 次`;
    if (metricText !== undefined) {
      document.getElementById('mmc-kpi-metric').textContent = metricText;
    }
    const tplScoreEl = document.getElementById('mmc-kpi-template-score');
    if (tplScoreEl) {
      if (mmcLive.repScores.length > 0) {
        const latest = mmcLive.repScores[mmcLive.repScores.length - 1];
        const avg = Math.round(mmcLive.repScores.reduce((a, b) => a + b.total, 0) / mmcLive.repScores.length);
        tplScoreEl.textContent = `${latest.total} (均 ${avg})`;
      } else {
        tplScoreEl.textContent = '—';
      }
    }
    const repsEl = document.getElementById('mmc-kpi-reps');
    if (repsEl) {
      const displayReps = Math.max(mmcLive.dsp.repCount, mmcLive.scoredRepCount || 0);
      repsEl.textContent = `${displayReps} 下`;
    }
  }

  function renderMmcEventLog() {
    const list = document.getElementById('mmc-event-log');
    const empty = document.getElementById('mmc-event-empty');
    if (!list || !empty) return;
    list.innerHTML = '';
    empty.hidden = mmcLive.events.length > 0;
    for (const ev of mmcLive.events.slice(0, 12)) {
      const li = document.createElement('li');
      li.className = `mmc-event-item${ev.level === 'warn' ? ' is-warn' : ev.level === 'fatigue' ? ' is-fatigue' : ''}`;
      li.innerHTML = `<span>${ev.text}</span><span class="mmc-event-time tabular-nums">${ev.time}</span>`;
      list.appendChild(li);
    }
  }

  function appendMmcEvent(level, text) {
    const d = new Date();
    const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
    mmcLive.events.unshift({ level, text, time });
    if (mmcLive.events.length > 20) mmcLive.events.length = 20;
    renderMmcEventLog();
  }

  function triggerMmcInterrupt({ level, voiceText, logText, freq = 520, isAlert = false }) {
    const now = performance.now();
    const minGap = level === 'ok' ? 900 : 1600;
    if (now - mmcLive.lastInterruptMs < minGap) return false;
    mmcLive.lastInterruptMs = now;

    if (isAlert) mmcLive.alertsCount += 1;
    if (mmcLive.sonifyEnabled) {
      playTone(freq, level === 'warn' ? 0.22 : 0.14, level === 'warn' ? 'sawtooth' : 'triangle', 0.15);
    }
    if (mmcLive.voiceEnabled && voiceText) {
      speakZh(voiceText);
    }

    const badge = level === 'warn' ? '離心衝擊警告' : level === 'fatigue' ? '力竭掉速' : '發力轉折';
    updateMmcHud(level, badge, logText);
    appendMmcEvent(level, logText);
    return true;
  }

  function resetMmcSession() {
    mmcLive.alertsCount = 0;
    mmcLive.fatigueReached = false;
    mmcLive.lastInterruptMs = 0;
    mmcLive.events = [];
    mmcLive.rawSamples = [];
    mmcLive.repScores = [];
    mmcLive.scoredRepCount = 0;
    mmcLive.lastDspEvalMs = 0;
    mmcLive.dsp = createInertialState();
    renderMmcEventLog();
    updateMmcHud('ok', '感測中', '追蹤主運動軸線性加速度（自適應門檻已啟用）', '0.00 m/s²');
    drawMotionWaveformCanvas();
  }

  function drawMotionWaveformCanvas() {
    const canvas = document.getElementById('mmc-motion-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const { width, height } = canvas;
    const s = mmcLive.dsp;
    const R = s.range;
    const pad = 16;
    const plotH = height - pad * 2;
    const yAt = (v) => pad + (plotH * 0.5) * (1 - clamp(v, -R, R) / R);

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);

    const yExitTop = yAt(s.tExit);
    const yExitBot = yAt(-s.tExit);
    ctx.fillStyle = '#E6F6EF';
    ctx.fillRect(0, yExitTop, width, Math.max(1, yExitBot - yExitTop));

    const yZero = yAt(0);
    ctx.strokeStyle = '#D5DCE4';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, yZero);
    ctx.lineTo(width, yZero);
    ctx.stroke();

    ctx.save();
    ctx.strokeStyle = '#D97706';
    ctx.lineWidth = 1;
    ctx.setLineDash([6, 4]);
    [s.tEnter, -s.tEnter].forEach((thr) => {
      if (Math.abs(thr) <= R) {
        const yy = yAt(thr);
        ctx.beginPath();
        ctx.moveTo(0, yy);
        ctx.lineTo(width, yy);
        ctx.stroke();
      }
    });

    ctx.strokeStyle = '#94A3B8';
    ctx.setLineDash([2, 4]);
    [s.tExit, -s.tExit].forEach((thr) => {
      if (Math.abs(thr) <= R) {
        const yy = yAt(thr);
        ctx.beginPath();
        ctx.moveTo(0, yy);
        ctx.lineTo(width, yy);
        ctx.stroke();
      }
    });

    const shockSign = -(s.repSign ?? 1);
    const shockVal = shockSign * s.tShockA;
    if (Math.abs(shockVal) <= R) {
      const yShock = yAt(shockVal);
      ctx.strokeStyle = '#DC2626';
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(0, yShock);
      ctx.lineTo(width, yShock);
      ctx.stroke();
    }
    ctx.restore();

    ctx.fillStyle = '#515C6B';
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`+${R.toFixed(1)} m/s²`, 6, pad + 8);
    ctx.fillText('0', 6, yZero - 3);
    ctx.fillText(`-${R.toFixed(1)} m/s²`, 6, height - 6);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#515C6B';
    ctx.fillText(`進入 ±${s.tEnter.toFixed(2)} · 衝擊 ${s.tShockA.toFixed(1)} m/s²`, width - 8, pad + 8);
    ctx.textAlign = 'left';

    if (s.buf.length < 2) {
      ctx.fillStyle = '#7D8897';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('啟動慣性感測或模擬測試以檢視線性加速度波形', width / 2, yZero - 12);
      ctx.textAlign = 'left';
      return;
    }

    for (let i = 1; i < s.buf.length; i += 1) {
      const x1 = ((i - 1) / (MOTION_BUF_MAX - 1)) * width;
      const x2 = (i / (MOTION_BUF_MAX - 1)) * width;
      const y1 = yAt(s.buf[i - 1].aDom);
      const y2 = yAt(s.buf[i].aDom);
      ctx.strokeStyle = s.buf[i].shock ? '#DC2626' : '#0F7A52';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
  }

  function evaluateMmcTemplateLive(activeTemplate, includeTrailing = false) {
    if (!activeTemplate || !window.SignalTemplate || mmcLive.rawSamples.length < 40) return;
    const seg = window.SignalTemplate.trimAndSegmentMmc(mmcLive.rawSamples, mmcLive.dsp.sigmaNoise, {
      periodHintSec: activeTemplate.periodSec,
    });
    const maxReady = includeTrailing ? seg.reps.length : Math.max(0, seg.reps.length - 1);
    while (mmcLive.scoredRepCount < maxReady) {
      const repIdx = mmcLive.scoredRepCount;
      const score = window.SignalTemplate.scoreMmcRep(seg.reps[repIdx], activeTemplate);
      mmcLive.scoredRepCount += 1;
      if (score) {
        mmcLive.repScores.push(score);
        appendMmcEvent(
          score.total >= 75 ? 'ok' : 'warn',
          `第 ${mmcLive.scoredRepCount} 下評分 ${score.total} 分（波形 ${score.shapeScore} · 節奏 ${score.tempoScore} · 發力 ${score.intensityScore}）`
        );
        updateMmcHud(
          score.total >= 75 ? 'ok' : 'warn',
          `模板評分 ${score.total}`,
          `波形 ${score.shapeScore} · 節奏 ${score.tempoScore} · 發力 ${score.intensityScore}`
        );
      }
    }
  }

  function ingestAccelerationSample(ax, ay, az, hasLinearAcc, nowMs, totalVec = null) {
    const s = mmcLive.dsp;
    const tSec = nowMs / 1000;
    const events = stepInertialSample(s, ax, ay, az, hasLinearAcc, tSec);

    mmcLive.rawSamples.push({
      tSec,
      ax: totalVec ? totalVec.ax : ax,
      ay: totalVec ? totalVec.ay : ay,
      az: totalVec ? totalVec.az : az,
      aDom: s.aDom,
      jerk: s.jerk,
    });
    if (mmcLive.rawSamples.length > 3600) mmcLive.rawSamples.shift();

    const metricEl = document.getElementById('mmc-kpi-metric');
    if (metricEl) {
      metricEl.textContent = `${s.aDom >= 0 ? '+' : ''}${s.aDom.toFixed(2)} m/s²`;
    }
    const repsEl = document.getElementById('mmc-kpi-reps');
    if (repsEl) {
      repsEl.textContent = `${Math.max(s.repCount, mmcLive.scoredRepCount)} 下`;
    }
    const subEl = document.getElementById('mmc-live-sub');
    if (subEl) {
      subEl.textContent = `動態範圍 ±${s.range.toFixed(1)} m/s² · 雜訊 ${s.sigmaNoise.toFixed(2)} · 門檻 ±${s.tEnter.toFixed(2)}`;
    }

    const activeTemplate = !mmcLive.demoMode ? loadTemplates().mmc : null;
    if (activeTemplate && nowMs - mmcLive.lastDspEvalMs >= 350) {
      mmcLive.lastDspEvalMs = nowMs;
      evaluateMmcTemplateLive(activeTemplate, false);
    }

    for (const ev of events) {
      if (ev.type === 'ECCENTRIC_SHOCK') {
        triggerMmcInterrupt({
          level: 'warn',
          voiceText: '離心太快，控制下放',
          logText: `離心衝擊過高（${ev.peakNeg.toFixed(1)} > ${ev.tShockA.toFixed(1)} m/s²）`,
          freq: 698,
          isAlert: true,
        });
      } else if (ev.type === 'FATIGUE_SLOWDOWN') {
        if (!mmcLive.fatigueReached) {
          mmcLive.fatigueReached = true;
          triggerMmcInterrupt({
            level: 'fatigue',
            voiceText: '力竭區，穩住節奏',
            logText: `第 ${ev.repCount} 下峰值加速度下降 ${Math.round(ev.fatigueRatio * 100)}%（進入力竭區）`,
            freq: 440,
          });
        }
      } else if (ev.type === 'TURNAROUND') {
        if (mmcLive.sonifyEnabled) playTone(523, 0.1, 'sine', 0.11);
        if (mmcLive.voiceEnabled) speakZh('發力');
        updateMmcHud('ok', '發力中', '穩住發力軌跡');
      }
    }

    drawMotionWaveformCanvas();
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
    const startBtn = document.getElementById('mmc-motion-start-btn');
    const stopBtn = document.getElementById('mmc-motion-stop-btn');
    if (startBtn) startBtn.disabled = false;
    if (stopBtn) stopBtn.disabled = true;
  }

  async function startMotionSensor() {
    stopMotionTracking();
    ensureAudioCtx();
    if (!('DeviceMotionEvent' in window)) {
      updateMmcHud('warn', '不支援感測', '此裝置無加速度計，請改用下方模擬按鈕測試');
      return;
    }
    try {
      if (typeof DeviceMotionEvent.requestPermission === 'function') {
        const perm = await DeviceMotionEvent.requestPermission();
        if (perm !== 'granted') {
          updateMmcHud('warn', '未授權', '需要動作感測權限才能讀取加速度計');
          return;
        }
      }
    } catch (err) {
      updateMmcHud('warn', '授權失敗', `無法取得動作感測權限（${err.message}）`);
      return;
    }

    resetMmcSession();
    mmcLive.motionListening = true;
    document.getElementById('mmc-motion-start-btn').disabled = true;
    document.getElementById('mmc-motion-stop-btn').disabled = false;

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
  }

  function startMotionSimulation(scenario) {
    stopMotionTracking();
    resetMmcSession();
    ensureAudioCtx();

    const startMs = performance.now();
    const durationSec = scenario === 'eccentric_fast' ? 9.2 : 11.4;
    const repIdxRef = { current: 0 };
    document.getElementById('mmc-motion-stop-btn').disabled = false;

    mmcLive.motionSimTimer = setInterval(() => {
      const nowMs = performance.now();
      const tSec = (nowMs - startMs) / 1000;
      if (tSec > durationSec) {
        stopMotionTracking();
        const activeTemplate = !mmcLive.demoMode ? loadTemplates().mmc : null;
        if (activeTemplate) evaluateMmcTemplateLive(activeTemplate, true);
        updateMmcHud(
          mmcLive.fatigueReached ? 'fatigue' : 'ok',
          '模擬完成',
          `完成 ${Math.max(mmcLive.dsp.repCount, mmcLive.scoredRepCount)} 下 · 提示 ${mmcLive.alertsCount} 次`
        );
        return;
      }
      const [ax, ay, az] = generateSimulatedAccelSample(scenario, tSec, repIdxRef);
      ingestAccelerationSample(ax, ay, az, true, nowMs);
    }, 25);
  }

  function renderMmcModule() {
    const metricLbl = document.getElementById('mmc-kpi-metric-label');
    if (metricLbl) metricLbl.textContent = '即時加速度';
    drawMotionWaveformCanvas();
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
        const modeLabel = s.mode === 'motion' ? '慣性感測' : s.mode === 'pose' ? '姿態紀錄' : '感測';
        const tplMeta = s.templateScore !== null && s.templateScore !== undefined
          ? ` · 模板 ${s.templateScore}/100`
          : '';
        const rightMeta = s.mode
          ? `完成 ${s.reps || 0} 下 · 提示 ${s.alertsCount || 0} 次${s.fatigueReached ? ' · 已達力竭段' : ''}${tplMeta}`
          : `感受度 ${s.rating || 3}/5`;
        li.innerHTML = `
          <div class="history-item-head tabular-nums">
            <span>[${modeLabel}] ${s.exercise} · ${timeStr}</span>
            <span>${rightMeta}</span>
          </div>
          <p class="history-item-body">${s.summary || s.note || '已完成組中感測紀錄'}</p>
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

    document.getElementById('mmc-toggle-voice').addEventListener('click', (e) => {
      mmcLive.voiceEnabled = !mmcLive.voiceEnabled;
      e.currentTarget.setAttribute('aria-pressed', String(mmcLive.voiceEnabled));
      if (mmcLive.voiceEnabled) speakZh('語音提示已開啟');
    });

    document.getElementById('mmc-toggle-sonify').addEventListener('click', (e) => {
      mmcLive.sonifyEnabled = !mmcLive.sonifyEnabled;
      e.currentTarget.setAttribute('aria-pressed', String(mmcLive.sonifyEnabled));
      if (mmcLive.sonifyEnabled) playTone(523, 0.12, 'sine', 0.14);
    });

    // Inertial Motion Sensor & Simulators
    document.getElementById('mmc-motion-start-btn').addEventListener('click', startMotionSensor);
    document.getElementById('mmc-motion-stop-btn').addEventListener('click', () => {
      stopMotionTracking();
      const activeTemplate = !mmcLive.demoMode ? loadTemplates().mmc : null;
      if (activeTemplate) evaluateMmcTemplateLive(activeTemplate, true);
      updateMmcHud('idle', '已停止', '慣性感測已停止');
    });
    document.getElementById('mmc-motion-sim-ok-btn').addEventListener('click', () => startMotionSimulation('controlled_fatigue'));
    document.getElementById('mmc-motion-sim-fast-btn').addEventListener('click', () => startMotionSimulation('eccentric_fast'));

    // MMC Demo-Set Template Controls
    document.getElementById('mmc-demo-start-btn').addEventListener('click', () => {
      mmcLive.demoMode = true;
      resetMmcSession();
      document.getElementById('mmc-demo-start-btn').disabled = true;
      document.getElementById('mmc-demo-finish-btn').disabled = false;
      updateTemplateStatusUi();
      updateMmcHud('ok', '示範錄製模式', '請啟動慣性感測或模擬測試完成 2-5 下標準示範，再點「完成示範建模板」');
      toast('已進入肌肉念動示範錄製模式。');
    });

    document.getElementById('mmc-demo-finish-btn').addEventListener('click', () => {
      stopMotionTracking();
      mmcLive.demoMode = false;
      document.getElementById('mmc-demo-start-btn').disabled = false;
      document.getElementById('mmc-demo-finish-btn').disabled = true;

      if (!window.SignalTemplate) return;
      const seg = window.SignalTemplate.trimAndSegmentMmc(mmcLive.rawSamples, mmcLive.dsp.sigmaNoise);
      if (seg.reps.length === 0) {
        updateTemplateStatusUi();
        toast('未偵測到完整示範反覆次數，請重新錄製示範組。');
        return;
      }

      const tpl = window.SignalTemplate.buildMmcTemplate(seg.reps, {
        periodSec: seg.periodSec,
        pcaAxis: seg.pcaAxis,
      });
      const templates = loadTemplates();
      templates.mmc = tpl;
      saveTemplates(templates);
      updateTemplateStatusUi();

      const trimmedPct = Math.round((1 - seg.trimSummary.keptSamples / Math.max(1, seg.trimSummary.totalSamples)) * 100);
      const dropMsg = seg.trimSummary.droppedEdgeReps > 0 ? `（剔除 ${seg.trimSummary.droppedEdgeReps} 段邊界雜訊）` : '';
      const periodNote = seg.periodSec ? ` · 週期 ${seg.periodSec}s` : '';
      toast(`已裁減 ${trimmedPct}% 前後空白${dropMsg}，擷取 ${tpl.repCount} 下${periodNote}建立肌肉念動模板！`);
      updateMmcHud('ok', '模板已就緒', `平均 ${tpl.meanDurSec}s/下 · 主軸峰值 ${tpl.meanPeakPos} m/s²`);
    });

    document.getElementById('mmc-demo-clear-btn').addEventListener('click', () => {
      const templates = loadTemplates();
      templates.mmc = null;
      saveTemplates(templates);
      mmcLive.repScores = [];
      updateTemplateStatusUi();
      updateMmcHud('idle', '模板已清除', '已移除肌肉念動示範模板');
      toast('已清除肌肉念動示範模板。');
    });

    document.getElementById('save-mmc-btn').addEventListener('click', () => {
      const exerciseName = getExerciseName();
      const sets = loadTrainSets();
      const latestEv = mmcLive.events[0]?.text || `感測完成（提示 ${mmcLive.alertsCount} 次）`;
      const avgTplScore = mmcLive.repScores.length > 0
        ? Math.round(mmcLive.repScores.reduce((a, b) => a + b.total, 0) / mmcLive.repScores.length)
        : null;
      sets.unshift({
        type: 'mmc',
        mode: 'motion',
        createdAt: new Date().toISOString(),
        exercise: exerciseName,
        reps: Math.max(mmcLive.dsp.repCount, mmcLive.scoredRepCount),
        alertsCount: mmcLive.alertsCount,
        fatigueReached: mmcLive.fatigueReached,
        templateScore: avgTplScore,
        summary: latestEv,
      });
      saveTrainSets(sets);
      renderTrainSets();
      toast(`已儲存「${exerciseName}」感測紀錄。`);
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
    updateTemplateStatusUi();
    renderMmcModule();
    renderIdlePathCanvas();
    renderTrainSets();
    window.addEventListener('body-autopilot:cloud-synced', renderTrainSets);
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
