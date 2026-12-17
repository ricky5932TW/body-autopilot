import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);
const app = require('../app.js');
const trainer = require('../trainer.js');

test('MMC-01: Trainer tab exposes exactly 2 sub-tabs (path then mmc) with zero metronome or audio/speech identifiers', () => {
  const html = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(repoRoot, 'styles.css'), 'utf8');
  const js = fs.readFileSync(path.join(repoRoot, 'trainer.js'), 'utf8');

  const subTabs = [...html.matchAll(/data-train-sub="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(subTabs, ['path', 'mmc']);

  assert.doesNotMatch(html, /train-sub-tempo|toggle-beep-sound|toggle-voice-cue|metronome-stage|tempo-target-reps/);
  assert.doesNotMatch(js, /playTone|speakZh|ensureAudioCtx|AudioContext|speechSynthesis|\bmetro\./);
  assert.match(css, /\.subtab-bar\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/s);
  assert.doesNotMatch(css, /\.tempo-grid-4|\.tempo-options-row|\.metronome-stage|\.rest-bar/);
});

test('MMC-03: app.js DEFAULT_MMC_CONFIG and sanitizeMmcConfig validate velocityThreshold and restLightStyle', () => {
  assert.equal(app.DEFAULT_MMC_CONFIG.velocityThreshold, 0.7);
  assert.equal(app.DEFAULT_MMC_CONFIG.restLightStyle, 'resting_dim');

  const defaults = app.sanitizeMmcConfig({});
  assert.equal(defaults.velocityThreshold, 0.7);
  assert.equal(defaults.restLightStyle, 'resting_dim');

  assert.equal(app.sanitizeMmcConfig({ velocityThreshold: 0.05 }).velocityThreshold, 0.1);
  assert.equal(app.sanitizeMmcConfig({ velocityThreshold: 2.0 }).velocityThreshold, 1.5);
  assert.equal(app.sanitizeMmcConfig({ velocityThreshold: 0.72 }).velocityThreshold, 0.7);
  assert.equal(app.sanitizeMmcConfig({ velocityThreshold: 0.68 }).velocityThreshold, 0.7);
  assert.equal(app.sanitizeMmcConfig({ velocityThreshold: 0.98 }).velocityThreshold, 1);

  // Legacy accelThreshold (m/s²) is intentionally NOT reused as a velocity (m/s) value.
  assert.equal('accelThreshold' in app.sanitizeMmcConfig({ accelThreshold: 3.5 }), false);

  const invalid = app.sanitizeMmcConfig({
    velocityThreshold: 'not-a-number',
    restLightStyle: 'rainbow_flash',
  });
  assert.equal(invalid.velocityThreshold, 0.7);
  assert.equal(invalid.restLightStyle, 'resting_dim');

  assert.equal(app.sanitizeMmcConfig({ velocityThreshold: null }).velocityThreshold, 0.7);
  assert.equal(app.sanitizeMmcConfig({ velocityThreshold: true }).velocityThreshold, 0.7);
  assert.equal(app.sanitizeMmcConfig({ restLightStyle: 'resting_off' }).restLightStyle, 'resting_off');

  const fallback = { ...app.DEFAULT_MMC_CONFIG, velocityThreshold: 0.85, restLightStyle: 'resting_off' };
  const preserved = app.sanitizeMmcConfig({}, fallback);
  assert.equal(preserved.velocityThreshold, 0.85);
  assert.equal(preserved.restLightStyle, 'resting_off');
});

test('MMC-03: evaluateWarningLight triggers on dominant-axis velocity with exact boundaries and zero latch/hold', () => {
  // Velocity threshold scale (m/s) — same pure comparison semantics as before.
  const threshold = 0.7;

  assert.equal(trainer.evaluateWarningLight(threshold, threshold), 'warning');
  assert.equal(trainer.evaluateWarningLight(threshold - 0.01, threshold), 'working');
  assert.equal(trainer.evaluateWarningLight(-threshold, threshold), 'warning');
  assert.equal(trainer.evaluateWarningLight(-(threshold - 0.01), threshold), 'working');

  // Zero hold/latch: immediately drops back to working on the next below-threshold sample
  assert.equal(trainer.evaluateWarningLight(1.2, threshold), 'warning');
  assert.equal(trainer.evaluateWarningLight(0.69, threshold), 'working');

  // Non-finite inputs safely return working
  assert.equal(trainer.evaluateWarningLight(NaN, threshold), 'working');
  assert.equal(trainer.evaluateWarningLight(Infinity, threshold), 'working');
  assert.equal(trainer.evaluateWarningLight(-Infinity, threshold), 'working');
  assert.equal(trainer.evaluateWarningLight(0.8, NaN), 'working');
  assert.equal(trainer.evaluateWarningLight(0.8, Infinity), 'working');
});

test('MMC-03 (D-07): stepInertialSample produces byte-identical outputs on deterministic 10-sample stream', () => {
  const state = trainer.createInertialState();
  const samples = [
    [0.1, 0.2, 0.05, 0.02],
    [0.3, 1.1, 0.4, 0.04],
    [0.6, 2.4, 0.8, 0.06],
    [0.9, 3.6, 1.2, 0.08],
    [0.7, 2.9, 0.9, 0.10],
    [0.2, 1.0, 0.3, 0.12],
    [-0.3, -1.2, -0.4, 0.14],
    [-0.8, -3.5, -1.1, 0.16],
    [-0.5, -2.1, -0.6, 0.18],
    [-0.1, -0.4, -0.1, 0.20],
  ];
  const expected = [
    { aDom: 0.09359698258904876, vDom: 0.0017280180920083252, jerk: 1.5599497098174795, range: 1.237549409101498 },
    { aDom: 0.5645784110799434, vDom: 0.012018592949282522, jerk: 8.8896569480599, range: 1.2317051629998323 },
    { aDom: 1.4266416125290267, vDom: 0.03743368347126853, jerk: 20.294157989524656, range: 1.3420245335321226 },
    { aDom: 2.4546622683119086, vDom: 0.07987442241253562, jerk: 30.66311625606447, range: 1.6872851939036755 },
    { aDom: 2.6762527997851313, vDom: 0.12314323911809578, jerk: 24.13525302859669, range: 2.0188913550692233 },
    { aDom: 1.8972887210543905, vDom: 0.14870390162131847, jerk: 3.107434040218781, range: 2.183816804009719 },
    { aDom: 0.43912626482638917, vDom: 0.14537829502188815, jerk: -22.23108491032083, range: 2.3157571631621154 },
    { aDom: -1.4313381038354551, vDom: 0.10777524852739265, jerk: -45.9951294179113, range: 2.4213094504840327 },
    { aDom: -1.762388311524549, vDom: 0.06695130447053729, jerk: -36.18092307342577, range: 2.5057512803415665 },
    { aDom: -1.1284403517995731, vDom: 0.04097020887529216, jerk: -13.554816053534244, range: 2.5733047442275936 },
  ];

  samples.forEach(([ax, ay, az, ts], idx) => {
    const actual = trainer.stepInertialSample(state, ax, ay, az, true, ts);
    assert.equal(actual.aDom, expected[idx].aDom);
    assert.equal(actual.vDom, expected[idx].vDom);
    assert.equal(actual.jerk, expected[idx].jerk);
    assert.equal(actual.range, expected[idx].range);
  });
});

test('MMC-03 (velocity trigger): ZUPT Kalman estimator is sensitive, drift-bounded, and bias-aware', () => {
  // Set-boundary reset keeps the learned bias but zeroes velocity + covariance.
  const state = trainer.createInertialState();
  assert.equal(state.vKal.v, 0);
  assert.equal(state.vKal.b, 0);

  // Input aligned with the initial PCA axis u = [0, 1, 0] so y == ay directly.
  for (let i = 1; i <= 300; i += 1) {
    trainer.stepInertialSample(state, 0, 2, 0, true, i * 0.02);
  }
  assert.ok(state.vKal.v > 0.1, `steady-state velocity must track constant accel (got ${state.vKal.v})`);

  // ZUPT: after sustained deep quiet (rest between sets), velocity re-anchors to
  // ~0. During the first moments of quiet the prediction step still pushes v with
  // (aDom - b), so the anchor converges over a few seconds; 12 s is enough at L1.
  const t0 = 300 * 0.02;
  for (let i = 1; i <= 600; i += 1) {
    trainer.stepInertialSample(state, 0, 0, 0, true, t0 + i * 0.02);
  }
  assert.ok(Math.abs(state.vKal.v) < 0.01, `ZUPT must re-anchor velocity to ~0 (got ${state.vKal.v})`);

  // Sensitivity ladder monotonicity: peak |v| must INCREASE with level (L1 least
  // sensitive -> L5 no filter), fixing the inverted-ladder regression where
  // higher levels read smaller.
  const A = 1.5;
  const omega = Math.PI; // 2 s period
  let prevPeak = -1;
  for (let level = 1; level <= 5; level += 1) {
    const sens = trainer.createInertialState();
    let peak = 0;
    for (let i = 1; i <= 3000; i += 1) {
      const t = i * 0.02;
      const out = trainer.stepInertialSample(sens, 0, A * Math.sin(omega * t), 0, true, t, level);
      peak = Math.max(peak, Math.abs(out.vDom));
    }
    assert.ok(peak > prevPeak, `L${level} peak ${peak.toFixed(4)} must exceed previous level ${prevPeak.toFixed(4)}`);
    prevPeak = peak;
  }

  // ZUPT must NOT flatten peaks during continuous reps: weak-motion L1 peak must
  // reach >= 0.17 m/s. tau=0.30 s leaky-filter physics caps it at ~0.745x of the
  // theoretical A/omega = 0.255; the pre-fix ZUPT clipping flattened it far more.

  const weak = trainer.createInertialState();
  let weakPeak = 0;
  for (let i = 1; i <= 3000; i += 1) {
    const t = i * 0.02;
    const out = trainer.stepInertialSample(weak, 0, 0.8 * Math.sin(omega * t), 0, true, t, 1);
    weakPeak = Math.max(weakPeak, Math.abs(out.vDom));
  }
  assert.ok(weakPeak >= 0.17, `weak-motion L1 peak ${weakPeak.toFixed(4)} must not be clipped by ZUPT`);

  // Drift safety at L1: constant small bias is absorbed — velocity stays ~0 and
  // b converges to the input residual.
  const drift = trainer.createInertialState();
  let driftLast = null;
  for (let i = 1; i <= 1500; i += 1) {
    driftLast = trainer.stepInertialSample(drift, 0, 0.05, 0, true, i * 0.02, 1);
  }
  assert.ok(Math.abs(driftLast.vDom) <= 0.01, `drift velocity ${driftLast.vDom} must stay ~0`);
  assert.ok(Math.abs(drift.vKal.b - 0.05) <= 0.01, `bias must converge to the residual (got ${drift.vKal.b})`);

  // resetVelocityState zeroes v/P/quiet/aWin but preserves the learned bias.
  const biasBefore = state.vKal.b;
  trainer.resetVelocityState(state);
  assert.equal(state.vKal.v, 0);
  assert.equal(state.vKal.quietDur, 0);
  assert.deepEqual(state.vKal.aWin, []);
  assert.equal(state.vKal.b, biasBefore);
});

test('MMC-03 (canonical ZUPT): MV stationary detector absorbs residual bias, zeroes post-rep tail, and L5 is pure unfiltered integration', () => {
  const dt = 0.02;
  const repDur = 1.4;
  const pauseDur = 0.6;
  const cycle = repDur + pauseDur;
  const A = 3.5;
  const reps = 6;
  const bias = 0.15;
  const totalSec = reps * cycle + 2.0;

  const runRealistic = (level) => {
    const s = trainer.createInertialState();
    const n = Math.round(totalSec / dt);
    let lastRepPeak = 0;
    let pauseAfter350 = 0;
    let endV = 0;
    for (let i = 0; i < n; i += 1) {
      const tRel = i * dt;
      let a = bias;
      if (tRel < reps * cycle) {
        const local = tRel % cycle;
        if (local < repDur) {
          const phi = local / repDur;
          a += A * Math.sin(2 * Math.PI * phi) * Math.sin(Math.PI * phi);
        }
      }
      const out = trainer.stepInertialSample(s, 0, a, 0, true, 100 + tRel, level);
      const av = Math.abs(out.vDom);
      if (tRel < reps * cycle) {
        const local = tRel % cycle;
        if (local < repDur) {
          if (tRel >= (reps - 1) * cycle && av > lastRepPeak) lastRepPeak = av;
        } else if (local >= repDur + 0.35 && av > pauseAfter350) {
          pauseAfter350 = av;
        }
      } else {
        endV = av;
      }
    }
    return { lastRepPeak, pauseAfter350, endV, bEnd: s.vKal.b };
  };

  for (let level = 1; level <= 4; level += 1) {
    const r = runRealistic(level);
    assert.ok(r.endV < 0.01, `L${level} end-of-rest |v| must snap to ~0 (got ${r.endV})`);
    assert.ok(Math.abs(r.bEnd - bias) < 0.03, `L${level} bias must converge to ${bias} (got ${r.bEnd})`);
    assert.ok(r.pauseAfter350 < 0.01, `L${level} inter-rep pause |v| must settle cleanly (got ${r.pauseAfter350})`);
  }

  // L5 is truly unfiltered: pure integration of raw gravity-removed y (no LPF, no leak, no ZUPT, no bias).
  const l5 = runRealistic(5);
  const expectedPureBiasDrift = bias * totalSec;
  assert.equal(l5.bEnd, 0, `L5 must keep bias at 0 (got ${l5.bEnd})`);
  assert.ok(
    Math.abs(l5.endV - expectedPureBiasDrift) < 0.01,
    `L5 end |v| must match pure unfiltered integral ${expectedPureBiasDrift} (got ${l5.endV})`,
  );

  const sPure = trainer.createInertialState();
  let outPure = null;
  for (let i = 1; i <= 50; i += 1) {
    outPure = trainer.stepInertialSample(sPure, 0, 0.5, 0, true, i * 0.02, 5);
  }
  assert.ok(Math.abs(outPure.vDom - 0.5) < 1e-9, `L5 must integrate raw y directly without LPF/leak (got ${outPure.vDom})`);
  assert.equal(sPure.vKal.b, 0);
});

test('MMC-06: normalizeExerciseKey trims, lowercases ASCII, and falls back to 未命名動作', () => {
  assert.equal(trainer.normalizeExerciseKey('  Bench Press  '), 'bench press');
  assert.equal(trainer.normalizeExerciseKey('啞鈴臥推 Dumbbell Press'), '啞鈴臥推 dumbbell press');
  assert.equal(trainer.normalizeExerciseKey(''), '未命名動作');
  assert.equal(trainer.normalizeExerciseKey('   \t\n  '), '未命名動作');
  assert.equal(trainer.normalizeExerciseKey(null), '未命名動作');
  assert.equal(trainer.normalizeExerciseKey(undefined), '未命名動作');
});

test('MMC-06: migrateLegacyMmcTemplate promotes legacy objects, preserves byExercise, and handles invalid inputs', () => {
  const legacy = { mu: [[0, 1, 0]], sigma: [[0.2, 0.2, 0.2]], repCount: 4, periodSec: 2.1 };
  const promoted = trainer.migrateLegacyMmcTemplate(legacy);
  assert.deepEqual(Object.keys(promoted.byExercise), ['未命名動作']);
  assert.strictEqual(promoted.byExercise['未命名動作'], legacy);

  const existing = { byExercise: { '啞鈴臥推': legacy, 'bench press': { mu: [[1, 2]] } } };
  const passed = trainer.migrateLegacyMmcTemplate(existing);
  assert.strictEqual(passed.byExercise['啞鈴臥推'], legacy);
  assert.deepEqual(passed.byExercise['bench press'], { mu: [[1, 2]] });

  // Prototype-key tampering guard (T-01.1-01)
  const untrusted = JSON.parse('{"byExercise":{"__proto__":{"polluted":true},"constructor":{"bad":1},"squat":{"mu":[[1]]}}}');
  const safe = trainer.migrateLegacyMmcTemplate(untrusted);
  assert.equal(Object.prototype.hasOwnProperty.call(safe.byExercise, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(safe.byExercise, 'constructor'), false);
  assert.deepEqual(safe.byExercise.squat, { mu: [[1]] });

  assert.deepEqual(trainer.migrateLegacyMmcTemplate(null), { byExercise: {} });
  assert.deepEqual(trainer.migrateLegacyMmcTemplate(undefined), { byExercise: {} });
  assert.deepEqual(trainer.migrateLegacyMmcTemplate([]), { byExercise: {} });
  assert.deepEqual(trainer.migrateLegacyMmcTemplate({ invalid: true }), { byExercise: {} });
});

test('MMC-06: app.sanitizeTemplates preserves both legacy and per-exercise byExercise payloads for cloud sync', () => {
  const legacy = { mu: [[0, 1, 0]], repCount: 3 };
  const perExercise = { byExercise: { 'bench press': legacy, '深蹲': { mu: [[1, 0, 1]], repCount: 5 } } };

  const sanitizedLegacy = app.sanitizeTemplates({ barpath: { repCount: 2 }, mmc: legacy });
  assert.deepEqual(sanitizedLegacy.mmc, legacy);
  assert.deepEqual(sanitizedLegacy.barpath, { repCount: 2 });

  const sanitizedMap = app.sanitizeTemplates({ barpath: null, mmc: perExercise });
  assert.deepEqual(sanitizedMap.mmc, perExercise);
  assert.equal(sanitizedMap.barpath, null);

  assert.deepEqual(app.sanitizeTemplates(null), { barpath: null, mmc: null });
  assert.deepEqual(app.sanitizeTemplates({ barpath: [], mmc: [] }), { barpath: null, mmc: null });
});

test('MMC-06: per-exercise template storage isolates saves/clears, switches cleanly, and migrates legacy localStorage', () => {
  const store = new Map();
  let currentExercise = '';

  const prevLocalStorage = globalThis.localStorage;
  const prevDocument = globalThis.document;

  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  };
  globalThis.document = {
    getElementById: (id) => (id === 'train-exercise' ? { value: currentExercise } : null),
  };

  try {
    // Lossless legacy migration on read
    const legacyTpl = { mu: [[0.1, 0.5, 0.1]], repCount: 3, periodSec: 2.0 };
    store.set('body_autopilot_templates_v1', JSON.stringify({ barpath: null, mmc: legacyTpl }));
    currentExercise = '   ';
    assert.deepEqual(trainer.getCurrentExerciseMmcTemplate(), legacyTpl);
    assert.equal(trainer.getMmcTemplateForExercise('Squat'), null);

    // Save for Chinese/English mixed exercise name
    const benchTpl = { mu: [[0.2, 0.8, 0.2]], repCount: 4, periodSec: 1.9 };
    currentExercise = '  啞鈴臥推 Dumbbell Press  ';
    trainer.saveCurrentExerciseMmcTemplate(benchTpl);
    assert.deepEqual(trainer.getCurrentExerciseMmcTemplate(), benchTpl);

    // Case-insensitive ASCII + trim lookup matches
    currentExercise = '啞鈴臥推 dumbbell press';
    assert.deepEqual(trainer.getCurrentExerciseMmcTemplate(), benchTpl);

    // Switching to an unrecorded exercise returns null
    currentExercise = 'Cable Fly';
    assert.equal(trainer.getCurrentExerciseMmcTemplate(), null);

    // Save a second exercise without overwriting the first
    const squatTpl = { mu: [[0.4, 1.2, 0.4]], repCount: 5, periodSec: 2.4 };
    currentExercise = 'Squat';
    trainer.saveCurrentExerciseMmcTemplate(squatTpl);
    assert.deepEqual(trainer.getCurrentExerciseMmcTemplate(), squatTpl);
    assert.deepEqual(trainer.getMmcTemplateForExercise('啞鈴臥推 DUMBBELL PRESS'), benchTpl);

    // Clearing one exercise preserves other exercises and legacy entry
    trainer.clearCurrentExerciseMmcTemplate();
    assert.equal(trainer.getCurrentExerciseMmcTemplate(), null);
    assert.deepEqual(trainer.getMmcTemplateForExercise('啞鈴臥推 dumbbell press'), benchTpl);
    assert.deepEqual(trainer.getMmcTemplateForExercise(''), legacyTpl);
  } finally {
    globalThis.localStorage = prevLocalStorage;
    globalThis.document = prevDocument;
  }
});

test('MMC-02: resolveMmcLightState maps all 6 states, resting_off, and unknown fallbacks cleanly', () => {
  assert.equal(trainer.resolveMmcLightState({ mode: 'recording', hasDemo: false }), 'recording');
  assert.equal(trainer.resolveMmcLightState({ mode: 'working', hasDemo: false }), 'working');
  assert.equal(trainer.resolveMmcLightState({ mode: 'warning', hasDemo: true }), 'warning');
  assert.equal(trainer.resolveMmcLightState({ mode: 'resting', hasDemo: true, restLightStyle: 'resting_dim' }), 'resting_dim');
  assert.equal(trainer.resolveMmcLightState({ mode: 'resting', hasDemo: true, restLightStyle: 'resting_off' }), 'resting_off');
  assert.equal(trainer.resolveMmcLightState({ mode: 'resting', hasDemo: true }), 'resting_dim');
  assert.equal(trainer.resolveMmcLightState({ mode: 'no_demo', hasDemo: false }), 'no_demo');
  assert.equal(trainer.resolveMmcLightState({ mode: 'ready', hasDemo: true }), 'ready');
  assert.equal(trainer.resolveMmcLightState({ mode: 'countdown', hasDemo: false }), 'no_demo');
  assert.equal(trainer.resolveMmcLightState({ mode: 'countdown', hasDemo: true }), 'ready');
  assert.equal(trainer.resolveMmcLightState({ mode: 'unknown_mode', hasDemo: false }), 'no_demo');
  assert.equal(trainer.resolveMmcLightState({ mode: 'unknown_mode', hasDemo: true }), 'ready');
  assert.equal(trainer.resolveMmcLightState(), 'no_demo');
});

test('MMC-02: styles.css and trainer.js implement immersive layout, 6-state edge glow timings, reduced motion, and Wake Lock', () => {
  const html = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(repoRoot, 'styles.css'), 'utf8');
  const js = fs.readFileSync(path.join(repoRoot, 'trainer.js'), 'utf8');

  assert.match(html, /id="mmc-edge-glow"/);
  assert.match(html, /id="train-sub-mmc"[^>]*data-light="no_demo"/);

  assert.match(css, /\.mmc-edge-glow\s*\{[^}]*position:\s*fixed/s);
  assert.match(css, /@keyframes\s+pulse-record/);
  assert.match(css, /@keyframes\s+breathe-green/);
  assert.match(css, /@keyframes\s+flash-amber/);
  assert.match(css, /pulse-record\s+1\.3s/);
  assert.match(css, /breathe-green\s+2\.8s/);
  assert.match(css, /flash-amber\s+0\.28s\s+steps\(2,\s*start\)/);
  assert.match(css, /body\.mmc-immersive/);
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);

  assert.match(js, /'wakeLock'\s+in\s+navigator/);
  assert.match(js, /visibilitychange/);
  assert.match(js, /function\s+requestMmcWakeLock/);
  assert.match(js, /function\s+releaseMmcWakeLock/);
});

