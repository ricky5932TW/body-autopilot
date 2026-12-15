(() => {
  'use strict';

  const TRAIN_STORAGE_KEY = 'body_autopilot_train_v1';

  const EXERCISE_PRESETS = {
    db_bench: {
      name: '啞鈴臥推',
      tempo: [3, 1, 1, 0],
      targetMuscle: '胸大肌',
      trapMuscle: '前三角肌／上斜方肌',
      watchLabel: '手肘外展角（＞75° 防前三角代償）＋ 左右對稱 · 代償即語音打斷',
      compInterruptVoice: '收肘',
      turnaroundVoice: '夾胸推',
      fatigueVoice: '力竭區，穩住發力',
      compMetricName: '手肘角',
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
      trapMuscle: '下背豎脊肌',
      watchLabel: '膝距／踝距比（防膝內夾）＋ 下蹲控速 · 代償即語音打斷',
      compInterruptVoice: '膝外推',
      turnaroundVoice: '臀腿同推',
      fatigueVoice: '力竭區，撐住核心',
      compMetricName: '膝距比',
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
      trapMuscle: '下背腰椎段',
      watchLabel: '負重貼腿距離 ＋ 背角穩定（防圓背代償）· 代償即語音打斷',
      compInterruptVoice: '鎖腰貼腿',
      turnaroundVoice: '夾臀站起',
      fatigueVoice: '力竭區，脊椎鎖緊',
      compMetricName: '離腿偏',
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
      trapMuscle: '二頭肌／上斜方肌',
      watchLabel: '肩線垂直晃動幅度（防甩軀幹借力）· 代償即語音打斷',
      compInterruptVoice: '穩住軀幹',
      turnaroundVoice: '夾背一秒',
      fatigueVoice: '力竭區，肘帶向腰',
      compMetricName: '軀幹晃',
      phaseCues: {
        eccentric: '肩胛慢慢向前下放伸展背闊',
        bottom: '底部不完全鬆掉',
        concentric: '手肘往腰際口袋帶起',
        top: '背肌頂峰擠壓 2 秒！',
      },
    },
    lat_raise: {
      name: '啞鈴側平舉',
      tempo: [3, 0, 1, 1],
      targetMuscle: '中束三角肌',
      trapMuscle: '上斜方肌',
      watchLabel: '肩耳距（防聳肩代償）＋ 左右肩高度對稱 · 代償即語音打斷',
      compInterruptVoice: '壓肩',
      turnaroundVoice: '頂停一秒',
      fatigueVoice: '力竭區，推向兩側',
      compMetricName: '肩耳比',
      phaseCues: {
        eccentric: '慢放抗衡重力，勿直接甩落',
        bottom: '保留微幅張力不完全垂到底',
        concentric: '手肘領先往兩側推開',
        top: '與肩同高停頓 1 秒感受中束灼熱',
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
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }

  function playStereoTone(freq, durationSec, pan = 0, type = 'sine', volume = 0.14) {
    try {
      const ctx = ensureAudioCtx();
      if (!ctx) return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(volume, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + durationSec);

      if (typeof ctx.createStereoPanner === 'function' && pan !== 0) {
        const panner = ctx.createStereoPanner();
        panner.pan.value = Math.max(-1, Math.min(1, pan));
        osc.connect(gain);
        gain.connect(panner);
        panner.connect(ctx.destination);
      } else {
        osc.connect(gain);
        gain.connect(ctx.destination);
      }
      osc.start();
      osc.stop(ctx.currentTime + durationSec);
    } catch {
      // Defensively ignore audio errors in restricted contexts
    }
  }

  function playTone(freq, durationSec, type = 'sine', volume = 0.14) {
    playStereoTone(freq, durationSec, 0, type, volume);
  }

  function speakZh(text) {
    try {
      if (!('speechSynthesis' in window)) return;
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
    if (window.BodyAutopilotBridge?.showToast) {
      window.BodyAutopilotBridge.showToast(msg);
    }
  }

  function getSelectedPreset() {
    const key = document.getElementById('train-exercise')?.value || 'db_bench';
    return EXERCISE_PRESETS[key] || EXERCISE_PRESETS.db_bench;
  }

  // ---------- Sub-Tab Navigation ----------
  function switchTrainSubTab(subName) {
    if (subName !== 'mmc') stopAllMmcRealtime();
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

  // ---------- Module 2: Real-Time Mind-Muscle Coach (Mode A Pose + Mode B Motion) ----------
  const POSE_CONNECTIONS = [
    [7, 11], [8, 12], [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
    [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28],
  ];

  const mmcLive = {
    mode: 'pose', // 'pose' | 'motion'
    voiceEnabled: true,
    sonifyEnabled: true,
    stereoEnabled: true,
    reps: 0,
    alertsCount: 0,
    fatigueReached: false,
    lastInterruptMs: 0,
    lastTurnaroundMs: 0,
    events: [],
    // Shared velocity & rep-phase tracker
    phase: 'idle', // 'idle' | 'eccentric' | 'concentric'
    prevY: null,
    prevVelMs: 0,
    conPeakVel: 0,
    baselinePeaks: [],
    lastMetricText: '—',
    // Mode A (Camera / Pose)
    poseStream: null,
    poseRafId: null,
    poseLastInferMs: 0,
    poseLandmarker: null,
    poseSimRafId: null,
    poseSimStartMs: 0,
    // Mode B (DeviceMotion / Simulator)
    motionListening: false,
    motionHandler: null,
    motionSimTimer: null,
    motionVel: 0,
    motionAccSmooth: 0,
    motionLastSampleMs: 0,
    motionBuffer: [],
  };

  function getSelectedExerciseKey() {
    return document.getElementById('train-exercise')?.value || 'db_bench';
  }

  function updateMmcHud(state, badgeText, cueText, metricText) {
    const banner = document.getElementById('mmc-live-banner');
    if (!banner) return;
    banner.dataset.state = state;
    document.getElementById('mmc-live-badge').textContent = badgeText;
    document.getElementById('mmc-live-cue').textContent = cueText;
    document.getElementById('mmc-kpi-reps').textContent = `${mmcLive.reps} 下`;
    document.getElementById('mmc-kpi-alerts').textContent = `${mmcLive.alertsCount} 次`;
    if (metricText !== undefined) {
      mmcLive.lastMetricText = metricText;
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

  function resetMmcSession() {
    mmcLive.reps = 0;
    mmcLive.alertsCount = 0;
    mmcLive.fatigueReached = false;
    mmcLive.lastInterruptMs = 0;
    mmcLive.lastTurnaroundMs = 0;
    mmcLive.events = [];
    mmcLive.phase = 'idle';
    mmcLive.prevY = null;
    mmcLive.prevVelMs = 0;
    mmcLive.conPeakVel = 0;
    mmcLive.baselinePeaks = [];
    mmcLive.motionVel = 0;
    mmcLive.motionAccSmooth = 0;
    mmcLive.motionLastSampleMs = 0;
    mmcLive.motionBuffer = [];
    renderMmcEventLog();
    updateMmcHud('ok', '監控中（安靜模式）', '發力穩定時保持安靜不吵人；偵測到異常會立即介入', '正常');
  }

  function triggerMmcInterrupt({ level, voiceText, logText, pan = 0, freq = 520, isCompensation = false }) {
    const now = performance.now();
    const minGap = level === 'ok' ? 1100 : 1800;
    if (now - mmcLive.lastInterruptMs < minGap) return false;
    mmcLive.lastInterruptMs = now;

    if (isCompensation) mmcLive.alertsCount += 1;

    const effectivePan = mmcLive.stereoEnabled ? pan : 0;
    if (mmcLive.sonifyEnabled || (mmcLive.stereoEnabled && effectivePan !== 0)) {
      playStereoTone(freq, level === 'warn' ? 0.22 : 0.14, effectivePan, level === 'warn' ? 'sawtooth' : 'triangle', 0.16);
    }
    if (mmcLive.voiceEnabled && voiceText) {
      speakZh(voiceText);
    }

    const badge = level === 'warn' ? '代償／失控介入' : level === 'fatigue' ? '力竭有效段' : '轉折踩點';
    updateMmcHud(level, badge, logText);
    appendMmcEvent(level, logText);
    return true;
  }

  function stepVelocityPhase(vel, nowMs, preset, runawayThreshold, turnThreshold) {
    // vel > 0 means concentric (pushing/pulling up); vel < 0 means eccentric (lowering)
    if (vel < -runawayThreshold) {
      mmcLive.phase = 'eccentric';
      triggerMmcInterrupt({
        level: 'warn',
        voiceText: '慢放撐住',
        logText: `離心過快！請煞車慢放（${preset.targetMuscle}）`,
        freq: 698,
        isCompensation: true,
      });
      return;
    }

    if (vel < -turnThreshold) {
      mmcLive.phase = 'eccentric';
      return;
    }

    if (vel > turnThreshold) {
      if (mmcLive.phase === 'eccentric' && nowMs - mmcLive.lastTurnaroundMs > 900) {
        mmcLive.lastTurnaroundMs = nowMs;
        mmcLive.conPeakVel = vel;
        if (mmcLive.sonifyEnabled) playStereoTone(523, 0.11, 0, 'sine', 0.12);
        if (mmcLive.voiceEnabled) speakZh(preset.turnaroundVoice);
        updateMmcHud('ok', '轉折踩點', `${preset.turnaroundVoice}！`);
        appendMmcEvent('ok', `轉折口令：${preset.turnaroundVoice}`);
      } else {
        mmcLive.conPeakVel = Math.max(mmcLive.conPeakVel, vel);
      }
      mmcLive.phase = 'concentric';
      return;
    }

    // Settled near top after concentric phase -> count completed rep & evaluate fatigue
    if (mmcLive.phase === 'concentric' && Math.abs(vel) <= turnThreshold * 0.65) {
      mmcLive.phase = 'idle';
      if (mmcLive.conPeakVel <= 0) return;

      mmcLive.reps += 1;
      if (mmcLive.baselinePeaks.length < 2) {
        mmcLive.baselinePeaks.push(mmcLive.conPeakVel);
      } else {
        const baseline = mmcLive.baselinePeaks.reduce((a, b) => a + b, 0) / mmcLive.baselinePeaks.length;
        if (baseline > 0 && mmcLive.conPeakVel < baseline * 0.68 && !mmcLive.fatigueReached) {
          mmcLive.fatigueReached = true;
          triggerMmcInterrupt({
            level: 'fatigue',
            voiceText: preset.fatigueVoice,
            logText: `偵測向心掉速（第 ${mmcLive.reps} 下）→ 進入高張力有效區：${preset.fatigueVoice}`,
            freq: 440,
          });
        }
      }
      mmcLive.conPeakVel = 0;
      document.getElementById('mmc-kpi-reps').textContent = `${mmcLive.reps} 下`;
    }
  }

  // ---------- Mode A: MediaPipe Pose Landmarker + Animated Simulator ----------
  async function loadPoseLandmarker() {
    if (mmcLive.poseLandmarker) return mmcLive.poseLandmarker;
    const vision = await import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/+esm');
    const fileset = await vision.FilesetResolver.forVisionTasks(
      'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm'
    );
    mmcLive.poseLandmarker = await vision.PoseLandmarker.createFromOptions(fileset, {
      baseOptions: {
        modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
        delegate: 'GPU',
      },
      runningMode: 'VIDEO',
      numPoses: 1,
    });
    return mmcLive.poseLandmarker;
  }

  function computeAngleDeg(a, b, c) {
    const abx = a.x - b.x;
    const aby = a.y - b.y;
    const cbx = c.x - b.x;
    const cby = c.y - b.y;
    const dot = abx * cbx + aby * cby;
    const mag = Math.hypot(abx, aby) * Math.hypot(cbx, cby);
    if (mag < 1e-6) return 0;
    const cosVal = Math.max(-1, Math.min(1, dot / mag));
    return (Math.acos(cosVal) * 180) / Math.PI;
  }

  function drawPoseSkeletonCanvas(ctx, width, height, lm, alertJoints, statusLine, clearBg) {
    if (clearBg) {
      ctx.fillStyle = '#F7F8FA';
      ctx.fillRect(0, 0, width, height);
      ctx.strokeStyle = '#E2E7EC';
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

    if (!lm || lm.length < 29) {
      if (clearBg) {
        ctx.fillStyle = '#7B8794';
        ctx.font = '12px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('開啟鏡頭或點「模擬：正常→代償→力竭」檢視即時骨架介入', width / 2, height / 2);
      }
      return;
    }

    const alertSet = new Set(alertJoints);
    const hasAlert = alertSet.size > 0;

    ctx.lineCap = 'round';
    for (const [i, j] of POSE_CONNECTIONS) {
      const p1 = lm[i];
      const p2 = lm[j];
      if (!p1 || !p2) continue;
      const limbWarn = alertSet.has(i) || alertSet.has(j);
      ctx.strokeStyle = limbWarn ? '#C47A2C' : '#2B6E4E';
      ctx.lineWidth = limbWarn ? 4 : 2.8;
      ctx.beginPath();
      ctx.moveTo(p1.x * width, p1.y * height);
      ctx.lineTo(p2.x * width, p2.y * height);
      ctx.stroke();
    }

    const trackedIds = [7, 8, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
    for (const idx of trackedIds) {
      const p = lm[idx];
      if (!p) continue;
      const warn = alertSet.has(idx);
      ctx.fillStyle = warn ? '#B43E3E' : '#2B6E4E';
      ctx.beginPath();
      ctx.arc(p.x * width, p.y * height, warn ? 5.5 : 3.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // Compact live metric HUD chip inside canvas top-left
    ctx.fillStyle = hasAlert ? 'rgba(180, 62, 62, 0.88)' : 'rgba(23, 32, 38, 0.78)';
    ctx.fillRect(8, 8, Math.min(width - 16, 240), 24);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '600 11px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(statusLine, 14, 24);
  }

  function evaluatePoseLandmarks(lm, presetKey, nowMs, clearBg = true) {
    const canvas = document.getElementById('mmc-pose-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');

    if (!lm || lm.length < 29) {
      drawPoseSkeletonCanvas(ctx, canvas.width, canvas.height, null, [], '', clearBg);
      return;
    }

    const preset = EXERCISE_PRESETS[presetKey] || EXERCISE_PRESETS.db_bench;
    const earL = lm[7];
    const earR = lm[8];
    const shL = lm[11];
    const shR = lm[12];
    const elL = lm[13];
    const elR = lm[14];
    const wrL = lm[15];
    const wrR = lm[16];
    const hipL = lm[23];
    const hipR = lm[24];
    const kneeL = lm[25];
    const kneeR = lm[26];
    const ankleL = lm[27];
    const ankleR = lm[28];

    const torsoH = Math.max(0.12, ((hipL.y + hipR.y) * 0.5) - ((shL.y + shR.y) * 0.5));
    const alertJoints = [];
    let compTriggered = false;
    let pan = 0;
    let metricValueStr = '—';
    let trackY = (wrL.y + wrR.y) * 0.5;

    if (presetKey === 'lat_raise') {
      const shrugL = (shL.y - earL.y) / torsoH;
      const shrugR = (shR.y - earR.y) / torsoH;
      const minShrug = Math.min(shrugL, shrugR);
      metricValueStr = `${minShrug.toFixed(2)}`;
      if (minShrug < 0.22) {
        compTriggered = true;
        if (shrugL < shrugR - 0.03) {
          alertJoints.push(7, 11);
          pan = -0.85;
        } else if (shrugR < shrugL - 0.03) {
          alertJoints.push(8, 12);
          pan = 0.85;
        } else {
          alertJoints.push(7, 8, 11, 12);
        }
      }
    } else if (presetKey === 'db_bench') {
      const flareL = computeAngleDeg(elL, shL, hipL);
      const flareR = computeAngleDeg(elR, shR, hipR);
      const maxFlare = Math.max(flareL, flareR);
      metricValueStr = `${Math.round(maxFlare)}°`;
      if (maxFlare > 75) {
        compTriggered = true;
        if (flareL >= flareR) {
          alertJoints.push(11, 13);
          pan = -0.85;
        } else {
          alertJoints.push(12, 14);
          pan = 0.85;
        }
      }
    } else if (presetKey === 'barbell_squat') {
      trackY = (hipL.y + hipR.y) * 0.5;
      const ankleSpan = Math.max(0.06, Math.abs(ankleR.x - ankleL.x));
      const kneeRatio = Math.abs(kneeR.x - kneeL.x) / ankleSpan;
      metricValueStr = `${kneeRatio.toFixed(2)}`;
      if (kneeRatio < 0.78) {
        compTriggered = true;
        alertJoints.push(25, 26);
      }
    } else if (presetKey === 'rdl') {
      trackY = (hipL.y + hipR.y) * 0.5;
      const drift = ((Math.abs(wrL.x - hipL.x) + Math.abs(wrR.x - hipR.x)) * 0.5) / torsoH;
      metricValueStr = `${drift.toFixed(2)}`;
      if (drift > 0.36) {
        compTriggered = true;
        alertJoints.push(15, 16, 23, 24);
      }
    } else if (presetKey === 'db_row') {
      const swing = Math.abs(shL.y - shR.y) / torsoH;
      metricValueStr = `${swing.toFixed(2)}`;
      if (swing > 0.24) {
        compTriggered = true;
        alertJoints.push(11, 12, 23, 24);
        pan = shL.y < shR.y ? -0.85 : 0.85;
      }
    }

    document.getElementById('mmc-kpi-metric-label').textContent = preset.compMetricName;
    document.getElementById('mmc-kpi-metric').textContent = metricValueStr;

    if (compTriggered) {
      const sideHint = pan < -0.2 ? '（左側偏高）' : pan > 0.2 ? '（右側偏高）' : '';
      triggerMmcInterrupt({
        level: 'warn',
        voiceText: preset.compInterruptVoice,
        logText: `偵測「${preset.trapMuscle}」代償${sideHint} → 語音介入：${preset.compInterruptVoice}`,
        pan,
        freq: 620,
        isCompensation: true,
      });
    }

    if (mmcLive.prevY !== null && mmcLive.prevVelMs > 0) {
      const dt = Math.max(0.02, (nowMs - mmcLive.prevVelMs) / 1000);
      const velUp = -(trackY - mmcLive.prevY) / dt; // normalized units / sec
      stepVelocityPhase(velUp, nowMs, preset, 0.62, 0.065);
    }
    mmcLive.prevY = trackY;
    mmcLive.prevVelMs = nowMs;

    const hudText = compTriggered
      ? `警告：${preset.compInterruptVoice} (${preset.compMetricName} ${metricValueStr})`
      : `${preset.compMetricName} ${metricValueStr} · 穩定監控中`;
    drawPoseSkeletonCanvas(ctx, canvas.width, canvas.height, lm, alertJoints, hudText, clearBg);
  }

  function stopPoseCamera() {
    if (mmcLive.poseRafId) {
      cancelAnimationFrame(mmcLive.poseRafId);
      mmcLive.poseRafId = null;
    }
    if (mmcLive.poseStream) {
      mmcLive.poseStream.getTracks().forEach((t) => t.stop());
      mmcLive.poseStream = null;
    }
    const video = document.getElementById('mmc-pose-video');
    if (video) video.srcObject = null;
    const startBtn = document.getElementById('mmc-pose-start-btn');
    const stopBtn = document.getElementById('mmc-pose-stop-btn');
    if (startBtn) startBtn.disabled = false;
    if (stopBtn) stopBtn.disabled = true;
  }

  function stopPoseSimulation() {
    if (mmcLive.poseSimRafId) {
      cancelAnimationFrame(mmcLive.poseSimRafId);
      mmcLive.poseSimRafId = null;
    }
    const simBtn = document.getElementById('mmc-pose-sim-btn');
    const simStopBtn = document.getElementById('mmc-pose-sim-stop-btn');
    if (simBtn) simBtn.hidden = false;
    if (simStopBtn) simStopBtn.hidden = true;
  }

  async function startPoseCamera() {
    stopPoseSimulation();
    if (!navigator.mediaDevices?.getUserMedia) {
      updateMmcHud('warn', '不支援鏡頭', '此瀏覽器不支援鏡頭存取，請改用右側「模擬骨架」或「B. 慣性耳機」');
      return;
    }
    try {
      updateMmcHud('idle', '載入中', '正在開啟鏡頭與載入 MediaPipe 姿態模型...');
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 480 }, height: { ideal: 360 } },
      });
      mmcLive.poseStream = stream;
      const video = document.getElementById('mmc-pose-video');
      video.srcObject = stream;
      await video.play();

      const landmarker = await loadPoseLandmarker();
      resetMmcSession();
      document.getElementById('mmc-pose-start-btn').disabled = true;
      document.getElementById('mmc-pose-stop-btn').disabled = false;

      const canvas = document.getElementById('mmc-pose-canvas');
      const ctx = canvas.getContext('2d');
      mmcLive.poseLastInferMs = 0;

      const loop = () => {
        if (!mmcLive.poseStream) return;
        const nowMs = performance.now();
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

        if (nowMs - mmcLive.poseLastInferMs >= 55 && video.readyState >= 2) {
          mmcLive.poseLastInferMs = nowMs;
          const res = landmarker.detectForVideo(video, nowMs);
          const lm = res?.landmarks?.[0] || null;
          evaluatePoseLandmarks(lm, getSelectedExerciseKey(), nowMs, false);
        }
        mmcLive.poseRafId = requestAnimationFrame(loop);
      };
      mmcLive.poseRafId = requestAnimationFrame(loop);
    } catch (err) {
      stopPoseCamera();
      updateMmcHud('warn', '無法啟用', `鏡頭或模型載入失敗（${err.message}），可直接點「模擬：正常→代償→力竭」體驗`);
    }
  }

  function generateSimulatedPoseLandmarks(presetKey, elapsedSec) {
    // 4-rep demonstration timeline (13.4s total):
    // Rep 1 (0..2.8s): Clean; Rep 2 (2.8..5.6s): Clean; Rep 3 (5.6..8.6s): Compensation; Rep 4 (8.6..13.4s): Slow concentric fatigue
    const phaseDef = [
      { start: 0.0, end: 2.8, comp: false, slow: false },
      { start: 2.8, end: 5.6, comp: false, slow: false },
      { start: 5.6, end: 8.6, comp: true, slow: false },
      { start: 8.6, end: 13.4, comp: false, slow: true },
    ];
    let active = phaseDef[3];
    for (const seg of phaseDef) {
      if (elapsedSec >= seg.start && elapsedSec <= seg.end) {
        active = seg;
        break;
      }
    }
    const localT = Math.max(0, Math.min(1, (elapsedSec - active.start) / (active.end - active.start)));
    const eccEnd = active.slow ? 0.28 : 0.48;
    const conEnd = 0.90;
    let lift; // 0 = bottom/stretched, 1 = top/contracted
    if (localT < eccEnd) {
      lift = 1 - localT / eccEnd;
    } else if (localT < conEnd) {
      lift = (localT - eccEnd) / (conEnd - eccEnd);
    } else {
      lift = 1;
    }

    const lm = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5 }));
    const shYBase = 0.30;
    const compWave = active.comp ? Math.sin(localT * Math.PI) : 0;

    // Base upright upper & lower body frame
    lm[7] = { x: 0.46, y: 0.17 };
    lm[8] = { x: 0.54, y: 0.17 };
    lm[11] = { x: 0.39, y: shYBase };
    lm[12] = { x: 0.61, y: shYBase };
    lm[23] = { x: 0.42, y: 0.62 };
    lm[24] = { x: 0.58, y: 0.62 };
    lm[25] = { x: 0.41, y: 0.78 };
    lm[26] = { x: 0.59, y: 0.78 };
    lm[27] = { x: 0.41, y: 0.93 };
    lm[28] = { x: 0.59, y: 0.93 };

    if (presetKey === 'lat_raise') {
      if (compWave > 0.2) lm[11].y -= compWave * 0.095; // Left shoulder shrug -> triggers left-ear pan
      const armSpread = 0.08 + lift * 0.19;
      const armDropY = 0.56 - lift * 0.25;
      lm[13] = { x: 0.39 - armSpread * 0.55, y: (lm[11].y + armDropY) * 0.5 };
      lm[14] = { x: 0.61 + armSpread * 0.55, y: (lm[12].y + armDropY) * 0.5 };
      lm[15] = { x: 0.39 - armSpread, y: armDropY };
      lm[16] = { x: 0.61 + armSpread, y: armDropY };
    } else if (presetKey === 'db_bench') {
      const flareOut = compWave > 0.2 ? compWave * 0.14 : 0; // Left elbow flares outward > 75 deg
      const wristY = 0.50 - lift * 0.24;
      lm[13] = { x: 0.31 - flareOut, y: 0.44 - flareOut * 0.9 };
      lm[14] = { x: 0.69, y: 0.44 };
      lm[15] = { x: 0.35 - flareOut * 0.4, y: wristY };
      lm[16] = { x: 0.65, y: wristY };
    } else if (presetKey === 'barbell_squat') {
      const drop = (1 - lift) * 0.16;
      lm[7].y += drop;
      lm[8].y += drop;
      lm[11].y += drop;
      lm[12].y += drop;
      lm[23].y += drop;
      lm[24].y += drop;
      const cave = compWave > 0.2 ? compWave * 0.065 : 0; // Knees cave inward
      lm[25] = { x: 0.40 + cave, y: 0.78 + drop * 0.25 };
      lm[26] = { x: 0.60 - cave, y: 0.78 + drop * 0.25 };
      lm[13] = { x: 0.34, y: lm[11].y + 0.06 };
      lm[14] = { x: 0.66, y: lm[12].y + 0.06 };
      lm[15] = { x: 0.35, y: lm[11].y - 0.02 };
      lm[16] = { x: 0.65, y: lm[12].y - 0.02 };
    } else if (presetKey === 'rdl') {
      const hinge = (1 - lift) * 0.15;
      lm[23].y += hinge * 0.7;
      lm[24].y += hinge * 0.7;
      lm[11].y += hinge;
      lm[12].y += hinge;
      const driftX = compWave > 0.2 ? compWave * 0.15 : 0.03; // Wrists drift away from hip X
      lm[13] = { x: 0.42 + driftX * 0.5, y: lm[11].y + 0.14 };
      lm[14] = { x: 0.58 - driftX * 0.5, y: lm[12].y + 0.14 };
      lm[15] = { x: 0.42 + driftX, y: lm[23].y + 0.16 };
      lm[16] = { x: 0.58 - driftX, y: lm[24].y + 0.16 };
    } else {
      // db_row
      if (compWave > 0.2) lm[11].y -= compWave * 0.11; // Torso jerking
      const pullY = 0.58 - lift * 0.20;
      lm[13] = { x: 0.34, y: pullY - 0.06 };
      lm[14] = { x: 0.66, y: pullY - 0.06 };
      lm[15] = { x: 0.36, y: pullY };
      lm[16] = { x: 0.64, y: pullY };
    }
    return lm;
  }

  function startPoseSimulation() {
    stopAllMmcRealtime();
    resetMmcSession();
    ensureAudioCtx();
    mmcLive.poseSimStartMs = performance.now();

    document.getElementById('mmc-pose-sim-btn').hidden = true;
    document.getElementById('mmc-pose-sim-stop-btn').hidden = false;

    const tick = () => {
      const nowMs = performance.now();
      const elapsedSec = (nowMs - mmcLive.poseSimStartMs) / 1000;
      if (elapsedSec > 13.6) {
        stopPoseSimulation();
        updateMmcHud(
          mmcLive.fatigueReached ? 'fatigue' : 'ok',
          '模擬展示完成',
          `已完成 4 下示範（共介入 ${mmcLive.alertsCount} 次），可點「儲存本組即時念動紀錄」`
        );
        return;
      }
      const lm = generateSimulatedPoseLandmarks(getSelectedExerciseKey(), elapsedSec);
      evaluatePoseLandmarks(lm, getSelectedExerciseKey(), nowMs, true);
      mmcLive.poseSimRafId = requestAnimationFrame(tick);
    };
    mmcLive.poseSimRafId = requestAnimationFrame(tick);
  }

  // ---------- Mode B: Inertial Motion Sensor + Waveform Canvas + Simulator ----------
  function drawMotionWaveformCanvas() {
    const canvas = document.getElementById('mmc-motion-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const { width, height } = canvas;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);

    const midY = height * 0.52;
    const scaleY = height * 0.36;

    // Controlled zone band
    ctx.fillStyle = '#F2F7F4';
    ctx.fillRect(0, midY - scaleY * 0.55, width, scaleY * 1.1);

    // Zero baseline
    ctx.strokeStyle = '#CBD3DC';
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(width, midY);
    ctx.stroke();

    // Eccentric runaway warning line (lower half)
    const warnY = midY + scaleY * 0.68;
    ctx.strokeStyle = '#C47A2C';
    ctx.beginPath();
    ctx.moveTo(0, warnY);
    ctx.lineTo(width, warnY);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#965610';
    ctx.font = '10px sans-serif';
    ctx.fillText('離心失控警戒線', 8, warnY - 4);

    if (mmcLive.motionBuffer.length < 2) {
      ctx.fillStyle = '#7B8794';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('啟動慣性感測或點下方模擬按鈕，檢視即時張力與轉折波形', width / 2, midY - 12);
      ctx.textAlign = 'left';
      return;
    }

    const pts = mmcLive.motionBuffer;
    const maxPts = 120;
    for (let i = 1; i < pts.length; i += 1) {
      const x1 = ((i - 1) / (maxPts - 1)) * width;
      const x2 = (i / (maxPts - 1)) * width;
      const y1 = midY - Math.max(-1.2, Math.min(1.2, pts[i - 1])) * scaleY;
      const y2 = midY - Math.max(-1.2, Math.min(1.2, pts[i])) * scaleY;
      ctx.strokeStyle = pts[i] < -0.68 ? '#C47A2C' : '#2B6E4E';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
  }

  function processMotionSample(velValue, nowMs) {
    const preset = getSelectedPreset();
    mmcLive.motionBuffer.push(velValue);
    if (mmcLive.motionBuffer.length > 120) mmcLive.motionBuffer.shift();

    document.getElementById('mmc-kpi-metric-label').textContent = '速度指標';
    document.getElementById('mmc-kpi-metric').textContent = `${velValue >= 0 ? '+' : ''}${velValue.toFixed(2)}`;

    stepVelocityPhase(velValue, nowMs, preset, 0.68, 0.14);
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
    stopAllMmcRealtime();
    ensureAudioCtx();
    if (!('DeviceMotionEvent' in window)) {
      updateMmcHud('warn', '無慣性感測', '此裝置無加速度計，請改用下方模擬按鈕體驗耳機即時引導');
      return;
    }
    try {
      if (typeof DeviceMotionEvent.requestPermission === 'function') {
        const perm = await DeviceMotionEvent.requestPermission();
        if (perm !== 'granted') {
          updateMmcHud('warn', '未授權', '需要動作與方向權限才能偵測離心速度');
          return;
        }
      }
    } catch (err) {
      updateMmcHud('warn', '授權失敗', `無法取得慣性權限（${err.message}）`);
      return;
    }

    resetMmcSession();
    mmcLive.motionListening = true;
    mmcLive.motionLastSampleMs = performance.now();
    document.getElementById('mmc-motion-start-btn').disabled = true;
    document.getElementById('mmc-motion-stop-btn').disabled = false;

    mmcLive.motionHandler = (ev) => {
      const acc = ev.acceleration || ev.accelerationIncludingGravity;
      if (!acc) return;
      const rawZ = (acc.y || 0) * 0.7 + (acc.z || 0) * 0.3;
      const nowMs = performance.now();
      const dt = Math.min(0.1, Math.max(0.01, (nowMs - mmcLive.motionLastSampleMs) / 1000));
      mmcLive.motionLastSampleMs = nowMs;
      mmcLive.motionAccSmooth = mmcLive.motionAccSmooth * 0.8 + rawZ * 0.2;
      mmcLive.motionVel = mmcLive.motionVel * 0.92 + (mmcLive.motionAccSmooth * dt) * 0.45;
      processMotionSample(mmcLive.motionVel, nowMs);
    };
    window.addEventListener('devicemotion', mmcLive.motionHandler);
  }

  function startMotionSimulation(scenario) {
    stopAllMmcRealtime();
    resetMmcSession();
    ensureAudioCtx();

    const startMs = performance.now();
    const durationSec = scenario === 'eccentric_fast' ? 9.2 : 11.4;
    document.getElementById('mmc-motion-stop-btn').disabled = false;

    mmcLive.motionSimTimer = setInterval(() => {
      const nowMs = performance.now();
      const t = (nowMs - startMs) / 1000;
      if (t > durationSec) {
        stopMotionTracking();
        updateMmcHud(
          mmcLive.fatigueReached ? 'fatigue' : 'ok',
          '模擬展示完成',
          `慣性引導結束（完成 ${mmcLive.reps} 下 · 介入 ${mmcLive.alertsCount} 次）`
        );
        return;
      }

      // Compute synthetic controlled/runaway/fatigue velocity curve
      let vel = 0;
      if (scenario === 'eccentric_fast') {
        // Rep 1 (0..3s) normal, Rep 2 (3..6s) fast eccentric spike (-0.95), Rep 3 (6..9s) normal
        const repIdx = Math.floor(t / 3.0);
        const f = (t % 3.0) / 3.0;
        if (f < 0.45) {
          const amp = repIdx === 1 ? -0.96 : -0.38;
          vel = Math.sin((f / 0.45) * Math.PI) * amp;
        } else if (f < 0.85) {
          vel = Math.sin(((f - 0.45) / 0.40) * Math.PI) * 0.65;
        }
      } else {
        // controlled_fatigue: Rep 1-2 peak 0.72, Rep 3 slow grinding concentric peak 0.36
        const repIdx = Math.floor(t / 3.6);
        const f = (t % 3.6) / 3.6;
        if (f < 0.46) {
          vel = Math.sin((f / 0.46) * Math.PI) * -0.40;
        } else if (f < 0.88) {
          const conAmp = repIdx >= 2 ? 0.36 : 0.74;
          vel = Math.sin(((f - 0.46) / 0.42) * Math.PI) * conAmp;
        }
      }
      processMotionSample(vel, nowMs);
    }, 45);
  }

  function stopAllMmcRealtime() {
    stopPoseCamera();
    stopPoseSimulation();
    stopMotionTracking();
  }

  function switchMmcMode(mode) {
    stopAllMmcRealtime();
    mmcLive.mode = mode;
    const poseBtn = document.getElementById('mmc-mode-pose-btn');
    const motionBtn = document.getElementById('mmc-mode-motion-btn');
    const posePanel = document.getElementById('mmc-pose-panel');
    const motionPanel = document.getElementById('mmc-motion-panel');

    poseBtn.classList.toggle('is-active', mode === 'pose');
    motionBtn.classList.toggle('is-active', mode === 'motion');
    posePanel.hidden = mode !== 'pose';
    motionPanel.hidden = mode !== 'motion';
    updateMmcHud('idle', '待機中', mode === 'pose' ? '按下「開啟鏡頭骨架」或「模擬」開始即時偵測' : '按下「啟動慣性感測」或下方模擬按鈕體驗耳機動態引導', '—');
    drawPoseSkeletonCanvas(document.getElementById('mmc-pose-canvas').getContext('2d'), 380, 240, null, [], '', true);
    drawMotionWaveformCanvas();
  }

  function renderMmcModule() {
    const preset = getSelectedPreset();
    const watchEl = document.getElementById('mmc-pose-watch-text');
    if (watchEl) watchEl.textContent = `盯緊：${preset.watchLabel}`;
    const metricLbl = document.getElementById('mmc-kpi-metric-label');
    if (metricLbl) metricLbl.textContent = mmcLive.mode === 'pose' ? preset.compMetricName : '速度指標';
    const canvas = document.getElementById('mmc-pose-canvas');
    if (canvas && !mmcLive.poseStream && !mmcLive.poseSimRafId) {
      drawPoseSkeletonCanvas(canvas.getContext('2d'), canvas.width, canvas.height, null, [], '', true);
    }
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
      renderMetronomeUI('idle', '準備就緒', cfg.list[0].dur, cfg.list[0].dur, '按下開始後會有 3 秒預備倒數讓你擺好姿勢');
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
      renderMetronomeUI('idle', '預備就位', 3, 3, '擺好姿勢、深呼吸準備第一下');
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
          renderMetronomeUI('idle', '預備就位', metro.prepRemaining, 3, '擺好姿勢、深呼吸準備第一下');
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
          renderMetronomeUI('idle', '本組完成', 0, 1, `累積張力時間 ${Math.round(metro.totalTutSec)} 秒，記得組間休息！`);
          toast(`完成 ${metro.targetReps} 下！累積 TUT ${Math.round(metro.totalTutSec)} 秒`);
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
        lbl.textContent = '休息結束，準備下一組！';
        playTone(784, 0.25, 'triangle', 0.16);
        toast('組間休息時間到，準備下一組！');
      } else {
        lbl.textContent = `組間休息倒數：${restRemaining}s`;
      }
    }, 1000);
  }

  // ---------- Module 1: Free-Weight Bar Path Tracker ----------
  const tracker = {
    mode: 'sim',
    points: [],
    drawing: false,
    camStream: null,
    camRafId: null,
    targetRgb: null,
    lastStats: null,
  };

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
        ctx.fillText('理想垂直基準線（在畫布上下拖曳或點下方模擬按鈕）', width / 2, height / 2);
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
    const video = document.getElementById('cam-video');
    video.srcObject = null;
    document.getElementById('cam-start-btn').disabled = false;
    document.getElementById('cam-stop-btn').disabled = true;
  }

  function findColorCentroid(frameData, width, height, target) {
    let sumX = 0;
    let sumY = 0;
    let count = 0;
    for (let y = 0; y < height; y += 2) {
      for (let x = 0; x < width; x += 2) {
        const idx = (y * width + x) * 4;
        const dr = frameData[idx] - target.r;
        const dg = frameData[idx + 1] - target.g;
        const db = frameData[idx + 2] - target.b;
        if (dr * dr + dg * dg + db * db < 1800) {
          sumX += x;
          sumY += y;
          count += 1;
        }
      }
    }
    if (count < 4) return null;
    return { x: sumX / count, y: sumY / count };
  }

  async function startCameraTracker() {
    const statusEl = document.getElementById('cam-status-text');
    if (!navigator.mediaDevices?.getUserMedia) {
      statusEl.textContent = '此瀏覽器環境不支援鏡頭存取，請改用「模擬／觸控」模式測試。';
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 480 } },
      });
      tracker.camStream = stream;
      tracker.points = [];
      tracker.targetRgb = null;

      const video = document.getElementById('cam-video');
      video.srcObject = stream;
      await video.play();

      document.getElementById('cam-start-btn').disabled = true;
      document.getElementById('cam-stop-btn').disabled = false;
      statusEl.textContent = '鏡頭已啟動：請點擊畫面中槓鈴端蓋或貼紙顏色以開始追蹤軌跡。';

      const canvas = document.getElementById('barpath-canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });

      const loop = () => {
        if (!tracker.camStream) return;
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

        if (tracker.targetRgb) {
          const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const pt = findColorCentroid(img.data, canvas.width, canvas.height, tracker.targetRgb);
          if (pt) {
            tracker.points.push({ x: pt.x, y: pt.y, t: Date.now() });
            if (tracker.points.length > 260) tracker.points.shift();
          }
        }

        drawTrajectoryOverlay(ctx, canvas.width, canvas.height, false);
        updatePathKpis(computePathMetrics(tracker.points));
        tracker.camRafId = requestAnimationFrame(loop);
      };

      tracker.camRafId = requestAnimationFrame(loop);
    } catch (err) {
      statusEl.textContent = `無法開啟鏡頭（${err.message}），可切換回「模擬／觸控」模式使用。`;
    }
  }

  function renderTrainSets() {
    const list = document.getElementById('train-sets-list');
    const empty = document.getElementById('train-sets-empty');
    const sets = loadTrainSets();
    list.innerHTML = '';
    empty.hidden = sets.length > 0;

    for (const s of sets.slice(0, 10)) {
      const li = document.createElement('li');
      li.className = 'history-item';
      const d = new Date(s.createdAt);
      const timeStr = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

      if (s.type === 'mmc') {
        const modeLabel = s.mode === 'motion' ? '慣性耳機' : s.mode === 'pose' ? '鏡頭骨架' : '念動';
        const rightMeta = s.mode
          ? `完成 ${s.reps || 0} 下 · 介入 ${s.alertsCount || 0} 次${s.fatigueReached ? ' · 已達力竭段' : ''}`
          : `感受度 ${s.rating || 3}/5 · ${s.feelLocation === 'target' ? '主導肌正確' : '疑似代償'}`;
        li.innerHTML = `
          <div class="history-item-head tabular-nums">
            <span>[${modeLabel}] ${s.exercise} · ${timeStr}</span>
            <span>${rightMeta}</span>
          </div>
          <p class="history-item-body">${s.summary || s.note || '已完成即時念動監控'}</p>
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
      stopAllMmcRealtime();
      renderMmcModule();
      stopMetronome(true);
    });

    // Real-Time MMC Mode Switcher & Audio Toggles
    document.getElementById('mmc-mode-pose-btn').addEventListener('click', () => switchMmcMode('pose'));
    document.getElementById('mmc-mode-motion-btn').addEventListener('click', () => switchMmcMode('motion'));

    document.getElementById('mmc-toggle-voice').addEventListener('click', (e) => {
      mmcLive.voiceEnabled = !mmcLive.voiceEnabled;
      e.currentTarget.setAttribute('aria-pressed', String(mmcLive.voiceEnabled));
      if (mmcLive.voiceEnabled) speakZh('耳機語音糾正已開啟');
    });

    document.getElementById('mmc-toggle-sonify').addEventListener('click', (e) => {
      mmcLive.sonifyEnabled = !mmcLive.sonifyEnabled;
      e.currentTarget.setAttribute('aria-pressed', String(mmcLive.sonifyEnabled));
      if (mmcLive.sonifyEnabled) playStereoTone(523, 0.12, 0, 'sine', 0.14);
    });

    document.getElementById('mmc-toggle-stereo').addEventListener('click', (e) => {
      mmcLive.stereoEnabled = !mmcLive.stereoEnabled;
      e.currentTarget.setAttribute('aria-pressed', String(mmcLive.stereoEnabled));
      if (mmcLive.stereoEnabled) {
        playStereoTone(440, 0.1, -0.85, 'triangle', 0.12);
        setTimeout(() => playStereoTone(523, 0.1, 0.85, 'triangle', 0.12), 130);
      }
    });

    // Mode A (Pose Camera & Simulator)
    document.getElementById('mmc-pose-start-btn').addEventListener('click', startPoseCamera);
    document.getElementById('mmc-pose-stop-btn').addEventListener('click', () => {
      stopPoseCamera();
      updateMmcHud('idle', '已停止', '鏡頭骨架監控已停止');
    });
    document.getElementById('mmc-pose-sim-btn').addEventListener('click', startPoseSimulation);
    document.getElementById('mmc-pose-sim-stop-btn').addEventListener('click', () => {
      stopPoseSimulation();
      updateMmcHud('idle', '已停止', '模擬已手動停止');
    });

    // Mode B (Inertial Motion Sensor & Simulators)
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
      const latestEv = mmcLive.events[0]?.text || `監控完成（共介入 ${mmcLive.alertsCount} 次）`;
      sets.unshift({
        type: 'mmc',
        mode: mmcLive.mode,
        createdAt: new Date().toISOString(),
        exercise: preset.name,
        reps: mmcLive.reps,
        alertsCount: mmcLive.alertsCount,
        fatigueReached: mmcLive.fatigueReached,
        summary: latestEv,
      });
      saveTrainSets(sets);
      renderTrainSets();
      toast(`已儲存「${preset.name}」即時念動紀錄！`);
    });

    // Metronome
    document.getElementById('toggle-beep-sound').addEventListener('click', (e) => {
      metro.soundEnabled = !metro.soundEnabled;
      e.currentTarget.setAttribute('aria-pressed', String(metro.soundEnabled));
    });

    document.getElementById('toggle-voice-cue').addEventListener('click', (e) => {
      metro.voiceEnabled = !metro.voiceEnabled;
      e.currentTarget.setAttribute('aria-pressed', String(metro.voiceEnabled));
      if (metro.voiceEnabled) speakZh('語音念動提示已開啟');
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
      canvasHint.textContent = '可用滑鼠或手指直接在畫布上下拖曳模擬動作，或直接點擊下方預設測試軌跡：';
      renderSimCanvas();
    });

    modeCamBtn.addEventListener('click', () => {
      tracker.mode = 'cam';
      modeCamBtn.classList.add('is-active');
      modeSimBtn.classList.remove('is-active');
      camControls.hidden = false;
      canvasHint.textContent = '開啟鏡頭後點擊畫面上的反光點或色塊即可追蹤軌跡。';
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
        const pixel = ctx.getImageData(Math.round(pt.x), Math.round(pt.y), 1, 1).data;
        tracker.targetRgb = { r: pixel[0], g: pixel[1], b: pixel[2] };
        tracker.points = [{ x: pt.x, y: pt.y, t: Date.now() }];
        document.getElementById('cam-status-text').textContent = `已鎖定目標色塊 RGB(${pixel[0]}, ${pixel[1]}, ${pixel[2]})，開始移動槓鈴！`;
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
      tracker.targetRgb = null;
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
      toast(`已儲存「${preset.name}」軌跡紀錄！`);
    });

    document.getElementById('sync-trained-btn').addEventListener('click', () => {
      if (window.BodyAutopilotBridge?.markTodayTrained) {
        window.BodyAutopilotBridge.markTodayTrained();
        toast('已同步「今日有重訓」至週保底進度！');
      }
    });
  }

  // Boot
  bindTrainerEvents();
  renderMmcModule();
  renderSimCanvas();
  renderTrainSets();
})();
