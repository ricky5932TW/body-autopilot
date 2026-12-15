(() => {
  'use strict';

  const TRAIN_STORAGE_KEY = 'body_autopilot_train_v1';

  const EXERCISE_PRESETS = {
    db_bench: {
      name: '啞鈴臥推',
      tempo: [3, 1, 1, 0],
      targetMuscle: '胸大肌',
      turnaroundVoice: '夾胸推',
      fatigueVoice: '力竭區，穩住發力',
      phaseCues: {
        eccentric: '下放控制，感受胸肌拉長張力',
        bottom: '底部穩定停頓，不要借力彈起',
        concentric: '吐氣夾胸推起，手肘微收',
        top: '頂峰保持張力，勿完全鎖死關節',
      },
    },
    barbell_squat: {
      name: '槓鈴深蹲',
      tempo: [3, 1, 1, 0],
      targetMuscle: '股四頭肌／臀大肌',
      turnaroundVoice: '臀腿同推',
      fatigueVoice: '力竭區，撐住核心',
      phaseCues: {
        eccentric: '吸氣撐住腹壓，穩定下蹲',
        bottom: '髖低於膝停穩，膝蓋對齊腳尖',
        concentric: '臀腿同時發力向上推',
        top: '站穩換氣，準備下一反覆',
      },
    },
    rdl: {
      name: '羅馬尼亞硬舉 RDL',
      tempo: [3, 1, 1, 1],
      targetMuscle: '膕繩肌（腿後側）／臀大肌',
      turnaroundVoice: '夾臀站起',
      fatigueVoice: '力竭區，脊椎鎖緊',
      phaseCues: {
        eccentric: '臀部後推，感受腿後側拉緊',
        bottom: '脊椎中立停 1 秒，不圓背',
        concentric: '臀部往前推夾緊站起',
        top: '頂峰夾臀鎖定 1 秒',
      },
    },
    db_row: {
      name: '單臂啞鈴划船',
      tempo: [2, 0, 1, 2],
      targetMuscle: '背闊肌',
      turnaroundVoice: '夾背一秒',
      fatigueVoice: '力竭區，肘帶向腰',
      phaseCues: {
        eccentric: '肩胛慢慢向前下放伸展背闊',
        bottom: '底部不完全鬆掉',
        concentric: '手肘往腰際口袋帶起',
        top: '背肌頂峰擠壓 2 秒',
      },
    },
    lat_raise: {
      name: '啞鈴側平舉',
      tempo: [3, 0, 1, 1],
      targetMuscle: '中束三角肌',
      turnaroundVoice: '頂停一秒',
      fatigueVoice: '力竭區，推向兩側',
      phaseCues: {
        eccentric: '慢放抗衡重力，勿直接甩落',
        bottom: '保留微幅張力不完全垂到底',
        concentric: '手肘領先往兩側推開',
        top: '與肩同高停頓 1 秒',
      },
    },
  };

  // ---------- Storage & Audio Helpers ----------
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
    } catch {
      // Ignore quota errors
    }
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

  function getSelectedPreset() {
    const key = document.getElementById('train-exercise')?.value || 'db_bench';
    return EXERCISE_PRESETS[key] || EXERCISE_PRESETS.db_bench;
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
      // Timing & Gravity HPF
      tPrev: null,
      g: [0, 0, 0],
      gInit: false,

      // Dominant Axis (Oja's Rule) & Filtered Signal
      u: [0, 1, 0],
      aDom: 0,
      aDomPrev: 0,
      jerk: 0,

      // Adaptive Noise Floor & Hysteresis/Shock Thresholds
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

      // Rep & Fatigue State Machine
      phase: 'IDLE', // 'IDLE' | 'CONCENTRIC' | 'ECCENTRIC'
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

      // Canvas Auto-Range & Buffer
      smoothMaxAbs: 1.0,
      range: 1.25,
      buf: [], // { aDom, shock }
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

    // 2. Oja's Rule Dominant Axis Projection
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

    // 7 Hz LPF on dominant linear acceleration + 0.04s LPF on jerk
    const tauLp = 1 / (2 * Math.PI * 7);
    const alphaLp = dt / (tauLp + dt);
    s.aDomPrev = s.aDom;
    s.aDom = (1 - alphaLp) * s.aDom + alphaLp * y;

    const alphaJ = dt / (0.04 + dt);
    const rawJerk = (s.aDom - s.aDomPrev) / dt;
    s.jerk = (1 - alphaJ) * s.jerk + alphaJ * rawJerk;

    // 3. Adaptive Noise Floor & Thresholds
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

    // 4. Rep & Alert State Machine
    const events = [];
    const activeSign = s.repSign !== null ? s.repSign : (s.aDom >= 0 ? 1 : -1);
    const signedA = s.aDom * (s.phase === 'IDLE' ? activeSign : s.pendingSign);

    const completeRep = (reenterConcentric) => {
      if (s.repSign === null) s.repSign = s.pendingSign;
      s.repCount += 1;
      s.repPeaks.push(s.peakPos);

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

    // 5. Auto Dynamic Range Envelope & Buffer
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
    // Ground-truth phone orientation (arbitrary tilt)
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
      // controlled_fatigue: smooth progressive slowdown across reps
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

    // Small Gaussian-like sensor noise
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
    dsp: createInertialState(),
  };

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

    // Exit band
    const yExitTop = yAt(s.tExit);
    const yExitBot = yAt(-s.tExit);
    ctx.fillStyle = '#F2F7F4';
    ctx.fillRect(0, yExitTop, width, Math.max(1, yExitBot - yExitTop));

    // Zero baseline
    const yZero = yAt(0);
    ctx.strokeStyle = '#CBD3DC';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, yZero);
    ctx.lineTo(width, yZero);
    ctx.stroke();

    // +-tEnter dashed amber lines
    ctx.save();
    ctx.strokeStyle = '#C47A2C';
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

    // +-tExit dotted gray lines
    ctx.strokeStyle = '#9AA5B1';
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

    // Adaptive eccentric shock threshold line
    const shockSign = -(s.repSign ?? 1);
    const shockVal = shockSign * s.tShockA;
    if (Math.abs(shockVal) <= R) {
      const yShock = yAt(shockVal);
      ctx.strokeStyle = '#B43E3E';
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(0, yShock);
      ctx.lineTo(width, yShock);
      ctx.stroke();
    }
    ctx.restore();

    // Dynamic Y-axis labels (+R, 0, -R)
    ctx.fillStyle = '#52606D';
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`+${R.toFixed(1)} m/s²`, 6, pad + 8);
    ctx.fillText('0', 6, yZero - 3);
    ctx.fillText(`-${R.toFixed(1)} m/s²`, 6, height - 6);

    // Top-right adaptive threshold readout
    ctx.textAlign = 'right';
    ctx.fillStyle = '#52606D';
    ctx.fillText(`進入 ±${s.tEnter.toFixed(2)} · 衝擊 ${s.tShockA.toFixed(1)} m/s²`, width - 8, pad + 8);
    ctx.textAlign = 'left';

    if (s.buf.length < 2) {
      ctx.fillStyle = '#7B8794';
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
      ctx.strokeStyle = s.buf[i].shock ? '#B43E3E' : '#2B6E4E';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
  }

  function ingestAccelerationSample(ax, ay, az, hasLinearAcc, nowMs) {
    const preset = getSelectedPreset();
    const s = mmcLive.dsp;
    const events = stepInertialSample(s, ax, ay, az, hasLinearAcc, nowMs / 1000);

    const metricEl = document.getElementById('mmc-kpi-metric');
    if (metricEl) {
      metricEl.textContent = `${s.aDom >= 0 ? '+' : ''}${s.aDom.toFixed(2)} m/s²`;
    }
    const repsEl = document.getElementById('mmc-kpi-reps');
    if (repsEl) repsEl.textContent = `${s.repCount} 下`;
    const subEl = document.getElementById('mmc-live-sub');
    if (subEl) {
      subEl.textContent = `動態範圍 ±${s.range.toFixed(1)} m/s² · 雜訊 ${s.sigmaNoise.toFixed(2)} · 門檻 ±${s.tEnter.toFixed(2)}`;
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
            voiceText: preset.fatigueVoice,
            logText: `第 ${ev.repCount} 下峰值加速度下降 ${Math.round(ev.fatigueRatio * 100)}%（進入力竭區）`,
            freq: 440,
          });
        }
      } else if (ev.type === 'TURNAROUND') {
        if (mmcLive.sonifyEnabled) playTone(523, 0.1, 'sine', 0.11);
        if (mmcLive.voiceEnabled) speakZh(preset.turnaroundVoice);
        updateMmcHud('ok', '發力中', `${preset.turnaroundVoice}`);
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
      const hasLin = Boolean(
        lin
        && Number.isFinite(lin.x)
        && Number.isFinite(lin.y)
        && Number.isFinite(lin.z)
        && (Math.abs(lin.x) + Math.abs(lin.y) + Math.abs(lin.z) > 1e-4)
      );
      const src = hasLin ? lin : ev.accelerationIncludingGravity;
      if (!src) return;
      ingestAccelerationSample(src.x || 0, src.y || 0, src.z || 0, hasLin, performance.now());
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
        updateMmcHud(
          mmcLive.fatigueReached ? 'fatigue' : 'ok',
          '模擬完成',
          `完成 ${mmcLive.dsp.repCount} 下 · 提示 ${mmcLive.alertsCount} 次`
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
    const preset = getSelectedPreset();

    const list = [
      { key: 'eccentric', label: '離心下放', voice: '下放', dur: ecc, cue: preset.phaseCues.eccentric, freq: 392 },
    ];
    if (bot > 0) list.push({ key: 'bottom', label: '底部停頓', voice: '停住', dur: bot, cue: preset.phaseCues.bottom, freq: 330 });
    list.push({ key: 'concentric', label: '向心發力', voice: '推起', dur: con, cue: preset.phaseCues.concentric, freq: 587 });
    if (top > 0) list.push({ key: 'top', label: '頂峰收縮', voice: '夾緊', dur: top, cue: preset.phaseCues.top, freq: 659 });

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

  // ---------- Module 1: Free-Weight Bar Path Tracker (PyrLK + FB + ZNCC + Kalman + One-Euro) ----------
  const tracker = {
    mode: 'sim',
    points: [],
    drawing: false,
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

  function computePathMetrics(points) {
    if (points.length < 2) return null;
    const baseX = points[0].x;
    let maxDrift = 0;
    let minY = points[0].y;
    let maxY = points[0].y;

    for (const pt of points) {
      const drift = Math.abs(pt.x - baseX);
      if (drift > maxDrift) maxDrift = drift;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }

    const romPx = Math.round(maxY - minY);
    const durationSec = Math.max(0.1, (points[points.length - 1].t - points[0].t) / 1000);
    const stability = Math.max(0, Math.min(100, Math.round(100 - maxDrift * 1.45)));

    return {
      stability,
      maxDriftPx: Math.round(maxDrift),
      romPx,
      durationSec: Number(durationSec.toFixed(1)),
    };
  }

  function updatePathKpis(stats) {
    tracker.lastStats = stats;
    document.getElementById('path-stability-val').textContent = stats ? `${stats.stability} / 100` : '— / 100';
    document.getElementById('path-drift-val').textContent = stats ? `${stats.maxDriftPx} px` : '— px';
    document.getElementById('path-rom-val').textContent = stats ? `${stats.romPx} px` : '— px';
    document.getElementById('path-duration-val').textContent = stats ? `${stats.durationSec} s` : '— s';
  }

  function drawTrackerReticle(ctx, trackState) {
    if (!trackState || trackState.status === 'idle') return;
    const { x, y, status } = trackState;
    const r = 11;
    ctx.save();
    if (status === 'tracking') {
      ctx.strokeStyle = '#2B6E4E';
      ctx.lineWidth = 2;
      ctx.strokeRect(x - r, y - r, r * 2, r * 2);
    } else if (status === 'coasting') {
      ctx.strokeStyle = '#C47A2C';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(x - r, y - r, r * 2, r * 2);
    } else if (status === 'lost') {
      ctx.strokeStyle = '#B43E3E';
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

  function drawTrajectoryOverlay(ctx, width, height, clearBg = true) {
    if (clearBg) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);

      ctx.strokeStyle = '#EEF2F6';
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

    const plumbX = tracker.points.length > 0 ? tracker.points[0].x : width / 2;

    ctx.save();
    ctx.setLineDash([6, 5]);
    ctx.strokeStyle = '#7B8794';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(plumbX, 14);
    ctx.lineTo(plumbX, height - 14);
    ctx.stroke();
    ctx.restore();

    if (tracker.points.length === 0) {
      if (clearBg) {
        ctx.fillStyle = '#7B8794';
        ctx.font = '12px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('垂直基準線（在畫布上下拖曳或點選預設軌跡）', width / 2, height / 2);
      }
      return;
    }

    for (let i = 1; i < tracker.points.length; i += 1) {
      const prev = tracker.points[i - 1];
      const curr = tracker.points[i];
      const drift = Math.abs(curr.x - plumbX);
      ctx.strokeStyle = drift <= 16 ? '#2B6E4E' : '#C47A2C';
      ctx.lineWidth = 3.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(prev.x, prev.y);
      ctx.lineTo(curr.x, curr.y);
      ctx.stroke();
    }

    const first = tracker.points[0];
    const last = tracker.points[tracker.points.length - 1];
    ctx.fillStyle = '#3B6E8C';
    ctx.beginPath();
    ctx.arc(first.x, first.y, 5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#172026';
    ctx.beginPath();
    ctx.arc(last.x, last.y, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }

  function renderSimCanvas() {
    const canvas = document.getElementById('barpath-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    drawTrajectoryOverlay(ctx, canvas.width, canvas.height, true);
    updatePathKpis(computePathMetrics(tracker.points));
  }

  function runSimulatedTrajectory(withDrift) {
    if (tracker.mode === 'cam') stopCameraTracker();
    const canvas = document.getElementById('barpath-canvas');
    const midX = canvas.width / 2;
    const topY = 36;
    const botY = canvas.height - 34;
    const steps = 42;
    const now = Date.now();
    const pts = [];

    for (let i = 0; i <= steps; i += 1) {
      const progress = i / steps;
      const downPhase = progress <= 0.65;
      const yNorm = downPhase ? progress / 0.65 : 1 - (progress - 0.65) / 0.35;
      const y = topY + yNorm * (botY - topY);

      const driftOffset = withDrift
        ? Math.sin(progress * Math.PI * 1.4) * 34 + (downPhase ? 6 : -14)
        : Math.sin(progress * Math.PI * 2) * 4;

      pts.push({
        x: midX + driftOffset,
        y,
        t: now + i * 95,
      });
    }

    tracker.points = pts;
    renderSimCanvas();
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
    const statusEl = document.getElementById('cam-status-text');
    if (!navigator.mediaDevices?.getUserMedia) {
      statusEl.textContent = '此瀏覽器不支援鏡頭存取，請改用「模擬／觸控」模式。';
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 480 } },
      });
      tracker.camStream = stream;
      tracker.points = [];
      tracker.lastTrackState = null;
      const engine = getTrackerEngine();
      if (engine) engine.reset();

      const video = document.getElementById('cam-video');
      video.srcObject = stream;
      await video.play();

      document.getElementById('cam-start-btn').disabled = true;
      document.getElementById('cam-stop-btn').disabled = false;
      const backendTag = engine ? engine.backend : 'pyrlk';
      statusEl.textContent = `鏡頭已啟動（${backendTag}）：點擊畫面上的槓鈴端點或標記以鎖定追蹤。`;

      const canvas = document.getElementById('barpath-canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });

      const loop = () => {
        if (!tracker.camStream) return;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

        if (engine && engine.status !== 'idle') {
          const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const res = engine.update(img, performance.now());
          tracker.lastTrackState = res;
          if (res.status === 'tracking' || res.status === 'coasting') {
            tracker.points.push({ x: res.x, y: res.y, t: Date.now() });
            if (tracker.points.length > 360) tracker.points.shift();
          }
          if (res.status === 'tracking') {
            statusEl.textContent = `追蹤鎖定中（信心 ${Math.round(res.confidence * 100)}% · 特徵點 ${res.inlierCount}/9）`;
          } else if (res.status === 'coasting') {
            statusEl.textContent = `短暫遮擋推估中（重鎖定搜尋 #${res.lostFrames}）`;
          } else if (res.status === 'lost') {
            statusEl.textContent = '目標已遺失，請重新點擊畫面上的槓鈴端點。';
          }
        }

        drawTrajectoryOverlay(ctx, canvas.width, canvas.height, false);
        drawTrackerReticle(ctx, tracker.lastTrackState);
        updatePathKpis(computePathMetrics(tracker.points));
        tracker.camRafId = requestAnimationFrame(loop);
      };

      tracker.camRafId = requestAnimationFrame(loop);
    } catch (err) {
      statusEl.textContent = `無法開啟鏡頭（${err.message}），可切換回「模擬／觸控」模式。`;
    }
  }

  function renderTrainSets() {
    const list = document.getElementById('train-sets-list');
    const empty = document.getElementById('train-sets-empty');
    if (!list || !empty) return;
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
        const rightMeta = s.mode
          ? `完成 ${s.reps || 0} 下 · 提示 ${s.alertsCount || 0} 次${s.fatigueReached ? ' · 已達力竭段' : ''}`
          : `感受度 ${s.rating || 3}/5`;
        li.innerHTML = `
          <div class="history-item-head tabular-nums">
            <span>[${modeLabel}] ${s.exercise} · ${timeStr}</span>
            <span>${rightMeta}</span>
          </div>
          <p class="history-item-body">${s.summary || s.note || '已完成組中感測紀錄'}</p>
        `;
      } else {
        li.innerHTML = `
          <div class="history-item-head tabular-nums">
            <span>[軌跡] ${s.exercise} · ${timeStr}</span>
            <span>穩定度 ${s.stabilityScore}/100 · 偏移 ${s.maxDriftPx}px</span>
          </div>
          <p class="history-item-body tabular-nums">
            完成 ${s.reps} 下 · TUT ${s.tutSec}s · 垂直行程 ${s.romPx}px
          </p>
        `;
      }
      list.appendChild(li);
    }
  }

  // ---------- Bind Events ----------
  function bindTrainerEvents() {
    document.querySelectorAll('[data-train-sub]').forEach((btn) => {
      btn.addEventListener('click', () => switchTrainSubTab(btn.dataset.trainSub));
    });

    const exerciseSelect = document.getElementById('train-exercise');
    exerciseSelect.addEventListener('change', () => {
      const preset = getSelectedPreset();
      document.getElementById('tempo-ecc').value = preset.tempo[0];
      document.getElementById('tempo-bot').value = preset.tempo[1];
      document.getElementById('tempo-con').value = preset.tempo[2];
      document.getElementById('tempo-top').value = preset.tempo[3];
      stopMotionTracking();
      renderMmcModule();
      stopMetronome(true);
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
      updateMmcHud('idle', '已停止', '慣性感測已停止');
    });
    document.getElementById('mmc-motion-sim-ok-btn').addEventListener('click', () => startMotionSimulation('controlled_fatigue'));
    document.getElementById('mmc-motion-sim-fast-btn').addEventListener('click', () => startMotionSimulation('eccentric_fast'));

    document.getElementById('save-mmc-btn').addEventListener('click', () => {
      const preset = getSelectedPreset();
      const sets = loadTrainSets();
      const latestEv = mmcLive.events[0]?.text || `感測完成（提示 ${mmcLive.alertsCount} 次）`;
      sets.unshift({
        type: 'mmc',
        mode: 'motion',
        createdAt: new Date().toISOString(),
        exercise: preset.name,
        reps: mmcLive.dsp.repCount,
        alertsCount: mmcLive.alertsCount,
        fatigueReached: mmcLive.fatigueReached,
        summary: latestEv,
      });
      saveTrainSets(sets);
      renderTrainSets();
      toast(`已儲存「${preset.name}」感測紀錄。`);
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

    // Trajectory Mode toggle
    const modeSimBtn = document.getElementById('mode-sim-btn');
    const modeCamBtn = document.getElementById('mode-cam-btn');
    const camControls = document.getElementById('cam-controls');
    const canvasHint = document.getElementById('canvas-hint-text');

    modeSimBtn.addEventListener('click', () => {
      tracker.mode = 'sim';
      stopCameraTracker();
      modeSimBtn.classList.add('is-active');
      modeCamBtn.classList.remove('is-active');
      camControls.hidden = true;
      canvasHint.textContent = '在畫布上下拖曳測試，或點選下方預設軌跡：';
      renderSimCanvas();
    });

    modeCamBtn.addEventListener('click', () => {
      tracker.mode = 'cam';
      modeCamBtn.classList.add('is-active');
      modeSimBtn.classList.remove('is-active');
      camControls.hidden = false;
      canvasHint.textContent = '開啟鏡頭後，點擊畫面上的槓鈴端點或標記即可鎖定追蹤。';
    });

    document.getElementById('cam-start-btn').addEventListener('click', startCameraTracker);
    document.getElementById('cam-stop-btn').addEventListener('click', stopCameraTracker);

    const canvas = document.getElementById('barpath-canvas');
    function canvasCoords(ev) {
      const rect = canvas.getBoundingClientRect();
      return {
        x: ((ev.clientX - rect.left) / rect.width) * canvas.width,
        y: ((ev.clientY - rect.top) / rect.height) * canvas.height,
      };
    }

    canvas.addEventListener('pointerdown', (ev) => {
      const pt = canvasCoords(ev);
      if (tracker.mode === 'cam') {
        if (!tracker.camStream) return;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const engine = getTrackerEngine();
        if (engine) {
          tracker.lastTrackState = engine.init(img, pt.x, pt.y, performance.now());
          tracker.points = [{ x: pt.x, y: pt.y, t: Date.now() }];
          document.getElementById('cam-status-text').textContent = `已鎖定特徵點 (${Math.round(pt.x)}, ${Math.round(pt.y)})，追蹤中。`;
        }
        return;
      }

      tracker.drawing = true;
      tracker.points = [{ x: pt.x, y: pt.y, t: Date.now() }];
      canvas.setPointerCapture(ev.pointerId);
      renderSimCanvas();
    });

    canvas.addEventListener('pointermove', (ev) => {
      if (tracker.mode !== 'sim' || !tracker.drawing) return;
      const pt = canvasCoords(ev);
      tracker.points.push({ x: pt.x, y: pt.y, t: Date.now() });
      renderSimCanvas();
    });

    canvas.addEventListener('pointerup', () => {
      tracker.drawing = false;
    });

    document.getElementById('sim-ideal-btn').addEventListener('click', () => runSimulatedTrajectory(false));
    document.getElementById('sim-drift-btn').addEventListener('click', () => runSimulatedTrajectory(true));
    document.getElementById('clear-path-btn').addEventListener('click', () => {
      tracker.points = [];
      tracker.lastTrackState = null;
      const engine = getTrackerEngine();
      if (engine) engine.reset();
      if (tracker.mode === 'sim') renderSimCanvas();
      else updatePathKpis(null);
    });

    document.getElementById('save-set-btn').addEventListener('click', () => {
      const preset = getSelectedPreset();
      const stats = tracker.lastStats || { stability: 100, maxDriftPx: 0, romPx: 0 };
      const sets = loadTrainSets();
      sets.unshift({
        type: 'path',
        createdAt: new Date().toISOString(),
        exercise: preset.name,
        reps: metro.currentRep || Number(document.getElementById('tempo-target-reps').value) || 10,
        tutSec: Math.round(metro.totalTutSec),
        stabilityScore: stats.stability,
        maxDriftPx: stats.maxDriftPx,
        romPx: stats.romPx,
      });
      saveTrainSets(sets);
      renderTrainSets();
      toast(`已儲存「${preset.name}」軌跡紀錄。`);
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
    renderSimCanvas();
    renderTrainSets();
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      createInertialState,
      stepInertialSample,
      generateSimulatedAccelSample,
    };
  }
})();