test('MMC-04: 開啟訓練 is never disabled in standby and 錄示範 requests iOS permission before 3s countdown', () => {
  const html = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
  const js = fs.readFileSync(path.join(repoRoot, 'trainer.js'), 'utf8');

  const openBtnMatch = html.match(/<button[^>]*id="mmc-btn-open"[^>]*>/);
  assert.ok(openBtnMatch, '#mmc-btn-open button must exist in index.html');
  assert.doesNotMatch(openBtnMatch[0], /\bdisabled\b/);
  assert.match(html, /id="mmc-btn-demo"/);
  assert.match(html, /id="mmc-countdown-num"/);

  assert.match(js, /function\s+cancelMmcDemoCountdown\s*\(/);
  const demoFnMatch = js.match(/async\s+function\s+startMmcDemoRecording\s*\([^)]*\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(demoFnMatch, 'startMmcDemoRecording must exist in trainer.js');
  const permIdx = demoFnMatch[0].indexOf('ensureMotionPermission');
  const timerIdx = demoFnMatch[0].indexOf('setInterval');
  assert.ok(permIdx >= 0 && timerIdx > permIdx, 'ensureMotionPermission must be invoked before countdown setInterval');
});

test('MMC-05: shouldAutoSaveMmcSet enforces positive finite reps and idempotency', () => {
  assert.equal(trainer.shouldAutoSaveMmcSet({ reps: 0, alreadySaved: false }), false);
  assert.equal(trainer.shouldAutoSaveMmcSet({ reps: -3, alreadySaved: false }), false);
  assert.equal(trainer.shouldAutoSaveMmcSet({ reps: NaN, alreadySaved: false }), false);
  assert.equal(trainer.shouldAutoSaveMmcSet({ reps: Infinity, alreadySaved: false }), false);
  assert.equal(trainer.shouldAutoSaveMmcSet({ reps: 8, alreadySaved: false }), true);
  assert.equal(trainer.shouldAutoSaveMmcSet({ reps: 8, alreadySaved: true }), false);
  assert.equal(trainer.shouldAutoSaveMmcSet(), false);
});

test('MMC-05: glove-friendly controls, post-session summary, and consolidated ⚙️ settings drawer markup/styles', () => {
  const html = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(repoRoot, 'styles.css'), 'utf8');

  assert.match(html, /id="mmc-session-summary"/);
  assert.match(html, /id="mmc-summary-sets"/);
  assert.match(html, /id="mmc-summary-reps"/);
  assert.match(html, /id="mmc-summary-tut"/);
  assert.match(html, /id="mmc-btn-end"/);
  assert.match(html, /id="mmc-end-hold-fill"/);
  assert.match(html, /id="mmc-btn-toggle-work"/);

  const drawerMatch = html.match(/<aside[\s\S]*?id="mmc-settings-drawer"[\s\S]*?<\/aside>/);
  assert.ok(drawerMatch, '#mmc-settings-drawer must exist in index.html');
  const drawerHtml = drawerMatch[0];
  assert.match(drawerHtml, /id="mmc-motion-canvas"/);
  assert.match(drawerHtml, /id="mmc-cfg-vel-threshold"/);
  assert.match(drawerHtml, /data-rest-style="resting_dim"/);
  assert.match(drawerHtml, /data-rest-style="resting_off"/);
  assert.match(drawerHtml, /id="mmc-rep-table-body"/);

  const toggleHeightMatch = css.match(/\.mmc-btn-toggle-work\s*\{[^}]*min-height:\s*(\d+)px/s);
  assert.ok(toggleHeightMatch, '.mmc-btn-toggle-work min-height must be declared in styles.css');
  assert.ok(Number(toggleHeightMatch[1]) >= 80, `.mmc-btn-toggle-work min-height (${toggleHeightMatch[1]}px) must be >= 80px`);
});

test('MMC quick: shouldRequestMmcWakeLock gates on wanted/visible/supported/sentinel/requesting state', () => {
  const base = {
    wanted: true,
    supported: true,
    visibilityState: 'visible',
    hasSentinel: false,
    requesting: false,
  };
  assert.equal(trainer.shouldRequestMmcWakeLock(base), true);
  assert.equal(trainer.shouldRequestMmcWakeLock({ ...base, wanted: false }), false);
  assert.equal(trainer.shouldRequestMmcWakeLock({ ...base, supported: false }), false);
  assert.equal(trainer.shouldRequestMmcWakeLock({ ...base, visibilityState: 'hidden' }), false);
  assert.equal(trainer.shouldRequestMmcWakeLock({ ...base, hasSentinel: true }), false);
  assert.equal(trainer.shouldRequestMmcWakeLock({ ...base, requesting: true }), false);
  assert.equal(trainer.shouldRequestMmcWakeLock(), false);
  assert.equal(trainer.shouldRequestMmcWakeLock({ wanted: true }), true);
});

test('MMC quick: startMmcWorkoutSession enters immersive and requests Wake Lock before awaiting motion permission', () => {
  const js = fs.readFileSync(path.join(repoRoot, 'trainer.js'), 'utf8');
  const fn = js.match(/async\s+function\s+startMmcWorkoutSession\s*\([^)]*\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(fn, 'startMmcWorkoutSession must exist in trainer.js');
  const body = fn[0];
  const immersiveIdx = body.indexOf('setMmcImmersive(true)');
  const awaitIdx = body.indexOf('await startMotionSensor');
  assert.ok(immersiveIdx >= 0 && awaitIdx > immersiveIdx, 'setMmcImmersive(true) must run synchronously before awaiting startMotionSensor');
  assert.match(body, /if\s*\(!ok\)\s*\{\s*setMmcImmersive\(false\);\s*return;/);
});

test('MMC quick: Wake Lock retries on gesture/visibility/unexpected release and falls back to silent looping video', () => {
  const js = fs.readFileSync(path.join(repoRoot, 'trainer.js'), 'utf8');

  assert.match(js, /function\s+isMmcWakeLockSupported\s*\(/);
  assert.match(js, /function\s+setMmcWakeLockWanted\s*\(/);

  const requestFn = js.match(/async\s+function\s+requestMmcWakeLock\s*\([^)]*\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(requestFn, 'requestMmcWakeLock must exist in trainer.js');
  const requestBody = requestFn[0];
  const requestCallIdx = requestBody.indexOf("navigator.wakeLock.request('screen')");
  const firstAwaitIdx = requestBody.indexOf('await ');
  assert.ok(requestCallIdx >= 0 && requestCallIdx > firstAwaitIdx, 'native wakeLock.request must run synchronously before the first await');
  assert.match(requestBody, /wakeLockRequestId/);
  assert.match(requestBody, /startMmcNoSleepFallback\(\)/);
  assert.match(requestBody, /scheduleMmcWakeLockRetry\(\)/);
  assert.match(requestBody, /addEventListener\('release'/);

  const immersiveFn = js.match(/function\s+setMmcImmersive\s*\([^)]*\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(immersiveFn, 'setMmcImmersive must exist');
  assert.match(immersiveFn[0], /setMmcWakeLockWanted\(true\)/);
  assert.match(immersiveFn[0], /setMmcWakeLockWanted\(false\)/);

  // Demo countdown/recording also holds Wake Lock while actively capturing.
  const demoFn = js.match(/async\s+function\s+startMmcDemoRecording\s*\([^)]*\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(demoFn, 'startMmcDemoRecording must exist');
  const demoWantedIdx = demoFn[0].indexOf('setMmcWakeLockWanted(true)');
  const demoPermissionIdx = demoFn[0].indexOf('await ensureMotionPermission');
  assert.ok(demoWantedIdx >= 0 && demoPermissionIdx > demoWantedIdx, 'demo recording requests Wake Lock before awaiting permission');
  const finishDemoFn = js.match(/function\s+finishMmcDemoRecording\s*\([^)]*\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(finishDemoFn, 'finishMmcDemoRecording must exist');
  assert.match(finishDemoFn[0], /setMmcWakeLockWanted\(false\)/);

  // Gesture + visibility retry wiring.
  assert.match(js, /\[\s*'pointerdown'\s*,\s*'touchstart'\s*,\s*'click'\s*,\s*'keydown'\s*\]/);
  assert.match(js, /retryMmcWakeLockOnGesture/);
  assert.match(js, /wakeLockLastAttemptMs\s*<\s*750/);
  assert.match(js, /addEventListener\(eventName,\s*retryMmcWakeLockOnGesture,\s*\{\s*capture:\s*true,\s*passive:\s*true\s*\}\)/);
  const visBlock = js.match(/document\.addEventListener\('visibilitychange',\s*\(\)\s*=>\s*\{[\s\S]*?\n    \}\);/);
  assert.ok(visBlock, 'visibilitychange handler must exist');
  assert.match(visBlock[0], /document\.visibilityState === 'visible'/);
  assert.match(visBlock[0], /mmcLive\.wakeLockWanted/);
  assert.match(visBlock[0], /requestMmcWakeLock\(\)/);
  assert.match(visBlock[0], /stopMmcNoSleepFallback\(\)/);

  // Silent looping-video fallback (only used when native Wake Lock unavailable/rejected).
  assert.match(js, /MMC_NOSLEEP_WEBM_SRC\s*=\s*'data:video\/webm;base64,/);
  assert.match(js, /MMC_NOSLEEP_MP4_SRC\s*=\s*'data:video\/mp4;base64,/);
  assert.match(js, /video\.id\s*=\s*'mmc-nosleep-video'/);
  assert.match(js, /video\.setAttribute\('playsinline',\s*''\)/);
  assert.match(js, /video\.muted\s*=\s*true/);
  assert.match(js, /video\.loop\s*=\s*true/);
  assert.match(js, /video\.play\(\)/);
  assert.match(js, /video\.pause\(\)/);
});

test('MMC quick: six-state edge glow spreads wider inward while resting_off stays dark', () => {
  const css = fs.readFileSync(path.join(repoRoot, 'styles.css'), 'utf8');
  const ruleFor = (state) => {
    const m = css.match(new RegExp(`\\.mmc-edge-glow\\[data-light="${state}"\\]\\s*\\{([^}]*)\\}`));
    assert.ok(m, `rule for ${state} must exist`);
    return m[1];
  };
  const maxBlur = (text) => {
    const values = [...text.matchAll(/inset\s+0\s+0\s+(\d+)px/g)].map((m) => Number(m[1]));
    return values.length ? Math.max(...values) : 0;
  };

  // All thresholds are strictly above the original prototype radii
  // (no_demo 70, recording 90, ready 76, working 110 peak, warning 140 peak, resting_dim 54).
  assert.ok(maxBlur(ruleFor('no_demo')) >= 110);
  assert.ok(maxBlur(ruleFor('recording')) >= 140);
  assert.ok(maxBlur(ruleFor('ready')) >= 110);
  assert.ok(maxBlur(ruleFor('working')) >= 70);
  assert.ok(maxBlur(ruleFor('warning')) >= 200);
  assert.ok(maxBlur(ruleFor('resting_dim')) >= 80);
  assert.match(ruleFor('resting_off'), /box-shadow:\s*none/);

  // Animated states keep a static box-shadow so reduced-motion still shows their glow.
  for (const state of ['recording', 'working', 'warning']) {
    assert.ok(maxBlur(ruleFor(state)) > 0, `${state} needs a static box-shadow fallback`);
  }

  const keyframeBlock = (name) => {
    const start = css.indexOf(`@keyframes ${name}`);
    assert.ok(start >= 0, `@keyframes ${name} must exist`);
    const end = css.indexOf('\n  }', start);
    assert.ok(end > start, `@keyframes ${name} must be closed`);
    return css.slice(start, end);
  };
  assert.ok(maxBlur(keyframeBlock('pulse-record')) >= 140);
  assert.ok(maxBlur(keyframeBlock('breathe-green')) >= 160);
  assert.ok(maxBlur(keyframeBlock('flash-amber')) >= 200);
  assert.ok(maxBlur(ruleFor('resting_dim')) < maxBlur(ruleFor('warning')));
});
